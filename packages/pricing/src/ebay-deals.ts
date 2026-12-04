import { CARD_CONDITIONS, type CardCondition } from "@dexlane/inventory";
import { accountMarket, type Db } from "@dexlane/db";
import { DomainError, convertAmount, defaultAmount } from "@dexlane/shared";
import { getPricingSettings, referenceQuotes } from "./offers";
import { exchangeRate } from "./reference";
import { latestReading, marketBand, marketPrice, pickReference, salesEstimate, type PricingSettings, type Quote } from "./rules";

/*
 * Scanner de bonnes affaires eBay sur les cartes suivies (#128, fonctionnalité en test `ebay-deals`).
 *
 * Le seuil d'un état est le prix auquel Dexlane vendrait la carte dans cet état : prix du marché d'après les ventes
 * réussies (selon la stratégie des règles de prix) × coefficient de l'état. Une annonce eBay à prix fixe est une affaire
 * quand son prix, port compris, est au moins N % sous le seuil de son état. N vient de la carte suivie, sinon du réglage
 * d'Achats. L'état et la langue sont lus sur l'annonce ; sans état, ou dans une autre langue, ce n'est pas une affaire.
 */

export const EBAY_DEAL_FEATURE = "ebay-deals";
export const DEFAULT_EBAY_DISCOUNT = 20;

/** Ce que le scanner lit sur eBay (l'API Browse dans l'application, une simulation dans les tests). */
export interface DealSource {
  readonly currency: string;
  search(query: { keywords: string; maxCents: number; limit: number }): Promise<{
    itemId: string; title: string; url: string; imageUrl: string | null; seller: string | null;
    priceCents: number; shippingCents: number | null; currency: string;
  }[]>;
  detail(itemId: string): Promise<{ condition: CardCondition | null; language: string | null }>;
}

/** Seuil de chaque état, d'après les cotes de la variante ; null avec un motif si les cotes ne permettent pas d'en fixer. */
export type Thresholds =
  | { ok: true; marketCents: number; byCondition: Record<CardCondition, number> }
  | { ok: false; reason: "NO_SALES" | "AMBIGUOUS_REFERENCE" | "STALE_REFERENCE" };

export function dealThresholds(quotes: Quote[], s: PricingSettings, now: Date): Thresholds {
  const reading = quotes.length ? latestReading(quotes) : [];
  // Un seuil d'achat doit venir de ventes réussies : l'annonce la moins chère ne dit pas à quel prix la carte se vend.
  if (!salesEstimate(reading)) return { ok: false, reason: "NO_SALES" };
  const reference = pickReference(reading, now)!;
  if (reference.variantAmbiguous) return { ok: false, reason: "AMBIGUOUS_REFERENCE" };
  if (reference.ageDays > s.maxAgeDays) return { ok: false, reason: "STALE_REFERENCE" };
  const marketCents = marketPrice(marketBand(reading)!, s.strategy);
  const byCondition = Object.fromEntries(
    CARD_CONDITIONS.map((c) => [c, Math.max(1, Math.round((marketCents * s.conditionPercent[c]) / 100))]),
  ) as Record<CardCondition, number>;
  return { ok: true, marketCents, byCondition };
}

/** `a` vaut au moins `b` (MT est le meilleur état, PO le moins bon). */
export const conditionAtLeast = (a: CardCondition, b: CardCondition) => CARD_CONDITIONS.indexOf(a) <= CARD_CONDITIONS.indexOf(b);

/** Le numéro de la carte figure dans le titre comme un nombre à part (« 4/102 », « #004 », « 004 »), pas dans « 14 » ni « 40 ». */
export function titleHasNumber(title: string, localNumber: string): boolean {
  const digits = /^\d+$/.test(localNumber) ? String(Number(localNumber)) : null;
  if (digits === null) return title.toLowerCase().includes(localNumber.toLowerCase());
  return new RegExp(`(^|[^0-9])0*${digits}([^0-9]|$)`).test(title);
}

export interface DealVerdict {
  thresholdCents: number | null;
  discountPercent: number | null;
  isDeal: boolean;
}

/** Une annonce (son prix port compris, son état et sa langue) est-elle une affaire pour cette carte suivie ? */
export function judgeListing(
  listing: { priceCents: number; shippingCents: number | null; condition: CardCondition | null; language: string | null },
  card: { language: string; minCondition: CardCondition | null; discountPercent: number },
  thresholds: Record<CardCondition, number>,
): DealVerdict {
  if (!listing.condition) return { thresholdCents: null, discountPercent: null, isDeal: false };
  const thresholdCents = thresholds[listing.condition];
  if (listing.shippingCents === null) return { thresholdCents, discountPercent: null, isDeal: false };
  const total = listing.priceCents + listing.shippingCents;
  const discountPercent = Math.floor(((thresholdCents - total) / thresholdCents) * 100);
  const isDeal =
    discountPercent >= card.discountPercent &&
    (card.minCondition === null || conditionAtLeast(listing.condition, card.minCondition)) &&
    (listing.language === null || listing.language === card.language);
  return { thresholdCents, discountPercent, isDeal };
}

export interface ScanOptions {
  /** N % d'Achats, pour les cartes suivies qui n'ont pas le leur. */
  defaultDiscount: number;
  /** Une carte n'est relue qu'après ce délai. */
  intervalMinutes?: number;
  /** Cartes relues au plus par passage, et lectures d'annonce au plus par carte (limite d'appels de l'API). */
  maxCards?: number;
  maxDetailsPerCard?: number;
  /** Temps disponible : le passage s'arrête entre deux cartes une fois dépassé. */
  budgetMs?: number;
  /** Ne relever que cette carte suivie, quel que soit son dernier relevé (« Relever maintenant »). */
  watchedId?: string;
  now?: Date;
}

export interface NewDeal {
  watchedId: string;
  itemId: string;
  cardName: string;
  title: string;
  url: string;
  totalCents: number;
  /** Devise de l'annonce : celle du site eBay relevé. */
  currency: string;
  thresholdCents: number;
  discountPercent: number;
}

export interface ScanResult {
  cards: number;
  searched: number;
  detailsRead: number;
  /** Cartes laissées de côté, par motif : pas de seuil possible, ou trop peu chère pour chercher. */
  skipped: Record<string, number>;
  /** Cartes dont la recherche a été refusée : leurs annonces restent telles quelles jusqu'au relevé suivant. */
  failed: number;
  /** eBay a cessé de répondre ou refuse les clés : le passage s'est arrêté là. */
  stopped: string | null;
  /** Affaires vues pour la première fois (à notifier, après `claimNewDeals`). */
  newDeals: NewDeal[];
}

interface WatchRow {
  id: string;
  variantId: string;
  name: string;
  localNumber: string;
  language: string;
  ebayDiscountPercent: number | null;
  ebayMinCondition: CardCondition | null;
}

interface KnownListing {
  watchedId: string;
  itemId: string;
  condition: CardCondition | null;
  language: string | null;
  detailRead: boolean;
  notifiedAt: Date | null;
}

type Found = Awaited<ReturnType<DealSource["search"]>>[number];
type Detail = Awaited<ReturnType<DealSource["detail"]>>;

/** Sous ce prix maximal (port non compris), une recherche coûterait un appel pour rien : 0,50 €, à l'échelle de la devise du site. */
const MIN_SEARCH_CENTS = 50;
/** Erreurs qui touchent toutes les cartes : inutile de continuer le passage. */
const FATAL = new Set(["EBAY_UNAVAILABLE", "EBAY_BAD_CREDENTIALS"]);
const codeOf = (e: unknown) => (e instanceof DomainError ? e.code : null);

/** Nom de recherche : « Mew-ex », « Dracaufeu-GX » s'écrivent souvent sans trait d'union dans les titres eBay. */
export const searchKeywords = (name: string, localNumber: string) => `${name.replace(/[-‐–]/g, " ").replace(/\s+/g, " ").trim()} ${localNumber}`;

/**
 * Relève les annonces eBay des cartes suivies les plus anciennement relevées, et garde celles qui peuvent être des affaires.
 * En trois temps, parce que la requête tient une transaction ouverte : lecture, appels à eBay sans rien écrire, puis
 * écritures groupées. Une carte dont la recherche est refusée n'arrête pas les autres ; si eBay ne répond plus ou refuse
 * les clés, le passage s'arrête, garde ce qu'il a déjà relevé, et la carte en cours passe en tête du suivant.
 */
export async function scanEbayDeals(sql: Db, source: DealSource, opts: ScanOptions): Promise<ScanResult> {
  const now = opts.now ?? new Date();
  const started = Date.now();
  const interval = opts.intervalMinutes ?? 55;
  const maxCards = opts.maxCards ?? 40;
  const maxDetails = opts.maxDetailsPerCard ?? 10;

  // 1. Lecture : cartes dues, leurs cotes, et les annonces déjà connues (état et langue déjà lus).
  const rows = await sql<WatchRow[]>`
    select w.id, w.variant_id, c.name, c.local_number, c.language, w.ebay_discount_percent, w.ebay_min_condition
      from watched_cards w
      join card_variants v on v.id = w.variant_id
      join catalog_cards c on c.id = v.catalog_card_id
     where ${opts.watchedId ? sql`w.id = ${opts.watchedId}` : sql`(w.ebay_checked_at is null or w.ebay_checked_at < ${now}::timestamptz - make_interval(mins => ${interval}))`}
     order by w.ebay_checked_at nulls first, w.created_at
     limit ${maxCards}`;
  if (opts.watchedId && rows.length === 0) throw new DomainError("WATCHED_CARD_NOT_FOUND", "this card is not watched");
  const result: ScanResult = { cards: 0, searched: 0, detailsRead: 0, skipped: {}, failed: 0, stopped: null, newDeals: [] };
  if (rows.length === 0) return result;
  const ids = rows.map((r) => r.id);
  // Le prix de vente d'une carte est celui du compte, dans sa devise (#220) ; les annonces sont dans celle du site
  // relevé. Quand elles diffèrent (un compte en euros qui surveille eBay.com), les seuils passent dans la devise du
  // site au dernier taux connu ; sans taux, rien à comparer.
  const { currency } = await accountMarket(sql);
  const siteRate = await exchangeRate(sql, currency, source.currency);
  const inSiteCurrency = (cents: number) => (siteRate === 1 ? cents : Math.max(1, convertAmount(cents, currency, source.currency, siteRate ?? 0)));
  const minSearchCents = defaultAmount(MIN_SEARCH_CENTS, source.currency);
  const [settings, quotes, knownRows] = await Promise.all([
    getPricingSettings(sql),
    referenceQuotes(sql, rows.map((r) => r.variantId)),
    sql<KnownListing[]>`select watched_id, item_id, condition, language, detail_read, notified_at from ebay_listings where watched_id in ${sql(ids)}`,
  ]);
  const known = new Map(knownRows.map((k) => [`${k.watchedId}|${k.itemId}`, k]));

  // 2. eBay : recherches et lectures d'annonces, sans écrire.
  const checked: string[] = [];
  const cleared: string[] = [];
  const kept: { watchedId: string; listing: Found; detail: Detail | null; verdict: DealVerdict }[] = [];
  const skip = (reason: string) => { result.skipped[reason] = (result.skipped[reason] ?? 0) + 1; };

  for (const row of rows) {
    if (opts.budgetMs !== undefined && Date.now() - started > opts.budgetMs) break;
    result.cards++;
    const priced = dealThresholds(quotes.get(row.variantId) ?? [], settings, now);
    const thresholds: Thresholds | { ok: false; reason: "NO_RATE" } = !priced.ok ? priced : siteRate === null ? { ok: false, reason: "NO_RATE" } : {
      ok: true, marketCents: inSiteCurrency(priced.marketCents),
      byCondition: Object.fromEntries(CARD_CONDITIONS.map((c) => [c, inSiteCurrency(priced.byCondition[c])])) as Record<CardCondition, number>,
    };
    const discount = row.ebayDiscountPercent ?? opts.defaultDiscount;
    // Le prix le plus haut qui puisse être une affaire : celui du meilleur état accepté, port non compris.
    const best = row.ebayMinCondition && !conditionAtLeast("NM", row.ebayMinCondition) ? row.ebayMinCondition : "NM";
    const maxCents = thresholds.ok ? Math.floor((thresholds.byCondition[best] * (100 - discount)) / 100) : 0;
    if (!thresholds.ok || maxCents < minSearchCents) {
      skip(thresholds.ok ? "TOO_CHEAP" : thresholds.reason);
      checked.push(row.id);
      cleared.push(row.id);
      continue;
    }
    const card = { language: row.language, minCondition: row.ebayMinCondition, discountPercent: discount };
    // Ce que la carte apporte n'est gardé que si sa recherche va au bout.
    const cardListings: typeof kept = [];
    const cardDeals: NewDeal[] = [];
    try {
      const found = (await source.search({ keywords: searchKeywords(row.name, row.localNumber), maxCents, limit: 50 }))
        .filter((l) => l.currency === source.currency && titleHasNumber(l.title, row.localNumber));
      result.searched++;
      let details = 0;
      for (const listing of found) {
        const previous = known.get(`${row.id}|${listing.itemId}`);
        let detail: Detail | null = previous?.detailRead ? { condition: previous.condition, language: previous.language } : null;
        if (!detail && details < maxDetails) {
          details++;
          // Une annonce terminée entre la recherche et sa lecture : elle sera relue (ou aura disparu) au passage suivant.
          detail = await source.detail(listing.itemId).catch((e: unknown) => {
            if (FATAL.has(codeOf(e) ?? "")) throw e;
            return null;
          });
          if (detail) result.detailsRead++;
        }
        const verdict = detail ? judgeListing({ ...listing, ...detail }, card, thresholds.byCondition) : { thresholdCents: null, discountPercent: null, isDeal: false };
        cardListings.push({ watchedId: row.id, listing, detail, verdict });
        if (verdict.isDeal && !previous?.notifiedAt) {
          cardDeals.push({
            watchedId: row.id, itemId: listing.itemId, cardName: row.name, title: listing.title, url: listing.url,
            totalCents: listing.priceCents + listing.shippingCents!, currency: listing.currency, thresholdCents: verdict.thresholdCents!, discountPercent: verdict.discountPercent!,
          });
        }
      }
      kept.push(...cardListings);
      result.newDeals.push(...cardDeals);
      checked.push(row.id);
      cleared.push(row.id);
    } catch (e) {
      // « Relever maintenant » sur une carte : l'erreur d'eBay est la réponse. Une erreur qui ne vient pas d'eBay est un bug.
      if (opts.watchedId || !(e instanceof DomainError)) throw e;
      const code = codeOf(e);
      if (code && FATAL.has(code)) {
        // La carte en cours n'est pas comptée relevée : elle passe en tête au passage suivant.
        result.stopped = code;
        result.cards--;
        break;
      }
      // Recherche refusée pour cette carte seule : notée relevée (nouvel essai après l'intervalle), sans rien retirer.
      result.failed++;
      checked.push(row.id);
    }
  }

  // 3. Écritures groupées : annonces vues, annonces disparues, cartes relevées.
  if (kept.length > 0) {
    const values = kept.map(({ watchedId, listing, detail, verdict }) => ({
      watched_id: watchedId, item_id: listing.itemId, title: listing.title, url: listing.url, image_url: listing.imageUrl, seller: listing.seller,
      price_cents: listing.priceCents, shipping_cents: listing.shippingCents, currency: listing.currency,
      condition: detail?.condition ?? null, language: detail?.language ?? null, detail_read: detail !== null,
      threshold_cents: verdict.thresholdCents, discount_percent: verdict.discountPercent, is_deal: verdict.isDeal,
      first_seen_at: now, last_seen_at: now,
    }));
    await sql`
      insert into ebay_listings ${sql(values)}
      on conflict (account_id, watched_id, item_id) do update set
        title = excluded.title, url = excluded.url, image_url = excluded.image_url, seller = excluded.seller,
        price_cents = excluded.price_cents, shipping_cents = excluded.shipping_cents, currency = excluded.currency,
        condition = excluded.condition, language = excluded.language, detail_read = excluded.detail_read,
        threshold_cents = excluded.threshold_cents, discount_percent = excluded.discount_percent, is_deal = excluded.is_deal,
        last_seen_at = excluded.last_seen_at`;
  }
  if (cleared.length > 0) {
    // Terminées, ou repassées au-dessus du prix le plus haut : plus des affaires.
    await sql`delete from ebay_listings where watched_id in ${sql(cleared)} and last_seen_at < ${now}`;
  }
  if (checked.length > 0) await sql`update watched_cards set ebay_checked_at = ${now} where id in ${sql(checked)}`;
  return result;
}

/**
 * Réserve les affaires à annoncer : renvoie celles qui ne l'étaient pas encore et les note annoncées. Deux relevés
 * simultanés (tâche horaire et « Relever maintenant ») n'annoncent ainsi jamais deux fois la même annonce.
 */
export async function claimNewDeals<T extends { watchedId: string; itemId: string }>(sql: Db, deals: T[], at = new Date()): Promise<T[]> {
  if (deals.length === 0) return [];
  const claimed = await sql<{ watchedId: string; itemId: string }[]>`
    update ebay_listings l set notified_at = ${at}
      from unnest(${deals.map((d) => d.watchedId)}::uuid[], ${deals.map((d) => d.itemId)}::text[]) as d(watched_id, item_id)
     where l.watched_id = d.watched_id and l.item_id = d.item_id and l.notified_at is null and l.is_deal
     returning l.watched_id, l.item_id`;
  const keys = new Set(claimed.map((c) => `${c.watchedId}|${c.itemId}`));
  return deals.filter((d) => keys.has(`${d.watchedId}|${d.itemId}`));
}

export interface EbayDeal {
  itemId: string;
  title: string;
  url: string;
  imageUrl: string | null;
  seller: string | null;
  priceCents: number;
  shippingCents: number;
  totalCents: number;
  currency: string;
  condition: CardCondition;
  language: string | null;
  thresholdCents: number;
  discountPercent: number;
  firstSeenAt: Date;
}

export interface EbayWatch {
  watchedId: string;
  discountPercent: number | null;
  minCondition: CardCondition | null;
  checkedAt: Date | null;
  deals: EbayDeal[];
}

/** Réglages et affaires eBay de chaque carte suivie, la plus grosse économie d'abord. */
export async function listEbayDeals(sql: Db): Promise<EbayWatch[]> {
  const [watched, deals] = await Promise.all([
    sql<{ id: string; ebayDiscountPercent: number | null; ebayMinCondition: CardCondition | null; ebayCheckedAt: Date | null }[]>`
      select id, ebay_discount_percent, ebay_min_condition, ebay_checked_at from watched_cards order by created_at desc, id`,
    sql<(Omit<EbayDeal, "totalCents"> & { watchedId: string })[]>`
      select watched_id, item_id, title, url, image_url, seller, price_cents, shipping_cents, currency, condition, language,
             threshold_cents, discount_percent, first_seen_at
        from ebay_listings where is_deal order by discount_percent desc, price_cents`,
  ]);
  const byWatch = new Map<string, EbayDeal[]>();
  for (const { watchedId, ...d } of deals) byWatch.set(watchedId, [...(byWatch.get(watchedId) ?? []), { ...d, totalCents: d.priceCents + d.shippingCents }]);
  return watched.map((w) => ({
    watchedId: w.id,
    discountPercent: w.ebayDiscountPercent,
    minCondition: w.ebayMinCondition,
    checkedAt: w.ebayCheckedAt,
    deals: byWatch.get(w.id) ?? [],
  }));
}

/** N % et état minimum d'une carte suivie ; null rend la valeur commune (N % d'Achats, tous les états). */
export async function updateEbayWatch(sql: Db, id: string, change: { discountPercent?: number | null; minCondition?: CardCondition | null }): Promise<void> {
  if (change.discountPercent != null && (!Number.isInteger(change.discountPercent) || change.discountPercent < 1 || change.discountPercent > 90)) {
    throw new DomainError("INVALID_DISCOUNT", "the discount must be between 1 and 90 %");
  }
  const [row] = await sql`
    update watched_cards set
      ebay_discount_percent = case when ${change.discountPercent === undefined} then ebay_discount_percent else ${change.discountPercent ?? null}::int end,
      ebay_min_condition = case when ${change.minCondition === undefined} then ebay_min_condition else ${change.minCondition ?? null}::text end,
      -- Réglage changé : la carte est relue au prochain passage.
      ebay_checked_at = null
     where id = ${id} returning id`;
  if (!row) throw new DomainError("WATCHED_CARD_NOT_FOUND", "this card is not watched");
}

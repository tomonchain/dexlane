import { CARD_CONDITIONS, type CardCondition } from "@dexlane/inventory";
import type { Db } from "@dexlane/db";
import { DomainError } from "@dexlane/shared";
import { getPricingSettings, latestQuotes } from "./offers";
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
  thresholdCents: number;
  discountPercent: number;
}

export interface ScanResult {
  cards: number;
  searched: number;
  detailsRead: number;
  /** Cartes sans seuil possible, par motif. */
  skipped: Record<string, number>;
  /** Affaires vues pour la première fois (à notifier). */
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

/** Relève les annonces eBay des cartes suivies les plus anciennement relevées, et garde celles qui peuvent être des affaires. */
export async function scanEbayDeals(sql: Db, source: DealSource, opts: ScanOptions): Promise<ScanResult> {
  const now = opts.now ?? new Date();
  const started = Date.now();
  const interval = opts.intervalMinutes ?? 55;
  const maxCards = opts.maxCards ?? 40;
  const maxDetails = opts.maxDetailsPerCard ?? 10;
  const settings = await getPricingSettings(sql);
  const rows = await sql<WatchRow[]>`
    select w.id, w.variant_id, c.name, c.local_number, c.language, w.ebay_discount_percent, w.ebay_min_condition
      from watched_cards w
      join card_variants v on v.id = w.variant_id
      join catalog_cards c on c.id = v.catalog_card_id
     where ${opts.watchedId ? sql`w.id = ${opts.watchedId}` : sql`(w.ebay_checked_at is null or w.ebay_checked_at < ${now}::timestamptz - make_interval(mins => ${interval}))`}
     order by w.ebay_checked_at nulls first, w.created_at
     limit ${maxCards}`;
  if (opts.watchedId && rows.length === 0) throw new DomainError("WATCHED_CARD_NOT_FOUND", "this card is not watched");
  const quotes = await latestQuotes(sql, rows.map((r) => r.variantId));
  const result: ScanResult = { cards: 0, searched: 0, detailsRead: 0, skipped: {}, newDeals: [] };

  for (const row of rows) {
    if (opts.budgetMs !== undefined && Date.now() - started > opts.budgetMs) break;
    result.cards++;
    const thresholds = dealThresholds(quotes.get(row.variantId) ?? [], settings, now);
    if (!thresholds.ok) {
      result.skipped[thresholds.reason] = (result.skipped[thresholds.reason] ?? 0) + 1;
      await sql`delete from ebay_listings where watched_id = ${row.id}`;
      await sql`update watched_cards set ebay_checked_at = ${now} where id = ${row.id}`;
      continue;
    }
    const discount = row.ebayDiscountPercent ?? opts.defaultDiscount;
    const card = { language: row.language, minCondition: row.ebayMinCondition, discountPercent: discount };
    // Le prix le plus haut qui puisse être une affaire : celui du meilleur état accepté, port non compris.
    const best = row.ebayMinCondition && !conditionAtLeast("NM", row.ebayMinCondition) ? row.ebayMinCondition : "NM";
    const maxCents = Math.floor((thresholds.byCondition[best] * (100 - discount)) / 100);
    // « Mew-ex », « Dracaufeu-GX » : les titres eBay les écrivent souvent sans trait d'union.
    const keywords = `${row.name.replace(/[-‐–]/g, " ").replace(/\s+/g, " ").trim()} ${row.localNumber}`;
    const found = (await source.search({ keywords, maxCents, limit: 50 }))
      .filter((l) => l.currency === source.currency && titleHasNumber(l.title, row.localNumber));
    result.searched++;

    const known = new Map(
      (await sql<{ itemId: string; condition: CardCondition | null; language: string | null; detailRead: boolean; notifiedAt: Date | null; isDeal: boolean }[]>`
        select item_id, condition, language, detail_read, notified_at, is_deal from ebay_listings where watched_id = ${row.id}`).map((k) => [k.itemId, k]),
    );
    let details = 0;
    for (const listing of found) {
      const previous = known.get(listing.itemId);
      let detail = previous?.detailRead ? { condition: previous.condition, language: previous.language } : null;
      if (!detail && details < maxDetails) {
        detail = await source.detail(listing.itemId);
        details++;
        result.detailsRead++;
      }
      const verdict = detail ? judgeListing({ ...listing, ...detail }, card, thresholds.byCondition) : { thresholdCents: null, discountPercent: null, isDeal: false };
      await sql`
        insert into ebay_listings (watched_id, item_id, title, url, image_url, seller, price_cents, shipping_cents, currency,
                                   condition, language, detail_read, threshold_cents, discount_percent, is_deal, first_seen_at, last_seen_at)
        values (${row.id}, ${listing.itemId}, ${listing.title}, ${listing.url}, ${listing.imageUrl}, ${listing.seller}, ${listing.priceCents},
                ${listing.shippingCents}, ${listing.currency}, ${detail?.condition ?? null}, ${detail?.language ?? null}, ${detail !== null},
                ${verdict.thresholdCents}, ${verdict.discountPercent}, ${verdict.isDeal}, ${now}, ${now})
        on conflict (account_id, watched_id, item_id) do update set
          title = excluded.title, url = excluded.url, image_url = excluded.image_url, seller = excluded.seller,
          price_cents = excluded.price_cents, shipping_cents = excluded.shipping_cents, currency = excluded.currency,
          condition = excluded.condition, language = excluded.language, detail_read = excluded.detail_read,
          threshold_cents = excluded.threshold_cents, discount_percent = excluded.discount_percent, is_deal = excluded.is_deal,
          last_seen_at = excluded.last_seen_at`;
      if (verdict.isDeal && !previous?.notifiedAt) {
        result.newDeals.push({
          watchedId: row.id, itemId: listing.itemId, cardName: row.name, title: listing.title, url: listing.url,
          totalCents: listing.priceCents + listing.shippingCents!, thresholdCents: verdict.thresholdCents!, discountPercent: verdict.discountPercent!,
        });
      }
    }
    // Terminées, ou repassées au-dessus du prix le plus haut : plus des affaires.
    const seen = found.map((l) => l.itemId);
    await sql`delete from ebay_listings where watched_id = ${row.id} ${seen.length ? sql`and item_id not in ${sql(seen)}` : sql``}`;
    await sql`update watched_cards set ebay_checked_at = ${now} where id = ${row.id}`;
  }
  return result;
}

/** Les affaires annoncées sont notées : chacune ne l'est qu'une fois. */
export async function markDealsNotified(sql: Db, deals: { watchedId: string; itemId: string }[], at = new Date()): Promise<void> {
  for (const d of deals) {
    await sql`update ebay_listings set notified_at = ${at} where watched_id = ${d.watchedId} and item_id = ${d.itemId} and notified_at is null`;
  }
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
  return watched.map((w) => ({
    watchedId: w.id,
    discountPercent: w.ebayDiscountPercent,
    minCondition: w.ebayMinCondition,
    checkedAt: w.ebayCheckedAt,
    deals: deals.filter((d) => d.watchedId === w.id).map(({ watchedId: _w, ...d }) => ({ ...d, totalCents: d.priceCents + d.shippingCents })),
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

import { accountMarket, withTx, type Db } from "@dexlane/db";
import { getShippingCosts, stockSupplyCosts, stockSuppliesFor, suppliesFor, type CardCondition } from "@dexlane/inventory";
import { DomainError } from "@dexlane/shared";
import { priceReference, toAccountCurrency, type PriceSourceId, type SourceRate } from "./reference";
import {
  BLOCKING_REASONS, CARDMARKET_QUOTES, computePricing, defaultSettings, floorFor, pickReference, salesEstimate, settingsProblem, tierOf,
  type OfferCategory, type PriceReason, type PriceSource, type PricingResult, type PricingSettings, type Quote, type QuoteType, type ReferenceType,
  type SalesEstimate,
} from "./rules";

// ───────────────────────── Règles ─────────────────────────

export async function getPricingSettings(sql: Db): Promise<PricingSettings> {
  const [row] = await sql<{ settings: Partial<PricingSettings> & { basis?: unknown } }[]>`select settings from pricing_settings`;
  // « basis » (cote de référence au choix) n'existe plus : l'estimation part toujours des ventes réussies.
  const { basis: _retired, ...saved } = row?.settings ?? {};
  // Fusion avec les valeurs par défaut, à l'ordre de grandeur de la devise du compte (#220) : une règle ajoutée plus
  // tard n'invalide pas des réglages déjà enregistrés.
  const market = await accountMarket(sql);
  const defaults = defaultSettings(market.currency, market.country);
  return {
    ...defaults,
    ...saved,
    conditionPercent: { ...defaults.conditionPercent, ...saved.conditionPercent },
  };
}

/**
 * Fournitures d'une vente à l'unité : sleeve, top-loader et enveloppe d'une lettre (#162). D'après les fournitures du
 * stock quand elles ont un prix, sinon d'après les frais d'envoi.
 */
export async function saleCostCents(sql: Db): Promise<number> {
  const stock = await stockSupplyCosts(sql);
  return stock ? stockSuppliesFor(stock, "LETTER_UNTRACKED", 1) : suppliesFor(await getShippingCosts(sql), "LETTER_UNTRACKED", 1);
}

/** Les règles et les fournitures d'une vente : tout ce que le calcul d'un prix demande à la base. */
async function pricingContext(sql: Db): Promise<{ settings: PricingSettings; saleCost: number }> {
  const [settings, saleCost] = await Promise.all([getPricingSettings(sql), saleCostCents(sql)]);
  return { settings, saleCost };
}

/** Enregistre les règles et recalcule toutes les offres : un seuil modifié s'applique tout de suite, de façon tracée. */
export async function savePricingSettings(sql: Db, settings: PricingSettings, actor: string): Promise<{ settings: PricingSettings; repriced: number }> {
  const problem = settingsProblem(settings);
  if (problem) throw new DomainError("INVALID_PRICING_SETTINGS", problem.message, { reason: problem.reason });
  return withTx(sql, async (tx) => {
    const before = await getPricingSettings(tx);
    await tx`
      insert into pricing_settings (settings) values (${tx.json(settings as never)})
      on conflict (account_id) do update set settings = excluded.settings, updated_at = now()`;
    await tx`
      insert into audit_events (actor, action, entity, entity_id, before, after)
      values (${actor}, 'pricing_settings_changed', 'pricing_settings', 'default', ${tx.json(before as never)}, ${tx.json(settings as never)})`;
    return { settings, repriced: await refreshPricing(tx) };
  });
}

// ───────────────────────── Cotations ─────────────────────────

/** Les cotes qu'une source publie, et leur devise. */
const SOURCE_QUOTES: Record<PriceSourceId, { types: QuoteType[]; currency: string }> = {
  cardmarket: { types: CARDMARKET_QUOTES, currency: "EUR" },
  tcgplayer: { types: ["MARKET"], currency: "USD" },
};

/** Dernière cotation connue d'une source par variante et par type, dans la devise de la source (toutes conditions confondues). */
async function sourceQuotes(sql: Db, source: PriceSourceId, variantIds: string[]): Promise<Map<string, Quote[]>> {
  const byVariant = new Map<string, Quote[]>();
  if (variantIds.length === 0) return byVariant;
  const { types, currency } = SOURCE_QUOTES[source];
  const rows = await sql<(Quote & { variantId: string })[]>`
    select distinct on (variant_id, quote_type) variant_id, quote_type, amount_cents, observed_at, variant_ambiguous
      from price_snapshots
     where variant_id in ${sql(variantIds)} and quote_type in ${sql(types)} and currency = ${currency} and condition is null
     order by variant_id, quote_type, observed_at desc`;
  for (const { variantId, ...quote } of rows) byVariant.set(variantId, [...(byVariant.get(variantId) ?? []), quote]);
  return byVariant;
}

/** Dernières cotes Cardmarket par variante et par type, en euros (ce que comparent les Achats et les bonnes affaires). */
export const latestQuotes = (sql: Db, variantIds: string[]): Promise<Map<string, Quote[]>> => sourceQuotes(sql, "cardmarket", variantIds);

/**
 * Les cotes qui fondent les prix du compte (#220) : celles de sa source, dans sa devise — converties au dernier taux
 * connu quand la source cote dans une autre. Une carte que TCGplayer ne cote pas se rabat sur Cardmarket. Sans taux
 * connu pour la conversion, pas de cote : mieux vaut « à revoir » qu'un prix dans la mauvaise monnaie.
 */
export async function referenceQuotes(sql: Db, variantIds: string[]): Promise<Map<string, Quote[]>> {
  const byVariant = new Map<string, Quote[]>();
  if (variantIds.length === 0) return byVariant;
  const reference = await priceReference(sql);
  const take = async (from: SourceRate, ids: string[]) => {
    if (from.rate === null || ids.length === 0) return;
    for (const [variantId, quotes] of await sourceQuotes(sql, from.source, ids)) {
      byVariant.set(variantId, quotes.map((q) => ({
        ...q, amountCents: toAccountCurrency(q.amountCents, from, reference.currency), source: from.source, rateDay: from.rateDay,
      })));
    }
  };
  await take(reference, variantIds);
  if (reference.fallback) await take(reference.fallback, variantIds.filter((id) => !byVariant.has(id)));
  return byVariant;
}

export interface VariantQuote extends PricingResult {
  /** Toutes les dernières cotations connues, pour les montrer avec leur type et leur date. */
  quotes: Quote[];
}

/** Estimation pour une variante dans un état donné, avant toute entrée en stock (Parcours A, étape 4). */
export async function quoteVariant(sql: Db, variantId: string, condition: CardCondition, isUnique = false): Promise<VariantQuote> {
  const [variant] = await sql<{ incomplete: boolean }[]>`select incomplete from card_variants where id = ${variantId}`;
  if (!variant) throw new DomainError("VARIANT_NOT_FOUND", `card variant ${variantId} does not exist`);
  const quotes = (await referenceQuotes(sql, [variantId])).get(variantId) ?? [];
  const { settings, saleCost } = await pricingContext(sql);
  const result = computePricing(
    { condition, isUnique, variantIncomplete: variant.incomplete, averageCostCents: 0, quotes, current: { priceSource: "NONE", targetPriceCents: null }, now: new Date(), saleCostCents: saleCost },
    settings,
  );
  return { ...result, quotes };
}

export interface VariantEstimate {
  /** Prix du marché, toutes langues et tous états confondus. */
  cents: number;
  /** Null quand le prix vient des annonces, faute de vente récente. */
  sales: SalesEstimate | null;
  observedAt: Date;
  variantAmbiguous: boolean;
  source: PriceSourceId;
  rateDay: string | null;
}

/** Prix du marché de plusieurs variantes d'un coup (liste d'une série du catalogue). */
export async function estimateVariants(sql: Db, variantIds: string[]): Promise<Map<string, VariantEstimate>> {
  const estimates = new Map<string, VariantEstimate>();
  const now = new Date();
  for (const [variantId, quotes] of await referenceQuotes(sql, variantIds)) {
    const reference = pickReference(quotes, now);
    if (reference) {
      estimates.set(variantId, { cents: reference.amountCents, sales: salesEstimate(quotes), observedAt: reference.observedAt, variantAmbiguous: reference.variantAmbiguous, source: reference.source, rateDay: reference.rateDay });
    }
  }
  return estimates;
}

/** Séries suivies dans le temps : moyennes des ventes, tendance des annonces et annonce la moins chère ; chez TCGplayer, son prix du marché. */
export const HISTORY_QUOTES = ["SOLD_AVG_7D", "SOLD_AVG_30D", "MARKET", "LISTED_TREND", "LISTED_LOW"] as const;
export type HistoryQuote = (typeof HISTORY_QUOTES)[number];

export interface PriceHistory {
  /** Une série par cote relevée sur la période, points du plus ancien au plus récent. */
  series: { quoteType: HistoryQuote; points: { at: Date; cents: number }[] }[];
  /** Premier relevé connu pour cette carte, toutes périodes confondues : l'historique ne remonte pas plus loin. */
  since: Date | null;
  /** D'où viennent les relevés ; convertis, ils le sont tous au dernier taux connu (`rateDay`), pour lire la cote, pas le change. */
  source: PriceSourceId;
  rateDay: string | null;
}

/** Relevés de prix d'une variante sur les `days` derniers jours (toutes langues et tous états confondus), dans la devise du compte. */
export async function priceHistory(sql: Db, variantId: string, days: number): Promise<PriceHistory> {
  const [variant] = await sql`select 1 from card_variants where id = ${variantId}`;
  if (!variant) throw new DomainError("VARIANT_NOT_FOUND", `card variant ${variantId} does not exist`);
  const reference = await priceReference(sql);
  const read = async (from: SourceRate) => {
    const { types, currency } = SOURCE_QUOTES[from.source];
    const kept = (HISTORY_QUOTES as readonly QuoteType[]).filter((q) => types.includes(q));
    const rows = from.rate === null ? [] : await sql<{ quoteType: HistoryQuote; at: Date; cents: number }[]>`
      select quote_type, observed_at as at, amount_cents as cents from price_snapshots
       where variant_id = ${variantId} and condition is null and quote_type in ${sql(kept)} and currency = ${currency} and amount_cents > 0
         and observed_at >= now() - make_interval(days => ${days})
       order by observed_at`;
    const [first] = await sql<{ since: Date | null }[]>`
      select min(observed_at) as since from price_snapshots
       where variant_id = ${variantId} and condition is null and quote_type in ${sql(kept)} and currency = ${currency}`;
    return { from, rows, since: first?.since ?? null };
  };
  let history = await read(reference);
  // Une carte que la source du compte ne cote pas : l'historique de l'autre, comme pour son prix.
  if (history.since === null && reference.fallback) history = await read(reference.fallback);
  return {
    series: HISTORY_QUOTES.flatMap((quoteType) => {
      const points = history.rows.filter((r) => r.quoteType === quoteType).map(({ at, cents }) => ({ at, cents: toAccountCurrency(cents, history.from, reference.currency) }));
      return points.length ? [{ quoteType, points }] : [];
    }),
    since: history.since,
    source: history.from.source,
    rateDay: history.from.rateDay,
  };
}

// ───────────────────────── Tarification des offres ─────────────────────────

interface OfferState {
  id: string;
  variantId: string;
  condition: CardCondition;
  isUnique: boolean;
  targetPriceCents: number | null;
  priceSource: PriceSource;
  variantIncomplete: boolean;
  averageCostCents: number;
}

async function applyPricing(tx: Db, initial: OfferState, quotes: Quote[], { settings, saleCost }: { settings: PricingSettings; saleCost: number }): Promise<PricingResult> {
  let offer = initial;
  const compute = (current: OfferState) => computePricing(
    {
      condition: current.condition, isUnique: current.isUnique, variantIncomplete: current.variantIncomplete,
      averageCostCents: current.averageCostCents, quotes, current: { priceSource: current.priceSource, targetPriceCents: current.targetPriceCents }, now: new Date(),
      saleCostCents: saleCost,
    },
    settings,
  );
  let result = compute(offer);
  // Un prix posé par les règles ne reste jamais sous le prix d'achat : si de nouveaux exemplaires plus chers font
  // monter le coût, il est recalculé. Un prix décidé à la main, lui, est seulement signalé.
  if (offer.priceSource === "AUTO" && result.reasons.includes("BELOW_COST")) {
    offer = { ...offer, priceSource: "NONE", targetPriceCents: null };
    result = compute(offer);
  }
  const blocked = result.reasons.some((r) => BLOCKING_REASONS.has(r));
  const observed = tx`
    suggested_price_cents = ${result.suggestedCents}, reference_price_cents = ${result.reference?.amountCents ?? null},
    reference_quote_type = ${result.reference?.quoteType ?? null}, reference_observed_at = ${result.reference?.observedAt ?? null},
    reference_source = ${result.reference?.source ?? null}, reference_rate_day = ${result.reference?.rateDay ?? null},
    sales_estimate = ${result.sales ? tx.json(result.sales as never) : null},
    price_reasons = ${tx.json(result.reasons)}, priced_at = now(), version = version + 1, updated_at = now()`;

  if (offer.priceSource === "MANUAL") {
    // Décision humaine : on met à jour ce qu'on observe, jamais le prix ni la catégorie.
    await tx`update offers set ${observed} where id = ${offer.id}`;
  } else if (blocked || result.suggestedCents === null) {
    // À revoir : pas de prix posé d'office. Si un prix existait déjà, son plancher suit tout de même le coût.
    await tx`
      update offers set ${observed}, category = 'REVIEW',
                        floor_price_cents = case when target_price_cents is null then floor_price_cents else ${result.floorCents} end
       where id = ${offer.id}`;
  } else if (offer.targetPriceCents === null) {
    // Première tarification sans aucun doute : le prix suggéré devient le prix cible.
    await tx`
      update offers set ${observed}, category = ${result.category}, target_price_cents = ${result.suggestedCents},
                        floor_price_cents = ${result.floorCents}, price_source = 'AUTO'
       where id = ${offer.id}`;
  } else {
    // Prix déjà posé : il ne bouge pas tout seul (pas de repricing automatique) ; seul le plancher suit le coût.
    await tx`update offers set ${observed}, category = ${result.category}, floor_price_cents = ${result.floorCents} where id = ${offer.id}`;
  }
  return result;
}

const offerState = (tx: Db, where: ReturnType<Db>) => tx<OfferState[]>`
  select o.id, o.variant_id, o.condition, o.is_unique, o.target_price_cents, o.price_source,
         (v.incomplete and o.variant_confirmed_at is null) as variant_incomplete,
         coalesce((select (sum(s.on_hand::bigint * s.unit_cost_cents) / nullif(sum(s.on_hand), 0))::int
                     from stock_items s where s.offer_id = o.id and s.lifecycle <> 'ARCHIVED'), 0) as average_cost_cents
    from offers o
    join card_variants v on v.id = o.variant_id
    join catalog_cards c on c.id = v.catalog_card_id
   where o.kind = 'CARD' and ${where}
   order by o.id
   for update of o`;

/** Recalcule une offre (après une entrée en stock, un changement de coût…). */
export function refreshOfferPricing(sql: Db, offerId: string): Promise<PricingResult> {
  return withTx(sql, async (tx) => {
    const [offer] = await offerState(tx, tx`o.id = ${offerId}`);
    if (!offer) throw new DomainError("OFFER_NOT_FOUND", "offer not found");
    const quotes = (await referenceQuotes(tx, [offer.variantId])).get(offer.variantId) ?? [];
    return applyPricing(tx, offer, quotes, await pricingContext(tx));
  });
}

/** Recalcule toutes les offres, ou celles d'une série (après import de nouvelles cotations). */
export function refreshPricing(sql: Db, scope: { setId?: string; language?: string } = {}): Promise<number> {
  return withTx(sql, async (tx) => {
    const offers = await offerState(
      tx,
      scope.setId ? tx`c.set_id = ${scope.setId} and c.language = ${scope.language ?? "fr"}` : tx`true`,
    );
    const quotes = await referenceQuotes(tx, [...new Set(offers.map((o) => o.variantId))]);
    const context = await pricingContext(tx);
    for (const offer of offers) await applyPricing(tx, offer, quotes.get(offer.variantId) ?? [], context);
    return offers.length;
  });
}

export interface SetOfferPriceInput {
  offerId: string;
  targetPriceCents: number;
  /** Par défaut : calculé depuis le prix cible et le coût moyen. */
  floorPriceCents?: number;
  /** Par défaut : la catégorie du palier de prix (vrac, lot, unité, premium). */
  category?: Exclude<OfferCategory, "REVIEW">;
  actor: string;
}

/** Décision humaine sur le prix et la catégorie d'une offre ; auditée. Les règles ne la modifieront plus. */
export async function setOfferPrice(sql: Db, input: SetOfferPriceInput): Promise<OfferPricing> {
  for (const value of [input.targetPriceCents, input.floorPriceCents ?? 0]) {
    if (!Number.isInteger(value) || value < 0) throw new DomainError("INVALID_PRICE", "prices must be non-negative integer cents");
  }
  return withTx(sql, async (tx) => {
    const [offer] = await offerState(tx, tx`o.id = ${input.offerId}`);
    if (!offer) throw new DomainError("OFFER_NOT_FOUND", "offer not found");
    const context = await pricingContext(tx);
    const { settings } = context;
    const category = input.category ?? tierOf(input.targetPriceCents, settings);
    const floor = input.floorPriceCents ?? Math.min(floorFor(input.targetPriceCents, offer.averageCostCents, settings, category, context.saleCost), input.targetPriceCents);
    if (floor > input.targetPriceCents) throw new DomainError("FLOOR_ABOVE_TARGET", "the floor price cannot exceed the target price");

    const [before] = await tx`select target_price_cents, floor_price_cents, category, price_source from offers where id = ${offer.id}`;
    await tx`
      update offers set target_price_cents = ${input.targetPriceCents}, floor_price_cents = ${floor},
                        category = ${category}, price_source = 'MANUAL'
       where id = ${offer.id}`;
    await tx`
      insert into audit_events (actor, action, entity, entity_id, before, after)
      values (${input.actor}, 'offer_price_set', 'offer', ${offer.id}, ${tx.json(before as never)},
              ${tx.json({ targetPriceCents: input.targetPriceCents, floorPriceCents: floor, category })})`;
    const quotes = (await referenceQuotes(tx, [offer.variantId])).get(offer.variantId) ?? [];
    await applyPricing(tx, { ...offer, priceSource: "MANUAL", targetPriceCents: input.targetPriceCents }, quotes, context);
    return (await listOfferPricing(tx, { offerId: offer.id, status: "ALL", includeEmpty: true })).items[0]!;
  });
}

// ───────────────────────── Lecture ─────────────────────────

export interface OfferPricing {
  offerId: string;
  offerSku: string;
  condition: CardCondition;
  isUnique: boolean;
  category: OfferCategory;
  targetPriceCents: number | null;
  floorPriceCents: number | null;
  suggestedPriceCents: number | null;
  priceSource: PriceSource;
  reasons: PriceReason[];
  /** La cote qui fonde le prix suggéré, dans la devise du compte ; `rateDay` : jour du taux quand elle a été convertie. */
  reference: { quoteType: ReferenceType; amountCents: number; observedAt: Date; source: PriceSourceId; rateDay: string | null } | null;
  /** Estimation d'après les ventes réussies ; null sans vente récente (le prix vient alors des annonces). */
  sales: SalesEstimate | null;
  pricedAt: Date | null;
  onHand: number;
  averageCostCents: number;
  card: {
    variantId: string;
    name: string;
    setId: string;
    localNumber: string;
    language: string;
    imageUrl: string | null;
    finish: string;
    edition: string;
  };
}

export interface OfferPricingQuery {
  /** REVIEW : offres avec un motif de revue ou sans prix. */
  status?: "REVIEW" | "ALL";
  q?: string;
  offerId?: string;
  /** Inclure les offres sans stock (par défaut non : rien à vendre, rien à tarifer). */
  includeEmpty?: boolean;
  limit?: number;
  offset?: number;
}

const likeEscape = (s: string) => s.replace(/[\\%_]/g, "\\$&");

/** Offres avec leur prix, triées par enjeu (valeur du stock concerné) : la file de revue traite le plus important d'abord. */
export async function listOfferPricing(
  sql: Db,
  query: OfferPricingQuery = {},
): Promise<{ items: OfferPricing[]; total: number; reviewCount: number; allCount: number }> {
  const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
  const offset = Math.max(query.offset ?? 0, 0);
  const q = query.q?.trim();
  const needsReview = sql`(jsonb_array_length(o.price_reasons) > 0 or o.target_price_cents is null)`;

  const base = sql`
    from offers o
    join card_variants v on v.id = o.variant_id
    join catalog_cards c on c.id = v.catalog_card_id
    join lateral (
      select coalesce(sum(s.on_hand), 0)::int as on_hand,
             coalesce((sum(s.on_hand::bigint * s.unit_cost_cents) / nullif(sum(s.on_hand), 0))::int, 0) as average_cost_cents
        from stock_items s where s.offer_id = o.id and s.lifecycle <> 'ARCHIVED') st on true
   where o.kind = 'CARD' and ${query.includeEmpty ? sql`true` : sql`st.on_hand > 0`}
     ${query.offerId ? sql`and o.id = ${query.offerId}` : sql``}
     ${q ? sql`and (upper(o.offer_sku) like upper(${likeEscape(q)}) || '%'
                 or f_unaccent(lower(c.name)) like '%' || f_unaccent(lower(${likeEscape(q)})) || '%')` : sql``}`;

  const [items, [counts]] = await Promise.all([
    sql<OfferPricing[]>`
      select o.id as offer_id, o.offer_sku, o.condition, o.is_unique, o.category, o.target_price_cents, o.floor_price_cents,
             o.suggested_price_cents, o.price_source, o.price_reasons as reasons, o.priced_at,
             case when o.reference_price_cents is null then null else jsonb_build_object(
               'quoteType', o.reference_quote_type, 'amountCents', o.reference_price_cents, 'observedAt', o.reference_observed_at,
               'source', coalesce(o.reference_source, 'cardmarket'), 'rateDay', to_char(o.reference_rate_day, 'YYYY-MM-DD')) end as reference,
             o.sales_estimate as sales, st.on_hand, st.average_cost_cents,
             jsonb_build_object('variantId', v.id, 'name', c.name, 'setId', c.set_id, 'localNumber', c.local_number,
               'language', c.language, 'imageUrl', c.image_url, 'finish', v.finish, 'edition', v.edition) as card
      ${base}
        ${query.status === "REVIEW" ? sql`and ${needsReview}` : sql``}
      order by st.on_hand::bigint * coalesce(o.suggested_price_cents, o.target_price_cents, 0) desc, o.offer_sku
      limit ${limit} offset ${offset}`,
    sql<{ allCount: number; reviewCount: number }[]>`
      select count(*)::int as all_count, (count(*) filter (where ${needsReview}))::int as review_count ${base}`,
  ]);
  const { allCount, reviewCount } = counts!;
  return { items, total: query.status === "REVIEW" ? reviewCount : allCount, reviewCount, allCount };
}

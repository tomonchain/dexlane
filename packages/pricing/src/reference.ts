import { accountMarket, type Db } from "@dexlane/db";
import { DomainError, convertAmount, defaultPriceSource, type PriceSourceId } from "@dexlane/shared";

/*
 * Prix de référence d'un compte (#220). Les cotes viennent de Cardmarket (en euros) ou de TCGplayer (en dollars) ; un
 * compte dans une autre devise que celle de sa source les lit converties au dernier taux publié par la Banque centrale
 * européenne, relevé une fois par jour. La date du taux accompagne chaque prix suggéré.
 */

export { defaultPriceSource, type PriceSourceId };
export const PRICE_SOURCES: PriceSourceId[] = ["cardmarket", "tcgplayer"];
export const SOURCE_CURRENCY: Record<PriceSourceId, "EUR" | "USD"> = { cardmarket: "EUR", tcgplayer: "USD" };

// ───────────────────────── Taux de change ─────────────────────────

export interface RatesReading {
  /** Jour de publication (AAAA-MM-JJ). */
  day: string;
  /** Unités de chaque devise pour un euro. */
  rates: Record<string, number>;
}
export type RatesSource = () => Promise<RatesReading>;

const ECB_DAILY = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml";

/** Lit le fichier quotidien de la BCE : `<Cube time="2026-12-03"><Cube currency="USD" rate="1.0625"/>…`. */
export function parseEcbRates(xml: string): RatesReading {
  const day = /time=['"](\d{4}-\d{2}-\d{2})['"]/.exec(xml)?.[1];
  const rates: Record<string, number> = {};
  for (const [, currency, rate] of xml.matchAll(/currency=['"]([A-Z]{3})['"]\s+rate=['"]([0-9.]+)['"]/g)) {
    const value = Number(rate);
    if (value > 0 && Number.isFinite(value)) rates[currency!] = value;
  }
  if (!day || Object.keys(rates).length === 0) throw new DomainError("RATES_UNREADABLE", "the exchange rates file could not be read");
  return { day, rates };
}

/** Les taux du jour, pris à la BCE. */
export const ecbRates = (fetcher: typeof fetch = fetch): RatesSource => async () => {
  const res = await fetcher(ECB_DAILY, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new DomainError("RATES_UNAVAILABLE", `exchange rates: HTTP ${res.status}`);
  return parseEcbRates(await res.text());
};

/** Enregistre un relevé (base sans cloisonnement : les taux sont communs à l'installation). Rejouable. */
export async function saveRates(root: Db, reading: RatesReading): Promise<{ day: string; currencies: number }> {
  const rows = Object.entries(reading.rates).map(([currency, perEur]) => ({ day: reading.day, currency, per_eur: perEur }));
  await root`insert into exchange_rates ${root(rows)} on conflict (day, currency) do update set per_eur = excluded.per_eur`;
  return { day: reading.day, currencies: rows.length };
}

/** Relève les taux du jour ; un échec laisse les derniers taux connus en place. */
export async function refreshRates(root: Db, source: RatesSource): Promise<{ day: string; currencies: number }> {
  return saveRates(root, await source());
}

/** Dernier taux connu de chaque devise demandée : unités pour un euro, et son jour. L'euro vaut toujours 1. */
async function latestRates(sql: Db, currencies: string[]): Promise<Map<string, { perEur: number; day: string | null }>> {
  const known = new Map<string, { perEur: number; day: string | null }>([["EUR", { perEur: 1, day: null }]]);
  const wanted = currencies.filter((c) => c !== "EUR");
  if (wanted.length === 0) return known;
  const rows = await sql<{ currency: string; perEur: string; day: string }[]>`
    select distinct on (currency) currency, per_eur, to_char(day, 'YYYY-MM-DD') as day
      from exchange_rates where currency in ${sql(wanted)} order by currency, day desc`;
  for (const r of rows) known.set(r.currency, { perEur: Number(r.perEur), day: r.day });
  return known;
}

/**
 * Taux d'une devise à l'autre au dernier relevé : unités de `to` pour une unité de `from` (1 sans conversion) ; null
 * tant qu'aucun taux n'est connu pour l'une des deux.
 */
export async function exchangeRate(sql: Db, from: string, to: string): Promise<number | null> {
  if (from === to) return 1;
  const rates = await latestRates(sql, [from, to]);
  const [a, b] = [rates.get(from), rates.get(to)];
  return a && b ? b.perEur / a.perEur : null;
}

// ───────────────────────── Référence du compte ─────────────────────────

/** Comment une source se lit dans la devise du compte. */
export interface SourceRate {
  source: PriceSourceId;
  /** Devise des cotes de la source. */
  sourceCurrency: string;
  /** Unités de la devise du compte pour une unité de celle de la source ; 1 sans conversion ; null si aucun taux n'est connu. */
  rate: number | null;
  /** Jour du taux ; null sans conversion. */
  rateDay: string | null;
}

export interface PriceReference extends SourceRate {
  /** Devise du compte : celle des prix suggérés. */
  currency: string;
  /** La source est celle du pays du compte (aucun choix enregistré). */
  byDefault: boolean;
  /** L'autre source : elle prend le relais d'une carte que TCGplayer ne cote pas. */
  fallback: SourceRate | null;
}

/** La source des cotes du compte et le taux qui les amène dans sa devise. */
export async function priceReference(sql: Db): Promise<PriceReference> {
  const { country, currency } = await accountMarket(sql);
  const [row] = await sql<{ priceSource: PriceSourceId | null }[]>`select price_source from accounts where id = current_account_id()`;
  return { ...(await marketReference(sql, currency, row?.priceSource ?? defaultPriceSource(country))), byDefault: !row?.priceSource };
}

/**
 * Une source de cotes lue dans une devise, hors de tout compte : le taux qui l'y amène et, pour TCGplayer, Cardmarket
 * en relais. Sert au compte (`priceReference`) et aux pages publiques, qui affichent pour le pays de leur visiteur (#247).
 */
export async function marketReference(sql: Db, currency: string, source: PriceSourceId): Promise<Omit<PriceReference, "byDefault">> {
  const rates = await latestRates(sql, [currency, "USD"]);
  const rateOf = (id: PriceSourceId): SourceRate => {
    const sourceCurrency = SOURCE_CURRENCY[id];
    if (sourceCurrency === currency) return { source: id, sourceCurrency, rate: 1, rateDay: null };
    const [from, to] = [rates.get(sourceCurrency), rates.get(currency)];
    if (!from || !to) return { source: id, sourceCurrency, rate: null, rateDay: null };
    // Le jour du taux : le plus ancien des deux relevés qui le composent.
    const days = [from.day, to.day].filter((d): d is string => d !== null).sort();
    return { source: id, sourceCurrency, rate: to.perEur / from.perEur, rateDay: days[0] ?? null };
  };
  return { ...rateOf(source), currency, fallback: source === "tcgplayer" ? rateOf("cardmarket") : null };
}

/** Une cote de la source, dans la devise du compte. */
export const toAccountCurrency = (cents: number, from: SourceRate, currency: string): number =>
  from.rate === 1 ? cents : convertAmount(cents, from.sourceCurrency, currency, from.rate ?? 0);

/** Choisit la source des cotes du compte ; null revient à celle de son pays. */
export async function setPriceSource(sql: Db, source: PriceSourceId | null): Promise<void> {
  if (source !== null && !PRICE_SOURCES.includes(source)) throw new DomainError("INVALID_PRICE_SOURCE", "unknown price source");
  await sql`update accounts set price_source = ${source} where id = current_account_id()`;
}

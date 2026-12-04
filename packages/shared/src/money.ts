/**
 * Montants en unités mineures entières de la devise du compte (#219) — jamais de flottants pour l'argent. Pour l'euro,
 * le dollar ou la livre ce sont des centimes ; pour une devise sans centimes (yen), l'unité elle-même. Les colonnes et
 * les champs gardent leur nom en `…Cents`.
 */
export type Cents = number;

export function assertCents(value: number, name = "amount"): Cents {
  if (!Number.isSafeInteger(value)) throw new Error(`${name} must be an integer number of cents`);
  return value;
}

/** Pays et devise d'un compte créé avant qu'ils ne se choisissent, et d'une installation qui n'a rien réglé. */
export const DEFAULT_COUNTRY = "FR";
export const DEFAULT_CURRENCY = "EUR";

/**
 * Devises qu'un compte peut choisir (ISO 4217) : celles des places de marché où se vendent des cartes, dont la Banque
 * centrale européenne publie le taux chaque jour (#220) et dont les montants tiennent dans un entier de la base.
 */
export const CURRENCIES = [
  "EUR", "USD", "GBP", "CAD", "AUD", "CHF", "JPY", "SEK", "NOK", "DKK", "PLN", "CZK", "HUF", "RON", "NZD", "SGD", "HKD", "MXN", "BRL",
  "KRW", "THB", "PHP", "MYR", "INR", "ZAR", "ILS", "TRY",
] as const;
export type Currency = (typeof CURRENCIES)[number];
export const isCurrency = (value: unknown): value is Currency => typeof value === "string" && (CURRENCIES as readonly string[]).includes(value);

/** Pays (ISO 3166-1 alpha-2). Leur nom s'affiche avec `Intl.DisplayNames`. */
export const COUNTRIES = (
  "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN " +
  "CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM " +
  "HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK " +
  "ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW " +
  "SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI " +
  "VN VU WF WS YE YT ZA ZM ZW"
).split(" ");
export const isCountry = (value: unknown): value is string => typeof value === "string" && COUNTRIES.includes(value);

const EURO_COUNTRIES = "AD AT AX BE BL CY DE EE ES FI FR GF GP GR HR IE IT LT LU LV MC ME MF MQ MT NL PM PT RE SI SK SM VA YT BG".split(" ");
const COUNTRY_CURRENCY: Record<string, Currency> = {
  ...Object.fromEntries(EURO_COUNTRIES.map((c) => [c, "EUR"])),
  US: "USD", PR: "USD", GU: "USD", VI: "USD", GB: "GBP", GG: "GBP", JE: "GBP", IM: "GBP", CA: "CAD", AU: "AUD", CH: "CHF", LI: "CHF", JP: "JPY",
  SE: "SEK", NO: "NOK", DK: "DKK", PL: "PLN", CZ: "CZK", HU: "HUF", RO: "RON", NZ: "NZD", SG: "SGD", HK: "HKD", MX: "MXN", BR: "BRL", KR: "KRW",
  TH: "THB", PH: "PHP", MY: "MYR", IN: "INR", ZA: "ZAR", IL: "ILS", TR: "TRY",
};
/** La devise proposée pour un pays : la sienne si un compte peut la choisir, sinon le dollar. */
export const currencyOf = (country: string): Currency => COUNTRY_CURRENCY[country] ?? "USD";

/** Source des cotes d'un compte (#220) : Cardmarket publie en euros, TCGplayer en dollars. */
export type PriceSourceId = "cardmarket" | "tcgplayer";
/** La source proposée pour un pays : TCGplayer aux États-Unis, Cardmarket ailleurs. */
export const defaultPriceSource = (country: string): PriceSourceId => (country === "US" ? "tcgplayer" : "cardmarket");

const decimals = new Map<string, number>();
/** Nombre de décimales d'une devise : 2 pour l'euro ou le dollar, 0 pour le yen. */
export function currencyDecimals(currency: string): number {
  let n = decimals.get(currency);
  if (n === undefined) {
    try {
      n = new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
    } catch {
      n = 2;
    }
    decimals.set(currency, n);
  }
  return n;
}

/** Montant en unités mineures → nombre dans l'unité de la devise (1234 → 12,34 € ; 1234 → 1 234 ¥). */
export const toMajor = (cents: Cents, currency: string): number => cents / 10 ** currencyDecimals(currency);

/** Montant écrit pour une API (« 12.34 », « 1234 » en yens) : point décimal, décimales de la devise. */
export const amountString = (cents: Cents, currency: string): string => toMajor(cents, currency).toFixed(currencyDecimals(currency));

/**
 * Montant d'une API ou d'une saisie (« 12.34 », « 12,3 », « 12 ») → unités mineures de la devise ; null si ce n'est pas
 * un montant positif, ou s'il a plus de décimales que la devise n'en a (« 12,5 » en yens).
 */
export function parseAmount(input: string, currency: string): Cents | null {
  const digits = currencyDecimals(currency);
  const m = /^(\d{1,9})(?:[.,](\d+))?$/.exec(input.trim());
  if (!m) return null;
  const frac = m[2] ?? "";
  if (frac.length > digits) return null;
  const cents = Number(m[1]) * 10 ** digits + Number(frac.padEnd(digits, "0") || 0);
  // Les montants tiennent dans un entier de la base.
  return cents <= 999_999_999 ? cents : null;
}

/** Montant mis en forme dans une langue (`fr-FR`, `en-US`) : « 12,50 € », « $12.50 », « ¥1,250 ». */
export function formatAmount(cents: Cents, currency: string, locale: string, options: Intl.NumberFormatOptions = {}): string {
  return new Intl.NumberFormat(locale, { style: "currency", currency, ...options }).format(toMajor(cents, currency));
}

/** Le symbole d'une devise dans une langue : « € », « $ », « £ », « CA$ ». */
export function currencySymbol(currency: string, locale: string): string {
  const part = new Intl.NumberFormat(locale, { style: "currency", currency }).formatToParts(0).find((p) => p.type === "currency");
  return part?.value ?? currency;
}

/**
 * La langue dans laquelle un pays écrit ses montants (`fr-FR`, `en-US`, `ja-JP`), pour un texte destiné aux acheteurs
 * de ce pays : le prix d'une annonce. Inconnue, l'anglais international.
 */
export function countryLocale(country: string): string {
  try {
    const likely = new Intl.Locale(`und-${country}`).maximize();
    return likely.language && likely.language !== "und" ? `${likely.language}-${country}` : "en-001";
  } catch {
    return "en-001";
  }
}

/** Langues de cartes qu'un compte peut avoir par défaut : celles que le catalogue et le scan proposent. */
export const CARD_LANGUAGES = ["fr", "en", "de", "it", "es", "pt", "ja"] as const;
export type CardLanguage = (typeof CARD_LANGUAGES)[number];

/**
 * La langue des cartes qu'on vend d'abord dans un pays (#223) : celle du pays quand le catalogue l'a (français en
 * France, allemand en Allemagne, japonais au Japon), sinon l'anglais. C'est un point de départ : chaque scan, chaque
 * lot et chaque recherche peut en choisir une autre.
 */
export function cardLanguageOf(country: string): CardLanguage {
  const language = countryLocale(country).slice(0, 2);
  return CARD_LANGUAGES.find((l) => l === language) ?? "en";
}

/**
 * Montant converti d'une devise à l'autre, en unités mineures de chacune. `rate` : unités de `to` pour une unité de
 * `from` (1 € = 1,0625 $ → 1.0625).
 */
export function convertAmount(cents: Cents, from: string, to: string, rate: number): Cents {
  return Math.round(cents * rate * 10 ** (currencyDecimals(to) - currencyDecimals(from)));
}

/**
 * Ordre de grandeur d'un euro dans une devise, en nombre rond : sert à proposer des seuils par défaut qui se lisent bien
 * (« 1 € » devient « $1 », « ¥100 », « 10 kr »), pas à convertir un montant.
 */
const EURO_MAGNITUDE: Record<string, number> = {
  JPY: 100, SEK: 10, NOK: 10, DKK: 10, PLN: 5, CZK: 25, HUF: 500, RON: 5, HKD: 10, MXN: 20, BRL: 5, KRW: 1000, THB: 40, PHP: 50, MYR: 5, INR: 100,
  ZAR: 20, ILS: 5, TRY: 50,
};
/** Un seuil par défaut pensé en centimes d'euro, dans l'unité mineure d'une devise : 100 → 100 ($1), 100 (¥100), 1000 (10 kr). */
export function defaultAmount(euroCents: Cents, currency: string): Cents {
  return Math.round(euroCents * (EURO_MAGNITUDE[currency] ?? 1) * 10 ** (currencyDecimals(currency) - 2));
}

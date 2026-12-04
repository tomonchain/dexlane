import { cache } from "react";
import { DEFAULT_COUNTRY, DEFAULT_CURRENCY, DEFAULT_TIMEZONE, isCountry, isCurrency, todayIn } from "@dexlane/shared";
import { EDITION } from "../config/edition";
import { EN } from "./i18n/en";

/**
 * Langue de l'interface. Le français est la langue source : chaque texte s'écrit en français dans le code et passe par
 * `t()`, qui le remplace par sa traduction anglaise quand l'anglais est choisi (dictionnaire `lib/i18n/en`).
 * Un texte absent du dictionnaire reste en français ; `pnpm --filter @dexlane/web i18n` liste les manquants.
 *
 * La langue vient d'un cookie (choisie dans Compte), à défaut de la langue du navigateur. Le fournisseur
 * `I18nProvider` la pose à chaque rendu, avant les composants qui traduisent : `t()` ne s'appelle donc jamais au
 * chargement d'un module (une constante de module garde ses textes en français, traduits là où ils s'affichent).
 */
export type Locale = "fr" | "en";
export const LOCALES: { value: Locale; label: string }[] = [
  { value: "fr", label: "Français" },
  { value: "en", label: "English" },
];
export const LOCALE_COOKIE = "dexlane-locale";
/** Fuseau horaire du compte, tel que le serveur l'a donné à cet appareil (#218) : l'affichage des dates le suit. */
export const TIMEZONE_COOKIE = "dexlane-tz";
/** Devise du compte, telle que le serveur l'a donnée à cet appareil (#219) : les montants s'affichent et se saisissent dans celle-ci. */
export const CURRENCY_COOKIE = "dexlane-currency";
/** Pays du compte (#219), donné de la même façon : le prix d'une annonce s'écrit comme dans ce pays. */
export const COUNTRY_COOKIE = "dexlane-country";

/**
 * Langue en cours. Dans le navigateur, et pendant le rendu serveur des composants client, c'est celle que pose
 * `I18nProvider` en tête de l'arbre. Les composants serveur (écrans de compte) lisent celle de leur requête, posée par
 * leur layout avec `setRequestLocale` : gardée par `cache()`, elle ne se mélange pas avec une requête servie en
 * même temps dans une autre langue. Hors d'un rendu de composants serveur, `cache()` ne garde rien.
 */
let current: Locale = "fr";
let currentIntl = "fr-FR";
let currentTimeZone = DEFAULT_TIMEZONE;
let currentCurrency: string = DEFAULT_CURRENCY;
let currentCountry: string = DEFAULT_COUNTRY;
const request = cache((): { locale: Locale | null; intl: string | null; timeZone: string | null; currency: string | null; country: string | null } =>
  ({ locale: null, intl: null, timeZone: null, currency: null, country: null }));

/** Ce que le compte fixe pour l'affichage, en plus de la langue : son fuseau horaire (#218), sa devise et son pays (#219). */
export interface AccountFormats { timeZone?: string; currency?: string; country?: string }

export const getLocale = (): Locale => request().locale ?? current;
/** Pose la langue, la région de ses formats si elle est connue (`en-US`, `fr-CA`), le fuseau horaire et la devise du compte. */
export function setCurrentLocale(locale: Locale, intl: string = DEFAULT_INTL[locale], account: AccountFormats = {}) {
  current = locale;
  currentIntl = intl;
  currentTimeZone = account.timeZone ?? DEFAULT_TIMEZONE;
  currentCurrency = account.currency ?? DEFAULT_CURRENCY;
  currentCountry = account.country ?? DEFAULT_COUNTRY;
}
/** Langue de la requête en cours, pour les composants serveur ; à appeler dans leur layout. */
export function setRequestLocale(locale: Locale, intl: string = DEFAULT_INTL[locale], account: AccountFormats = {}) {
  const store = request();
  store.locale = locale;
  store.intl = intl;
  store.timeZone = account.timeZone ?? DEFAULT_TIMEZONE;
  store.currency = account.currency ?? DEFAULT_CURRENCY;
  store.country = account.country ?? DEFAULT_COUNTRY;
}
/**
 * Formats de nombres, de montants et de dates quand la région n'est pas connue. L'anglais s'écrit alors à la
 * britannique : jour avant le mois, comme partout hors des États-Unis.
 */
const DEFAULT_INTL: Record<Locale, string> = { fr: "fr-FR", en: "en-GB" };
/** Locale des formats de nombres, de montants et de dates. */
export const intlLocale = () => request().intl ?? currentIntl;
/**
 * Fuseau horaire du compte (#218) : les dates et les heures s'affichent dans celui-ci, et « aujourd'hui » est le jour
 * qu'il est pour la boutique, le même que celui du serveur quand il planifie. Tant que le serveur ne l'a pas donné à
 * cet appareil, c'est l'heure de Paris.
 */
export const timeZone = () => request().timeZone ?? currentTimeZone;
/**
 * Devise du compte (#219) : tous ses montants (prix, coûts, ventes) sont dans celle-ci. Tant que le serveur ne l'a pas
 * donnée à cet appareil, l'euro.
 */
export const currency = () => request().currency ?? currentCurrency;
/** Une devise lue dans un cookie : gardée si un compte peut l'avoir. */
export const resolveCurrency = (value: string | undefined): string => (isCurrency(value) ? value : DEFAULT_CURRENCY);
/** Pays du compte (#219), « FR », « US » ; la France tant que le serveur ne l'a pas donné à cet appareil. */
export const country = () => request().country ?? currentCountry;
export const resolveCountry = (value: string | undefined): string => (isCountry(value) ? value : DEFAULT_COUNTRY);
/** La date du jour pour le compte, « 2026-11-18 ». */
export const accountToday = () => todayIn(timeZone());

/** Traductions des textes propres à l'édition (`EDITION.en`), quand elle en fournit. */
const editionTexts: Record<string, string> = (EDITION as { en?: Record<string, string> }).en ?? {};

type Vars = Record<string, string | number>;
const fill = (template: string, vars?: Vars) =>
  vars ? template.replace(/\{(\w+)\}/g, (match, key: string) => (key in vars ? String(vars[key]) : match)) : template;

/** Traduit un texte écrit en français dans une langue donnée (titres de page, hors du rendu). */
export function translate(locale: Locale, text: string, vars?: Vars): string {
  return fill(locale === "en" ? (EN[text] ?? editionTexts[text] ?? text) : text, vars);
}

/** Traduit un texte écrit en français ; `{nom}` est remplacé par `vars.nom`. */
export function t(text: string, vars?: Vars): string {
  return translate(getLocale(), text, vars);
}

const pluralRules: Partial<Record<Locale, Intl.PluralRules>> = {};
/**
 * Accord en nombre : `tn(n, "{n} carte", "{n} cartes")`. Le singulier est celui de la langue (`Intl.PluralRules`) :
 * 0 et 1 en français, 1 seulement en anglais ; `{n}` est le nombre mis en forme.
 */
export function tn(n: number, one: string, many: string, vars?: Vars): string {
  const locale = getLocale();
  const singular = (pluralRules[locale] ??= new Intl.PluralRules(locale)).select(n) === "one";
  return t(singular ? one : many, { n: n.toLocaleString(intlLocale()), ...vars });
}

/** Langue d'une requête : le cookie, sinon le français si c'est la langue préférée du navigateur, sinon l'anglais. */
export function resolveLocale(cookie: string | undefined, acceptLanguage: string | null | undefined): Locale {
  if (cookie === "fr" || cookie === "en") return cookie;
  const first = (acceptLanguage ?? "").split(",")[0]?.trim().toLowerCase() ?? "";
  return first === "" || first.startsWith("fr") ? "fr" : "en";
}

/**
 * Région des formats, d'après les langues du navigateur : la première qui est une variante de la langue de
 * l'interface (`en-US` pour l'anglais, `fr-CA` pour le français). Un vendeur américain lit ses dates mois en tête, un
 * vendeur britannique jour en tête. Sans variante connue, le format par défaut de la langue.
 */
export function resolveIntl(locale: Locale, acceptLanguage: string | null | undefined): string {
  for (const part of (acceptLanguage ?? "").split(",")) {
    const tag = part.split(";")[0]!.trim();
    if (!new RegExp(`^${locale}-[A-Za-z]{2}$`, "i").test(tag)) continue;
    try {
      return Intl.getCanonicalLocales(tag)[0] ?? DEFAULT_INTL[locale];
    } catch {
      continue;
    }
  }
  return DEFAULT_INTL[locale];
}

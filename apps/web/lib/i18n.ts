import { cache } from "react";
import {
  DEFAULT_COUNTRY, DEFAULT_CURRENCY, DEFAULT_TIMEZONE, INTERFACE_LOCALES, interfaceLocale, isCountry, isCurrency, preferredLocale, todayIn,
  type InterfaceLocale,
} from "@dexlane/shared";
import { EDITION } from "../config/edition";
import { DICTIONARIES, entryOf, pluralOf, type Dictionary, type TranslatedLocale } from "./i18n/dictionaries";

/**
 * Langue de l'interface. Le français est la langue source : chaque texte s'écrit en français dans le code et passe par
 * `t()`, qui le remplace par sa traduction dans la langue choisie (un dictionnaire par langue, `lib/i18n/<langue>`,
 * chargé à la demande : `loadDictionary`). Un texte absent du dictionnaire reste en français ;
 * `pnpm --filter @dexlane/web i18n` liste les manquants de chaque langue.
 *
 * La langue vient d'un cookie (choisie dans Compte), à défaut de la langue du navigateur. Le fournisseur
 * `I18nProvider` la pose à chaque rendu, avant les composants qui traduisent : `t()` ne s'appelle donc jamais au
 * chargement d'un module (une constante de module garde ses textes en français, traduits là où ils s'affichent).
 *
 * Les langues elles-mêmes sont dans `@dexlane/shared` (`INTERFACE_LOCALES`), que l'API lit aussi (#225).
 */
export type Locale = InterfaceLocale;
export const LOCALES: readonly { value: Locale; label: string }[] = INTERFACE_LOCALES;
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
/**
 * Calcule des textes dans une autre langue que celle en cours, puis la rétablit : ceux d'un document destiné à
 * quelqu'un d'autre (bon de livraison et reçu dans la langue de l'acheteur, #227). `compute` est synchrone et rend des
 * textes prêts à afficher, pas des composants qui traduiraient plus tard ; le dictionnaire de la langue doit être là
 * (`loadDictionary`). Côté navigateur seulement : un composant serveur lit la langue de sa requête.
 */
export function inLocale<T>(locale: Locale, intl: string | undefined, compute: () => T): T {
  const before = [current, currentIntl] as const;
  current = locale;
  currentIntl = intl ?? DEFAULT_INTL[locale];
  try {
    return compute();
  } finally {
    [current, currentIntl] = before;
  }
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
const DEFAULT_INTL = Object.fromEntries(INTERFACE_LOCALES.map((l) => [l.value, l.intl])) as Record<Locale, string>;
/** Région des formats d'une langue quand le navigateur n'en donne pas : `en-GB` pour l'anglais. */
export const defaultIntl = (locale: Locale): string => DEFAULT_INTL[locale];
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

/** Traductions des textes propres à l'édition, quand elle en fournit : un champ par langue (`EDITION.en`). */
const editionTexts = (locale: Locale): Record<string, string> => (EDITION as Partial<Record<Locale, Record<string, string>>>)[locale] ?? {};

/** Dictionnaires déjà chargés, et ceux en cours de chargement (une seule demande par langue). */
const loaded: Partial<Record<TranslatedLocale, Dictionary>> = {};
const loading: Partial<Record<TranslatedLocale, Promise<void>>> = {};
const READY = Promise.resolve();

/** Le dictionnaire de cette langue est-il là ? Le français, langue source, n'en a pas. */
export const hasDictionary = (locale: Locale): boolean => locale === "fr" || loaded[locale] !== undefined;

/**
 * Charge le dictionnaire d'une langue, une fois. À attendre avant de traduire : `requestLocale()` le fait pour les
 * composants serveur, `I18nProvider` pour le reste de l'arbre. La promesse est la même à chaque appel pour une langue.
 */
export function loadDictionary(locale: Locale): Promise<void> {
  if (locale === "fr") return READY;
  return (loading[locale] ??= DICTIONARIES[locale]().then((dictionary) => {
    loaded[locale] = dictionary;
  }));
}

type Vars = Record<string, string | number>;
const fill = (template: string, vars?: Vars) =>
  vars ? template.replace(/\{(\w+)\}/g, (match, key: string) => (key in vars ? String(vars[key]) : match)) : template;

/** Traduit un texte écrit en français dans une langue donnée (titres de page, hors du rendu). */
export function translate(locale: Locale, text: string, vars?: Vars): string {
  if (locale === "fr") return fill(text, vars);
  const dictionary = loaded[locale];
  return fill((dictionary && entryOf(dictionary, text)) ?? editionTexts(locale)[text] ?? text, vars);
}

/** Traduit un texte écrit en français ; `{nom}` est remplacé par `vars.nom`. */
export function t(text: string, vars?: Vars): string {
  return translate(getLocale(), text, vars);
}

const pluralRules: Partial<Record<Locale, Intl.PluralRules>> = {};
/**
 * Accord en nombre : `tn(n, "{n} carte", "{n} cartes")`. La catégorie du nombre est celle de la langue
 * (`Intl.PluralRules`) : le singulier vaut pour 0 et 1 en français, pour 1 seulement en anglais, et le japonais n'en a
 * pas. Une langue qui a d'autres catégories (`few`, `many`…) donne ses formes sous le texte au pluriel, dans son
 * dictionnaire. `{n}` est le nombre mis en forme.
 */
export function tn(n: number, one: string, many: string, vars?: Vars): string {
  const locale = getLocale();
  const category = (pluralRules[locale] ??= new Intl.PluralRules(locale)).select(n);
  const filled = { n: n.toLocaleString(intlLocale()), ...vars };
  const dictionary = locale === "fr" ? undefined : loaded[locale];
  const accorded = dictionary && pluralOf(dictionary, category, one, many);
  return accorded === undefined ? t(category === "one" ? one : many, filled) : fill(accorded, filled);
}

/** Langue d'une requête : le cookie, sinon la première langue du navigateur que l'interface parle (`preferredLocale`). */
export function resolveLocale(cookie: string | undefined, acceptLanguage: string | null | undefined): Locale {
  return interfaceLocale(cookie) ?? preferredLocale(acceptLanguage);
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

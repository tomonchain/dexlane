"use client";

import { use, useEffect, type ReactNode } from "react";
import {
  COUNTRY_COOKIE, CURRENCY_COOKIE, LOCALE_COOKIE, TIMEZONE_COOKIE, country, currency, getLocale, hasDictionary, loadDictionary, setCurrentLocale, timeZone,
  type Locale,
} from "@/lib/i18n";

/**
 * Pose la langue de l'interface avant le rendu des composants qui traduisent (serveur comme navigateur). `intl` est la
 * région des formats (dates, nombres), lue par le serveur dans les langues du navigateur ; `timeZone`, `currency` et
 * `country` sont le fuseau horaire, la devise et le pays du compte : les mêmes des deux côtés.
 *
 * Le dictionnaire de la langue se charge à la demande (#225) : le rendu attend qu'il soit là, côté serveur comme à
 * l'hydratation, pour que rien ne s'affiche d'abord en français.
 */
export function I18nProvider({ locale, intl, timeZone, currency, country, children }: {
  locale: Locale; intl?: string; timeZone?: string; currency?: string; country?: string; children: ReactNode;
}) {
  if (!hasDictionary(locale)) use(loadDictionary(locale));
  setCurrentLocale(locale, intl, { timeZone, currency, country });
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  return children;
}

const YEAR = 60 * 60 * 24 * 365;
const remember = (locale: Locale) => {
  document.cookie = `${LOCALE_COOKIE}=${locale}; path=/; max-age=${YEAR}; samesite=lax`;
};
const rememberTimeZone = (zone: string) => {
  document.cookie = `${TIMEZONE_COOKIE}=${encodeURIComponent(zone)}; path=/; max-age=${YEAR}; samesite=lax`;
};
const rememberMarket = (name: string, code: string) => {
  document.cookie = `${name}=${encodeURIComponent(code)}; path=/; max-age=${YEAR}; samesite=lax`;
};

interface Synced { locale: Locale | null; timezone: string | null; currency: string | null; country: string | null }
/**
 * La langue de l'utilisateur côté serveur (#217), le fuseau horaire (#218) et la devise (#219) de son compte ; sans
 * session, la demande est refusée et rien ne change.
 */
const saveLocale = (body: { locale: Locale } | { device: Locale; deviceTimezone?: string }): Promise<Synced | null> =>
  fetch("/api/account/locale", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    .then((res) => (res.ok ? (res.json() as Promise<Synced>) : null))
    .catch(() => null);

/**
 * Change la langue : enregistrée pour un an sur cet appareil et, une fois connecté, sur le compte (les e-mails la
 * suivent, les autres appareils aussi) ; puis la page se recharge dans la nouvelle langue.
 */
export function switchLocale(locale: Locale) {
  remember(locale);
  void saveLocale({ locale }).finally(() => window.location.reload());
}

/** Le fuseau horaire de cet appareil, s'il le donne. */
const deviceTimeZone = (): string | undefined => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
};

/**
 * Accorde l'appareil et le compte. Langue : le compte n'en a pas encore (créé avant #217), il prend celle de
 * l'appareil ; il en a une autre (choisie ailleurs), l'appareil s'y range. Fuseau horaire (#218) : l'utilisateur n'en
 * a pas encore (compte tout juste créé), il prend celui de l'appareil ; l'appareil affiche ensuite les dates dans le
 * fuseau du compte, et les montants dans sa devise (#219). La page se recharge quand l'un d'eux change pour cet
 * appareil : la réponse dit alors `true`.
 */
export async function syncDevice(): Promise<boolean> {
  const device = getLocale();
  const synced = await saveLocale({ device, deviceTimezone: deviceTimeZone() });
  if (!synced) return false;
  const locale = synced.locale && synced.locale !== device ? synced.locale : null;
  const zone = synced.timezone && synced.timezone !== timeZone() ? synced.timezone : null;
  const money = synced.currency && synced.currency !== currency() ? synced.currency : null;
  const place = synced.country && synced.country !== country() ? synced.country : null;
  if (locale) remember(locale);
  if (zone) rememberTimeZone(zone);
  if (money) rememberMarket(CURRENCY_COOKIE, money);
  if (place) rememberMarket(COUNTRY_COOKIE, place);
  if (!locale && !zone && !money && !place) return false;
  window.location.reload();
  return true;
}

let synced = false;
/** Accorde l'appareil et le compte (`syncDevice`), une fois par chargement de l'application. */
export function LocaleSync() {
  useEffect(() => {
    if (synced) return;
    synced = true;
    void syncDevice();
  }, []);
  return null;
}

"use client";

import { useEffect, type ReactNode } from "react";
import { LOCALE_COOKIE, getLocale, setCurrentLocale, type Locale } from "@/lib/i18n";

/**
 * Pose la langue de l'interface avant le rendu des composants qui traduisent (serveur comme navigateur). `intl` est la
 * région des formats (dates, nombres), lue par le serveur dans les langues du navigateur : la même des deux côtés.
 */
export function I18nProvider({ locale, intl, children }: { locale: Locale; intl?: string; children: ReactNode }) {
  setCurrentLocale(locale, intl);
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  return children;
}

const remember = (locale: Locale) => {
  document.cookie = `${LOCALE_COOKIE}=${locale}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
};

/** La langue de l'utilisateur côté serveur (#217) ; sans session, la demande est refusée et rien ne change. */
const saveLocale = (body: { locale: Locale } | { device: Locale }): Promise<Locale | null> =>
  fetch("/api/account/locale", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    .then((res) => (res.ok ? (res.json() as Promise<{ locale: Locale | null }>) : null))
    .then((data) => data?.locale ?? null)
    .catch(() => null);

/**
 * Change la langue : enregistrée pour un an sur cet appareil et, une fois connecté, sur le compte (les e-mails la
 * suivent, les autres appareils aussi) ; puis la page se recharge dans la nouvelle langue.
 */
export function switchLocale(locale: Locale) {
  remember(locale);
  void saveLocale({ locale }).finally(() => window.location.reload());
}

let synced = false;
/**
 * Accorde l'appareil et le compte, une fois par chargement de l'application. Le compte n'a pas encore de langue
 * (créé avant #217) : il prend celle de l'appareil. Il en a une autre (choisie ailleurs) : l'appareil s'y range.
 */
export function LocaleSync() {
  useEffect(() => {
    if (synced) return;
    synced = true;
    const device = getLocale();
    void saveLocale({ device }).then((locale) => {
      if (!locale || locale === device) return;
      remember(locale);
      window.location.reload();
    });
  }, []);
  return null;
}

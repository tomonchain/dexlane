import "server-only";
import { DEFAULT_TIMEZONE, isTimezone } from "@dexlane/shared";
import { cookies, headers } from "next/headers";
import { COUNTRY_COOKIE, CURRENCY_COOKIE, LOCALE_COOKIE, TIMEZONE_COOKIE, loadDictionary, resolveCountry, resolveCurrency, resolveIntl, resolveLocale, type Locale } from "@/lib/i18n";

/**
 * Langue de la requête : celle choisie sur l'appareil (cookie), sinon celle du navigateur ; la région de ses formats
 * de dates et de nombres, d'après les langues du navigateur ; et ce que le compte fixe, que l'appareil a reçu du
 * serveur à l'ouverture de l'application : son fuseau horaire (#218, sinon celui de Paris), sa devise et son pays
 * (#219, sinon l'euro et la France). Le dictionnaire de la langue est chargé au passage (#225) : ce qui s'écrit côté
 * serveur après cet appel (titres de page, composants serveur) se traduit.
 */
export async function requestLocale(): Promise<{ locale: Locale; intl: string; timeZone: string; currency: string; country: string }> {
  const accepted = (await headers()).get("accept-language");
  const jar = await cookies();
  const locale = resolveLocale(jar.get(LOCALE_COOKIE)?.value, accepted);
  const zone = jar.get(TIMEZONE_COOKIE)?.value;
  await loadDictionary(locale);
  return {
    locale, intl: resolveIntl(locale, accepted),
    timeZone: isTimezone(zone) ? zone : DEFAULT_TIMEZONE,
    currency: resolveCurrency(jar.get(CURRENCY_COOKIE)?.value), country: resolveCountry(jar.get(COUNTRY_COOKIE)?.value),
  };
}

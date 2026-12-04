import "server-only";
import { DEFAULT_TIMEZONE, isTimezone } from "@dexlane/shared";
import { cookies, headers } from "next/headers";
import { COUNTRY_COOKIE, CURRENCY_COOKIE, LOCALE_COOKIE, TIMEZONE_COOKIE, resolveCountry, resolveCurrency, resolveIntl, resolveLocale, type Locale } from "@/lib/i18n";

/**
 * Langue de la requête : celle choisie sur l'appareil (cookie), sinon celle du navigateur ; la région de ses formats
 * de dates et de nombres, d'après les langues du navigateur ; et ce que le compte fixe, que l'appareil a reçu du
 * serveur à l'ouverture de l'application : son fuseau horaire (#218, sinon celui de Paris), sa devise et son pays
 * (#219, sinon l'euro et la France).
 */
export async function requestLocale(): Promise<{ locale: Locale; intl: string; timeZone: string; currency: string; country: string }> {
  const accepted = (await headers()).get("accept-language");
  const jar = await cookies();
  const locale = resolveLocale(jar.get(LOCALE_COOKIE)?.value, accepted);
  const zone = jar.get(TIMEZONE_COOKIE)?.value;
  return {
    locale, intl: resolveIntl(locale, accepted),
    timeZone: isTimezone(zone) ? zone : DEFAULT_TIMEZONE,
    currency: resolveCurrency(jar.get(CURRENCY_COOKIE)?.value), country: resolveCountry(jar.get(COUNTRY_COOKIE)?.value),
  };
}

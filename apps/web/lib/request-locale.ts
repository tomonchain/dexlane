import "server-only";
import { DEFAULT_TIMEZONE, isTimezone } from "@dexlane/shared";
import { cookies, headers } from "next/headers";
import { LOCALE_COOKIE, TIMEZONE_COOKIE, resolveIntl, resolveLocale, type Locale } from "@/lib/i18n";

/**
 * Langue de la requête : celle choisie sur l'appareil (cookie), sinon celle du navigateur ; la région de ses formats
 * de dates et de nombres, d'après les langues du navigateur ; et le fuseau horaire du compte, que l'appareil a reçu
 * du serveur à l'ouverture de l'application (#218), sinon celui de Paris.
 */
export async function requestLocale(): Promise<{ locale: Locale; intl: string; timeZone: string }> {
  const accepted = (await headers()).get("accept-language");
  const jar = await cookies();
  const locale = resolveLocale(jar.get(LOCALE_COOKIE)?.value, accepted);
  const zone = jar.get(TIMEZONE_COOKIE)?.value;
  return { locale, intl: resolveIntl(locale, accepted), timeZone: isTimezone(zone) ? zone : DEFAULT_TIMEZONE };
}

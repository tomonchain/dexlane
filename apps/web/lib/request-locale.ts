import "server-only";
import { cookies, headers } from "next/headers";
import { LOCALE_COOKIE, resolveIntl, resolveLocale, type Locale } from "@/lib/i18n";

/**
 * Langue de la requête : celle choisie sur l'appareil (cookie), sinon celle du navigateur ; et la région de ses
 * formats de dates et de nombres, d'après les langues du navigateur.
 */
export async function requestLocale(): Promise<{ locale: Locale; intl: string }> {
  const accepted = (await headers()).get("accept-language");
  const locale = resolveLocale((await cookies()).get(LOCALE_COOKIE)?.value, accepted);
  return { locale, intl: resolveIntl(locale, accepted) };
}

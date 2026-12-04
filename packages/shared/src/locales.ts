/**
 * Langues de l'interface (#225). Le français est la langue source : les textes s'écrivent en français dans le code.
 * Chaque autre langue a son dictionnaire (`apps/web/lib/i18n/<langue>`), chargé à la demande ; `intl` est la région de
 * ses formats (dates, nombres) quand le navigateur n'en donne pas.
 *
 * Ajouter une langue : une ligne ici, son dictionnaire, et son chargeur dans `apps/web/lib/i18n/dictionaries.ts` ;
 * `pnpm --filter @dexlane/web test` dit ce qui lui manque. Les e-mails et les notifications partent en anglais tant
 * qu'ils n'ont pas leurs textes dans cette langue.
 */
export const INTERFACE_LOCALES = [
  { value: "fr", label: "Français", intl: "fr-FR" },
  { value: "en", label: "English", intl: "en-GB" },
  { value: "de", label: "Deutsch", intl: "de-DE" },
  { value: "es", label: "Español", intl: "es-ES" },
  { value: "it", label: "Italiano", intl: "it-IT" },
  { value: "pt", label: "Português", intl: "pt-BR" },
  { value: "ja", label: "日本語", intl: "ja-JP" },
] as const;

export type InterfaceLocale = (typeof INTERFACE_LOCALES)[number]["value"];
export const SOURCE_LOCALE = "fr" satisfies InterfaceLocale;
export const INTERFACE_LOCALE_CODES = INTERFACE_LOCALES.map((l) => l.value) as [InterfaceLocale, ...InterfaceLocale[]];

/** Une langue de l'interface d'après une valeur reçue ou enregistrée ; inconnue ou absente : null. */
export const interfaceLocale = (value: unknown): InterfaceLocale | null =>
  (INTERFACE_LOCALE_CODES as readonly unknown[]).includes(value) ? (value as InterfaceLocale) : null;

/**
 * Langue d'après les préférences d'un navigateur (`Accept-Language`) : la première que l'interface parle. Sans
 * préférence, le français ; avec des préférences dont aucune n'est connue, l'anglais.
 */
export function preferredLocale(acceptLanguage: string | null | undefined): InterfaceLocale {
  const tags = (acceptLanguage ?? "").split(",").map((part) => part.split(";")[0]!.trim().toLowerCase()).filter(Boolean);
  if (tags.length === 0) return SOURCE_LOCALE;
  for (const tag of tags) {
    const known = interfaceLocale(tag.split("-")[0]);
    if (known) return known;
  }
  return "en";
}

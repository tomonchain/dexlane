import type { InterfaceLocale } from "@dexlane/shared";

/**
 * Formes d'un texte accordé en nombre, par catégorie de la langue (`Intl.PluralRules` : `one`, `few`, `many`…).
 * `other` est la forme générale, toujours présente.
 */
export type PluralForms = Partial<Record<Intl.LDMLPluralRule, string>> & { other: string };

/**
 * Dictionnaire d'une langue : pour chaque texte français, sa traduction. Un texte au pluriel (le second de `tn()`)
 * peut donner ses formes par catégorie quand la langue en a d'autres que le singulier et le pluriel.
 */
export type Dictionary = Readonly<Record<string, string | PluralForms>>;

export type TranslatedLocale = Exclude<InterfaceLocale, "fr">;

/** La traduction d'un texte, sa forme générale s'il en a plusieurs ; rien s'il n'est pas dans le dictionnaire. */
export function entryOf(dictionary: Dictionary, text: string): string | undefined {
  const found = dictionary[text];
  return typeof found === "object" ? found.other : found;
}

/**
 * Le texte accordé pour un nombre de cette catégorie (`Intl.PluralRules`) : la forme que le dictionnaire donne sous le
 * texte au pluriel quand la langue en liste, sinon la traduction du singulier (`one`) ou du pluriel.
 */
export function pluralOf(dictionary: Dictionary, category: Intl.LDMLPluralRule, one: string, many: string): string | undefined {
  const forms = dictionary[many];
  if (typeof forms === "object") return forms[category] ?? forms.other;
  return entryOf(dictionary, category === "one" ? one : many);
}

/**
 * Un dictionnaire par langue, chargé à la demande (#225) : le navigateur ne télécharge que celui de sa langue, et
 * aucun en français. Ajouter une langue : son dossier à côté de `en`, et sa ligne ici.
 */
export const DICTIONARIES: Record<TranslatedLocale, () => Promise<Dictionary>> = {
  en: () => import("./en").then((m) => m.EN),
  de: () => import("./de").then((m) => m.DE),
  es: () => import("./es").then((m) => m.ES),
  it: () => import("./it").then((m) => m.IT),
  pt: () => import("./pt").then((m) => m.PT),
  ja: () => import("./ja").then((m) => m.JA),
};

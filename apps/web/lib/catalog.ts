import { cardLanguageOf } from "@dexlane/shared";
import { ApiError } from "./api";
import { country, t, tn } from "./i18n";

export const CATALOG_LANGUAGES: [string, string][] = [
  ["fr", "Français"], ["en", "Anglais"], ["de", "Allemand"], ["it", "Italien"], ["es", "Espagnol"], ["pt", "Portugais"], ["ja", "Japonais"],
];

/** La langue des cartes proposée d'office (#223) : celle du pays du compte, le français en France, l'anglais aux États-Unis. */
export const defaultCardLanguage = (): string => cardLanguageOf(country());

/** « français », « anglais » : le nom d'une langue au fil d'une phrase. */
export function languageName(code: string): string {
  switch (code) {
    case "fr": return t("français");
    case "en": return t("anglais");
    case "de": return t("allemand");
    case "it": return t("italien");
    case "es": return t("espagnol");
    case "pt": return t("portugais");
    case "ja": return t("japonais");
    default: return code.toUpperCase();
  }
}

const ERRORS: Record<string, string> = {
  CATALOG_SOURCE_UNAVAILABLE: "La source du catalogue (TCGdex) ne répond pas. Réessaie dans un moment.",
  CATALOG_SET_NOT_FOUND: "Cette série n'existe pas dans cette langue.",
  NETWORK: "Connexion interrompue. L'import a pu continuer côté serveur : recharge la liste, puis relance si besoin.",
};
export const catalogMessage = (e: unknown) => (e instanceof ApiError ? (ERRORS[e.code] ? t(ERRORS[e.code]!) : e.message) : (e as Error).message);
export const importedLabel = (n: number) => tn(n, "{n} carte importée", "{n} cartes importées");

/** Minuscules sans accents, pour comparer une saisie à un nom. */
export const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

import { CARRIER_NAMES, cardLanguageOf, carriersFor, detectCarrier as detectCarrierIn, interfaceLocale, trackingUrl as carrierTrackingUrl } from "@dexlane/shared";
import { ApiError } from "./api";
import { country, getLocale, intlLocale, t, type Locale } from "./i18n";
import type { Carrier, OrderStage, ShippingMode } from "./types";

/**
 * La langue des documents remis à l'acheteur (bon de livraison, reçu, #227) : celle de son pays de livraison quand
 * l'interface la parle, l'anglais ailleurs, avec les usages de ce pays pour les dates et les montants. Sans pays connu
 * (vente directe), la langue et les usages du vendeur.
 */
export function buyerLocale(deliveryCountry: string | null): { locale: Locale; intl: string } {
  if (!deliveryCountry) return { locale: getLocale(), intl: intlLocale() };
  const locale = interfaceLocale(cardLanguageOf(deliveryCountry)) ?? "en";
  return { locale, intl: `${locale}-${deliveryCountry}` };
}

/**
 * Un exemple de mention du reçu par pays du compte (#227) : la forme des numéros qu'un vendeur y attend, jamais traduite.
 * Un pays absent n'a pas d'exemple. Ce n'est pas un conseil : chacun y écrit ce que son régime lui demande.
 */
const RECEIPT_MENTION_EXAMPLES: Record<string, string> = {
  FR: "SIRET 000 000 000 00000 · TVA non applicable, art. 293 B du CGI",
  BE: "BE 0000.000.000",
  DE: "USt-IdNr. DE000000000",
  AT: "UID ATU00000000",
  CH: "UID CHE-000.000.000",
  IT: "P. IVA 00000000000",
  ES: "NIF X0000000X",
  PT: "NIF 000000000",
  NL: "KVK 00000000 · btw NL000000000B00",
  GB: "Company No. 00000000 · VAT No. GB 000 0000 00",
  IE: "VAT No. IE0000000X",
  US: "EIN 00-0000000",
  CA: "GST/HST No. 000000000 RT0001",
  AU: "ABN 00 000 000 000",
  JP: "登録番号 T0000000000000",
  BR: "CNPJ 00.000.000/0000-00",
};

/** L'aide du champ « Mention du reçu » : ce qu'un compte français y écrit ne se montre qu'à lui (#227). */
export function receiptMentionHelp(): { hint: string; placeholder: string } {
  const account = country();
  return {
    hint: account === "FR" ? t("SIRET, régime de TVA… Imprimée en bas de chaque reçu.") : t("Numéro d'entreprise, numéro de TVA… Imprimée en bas de chaque reçu."),
    placeholder: RECEIPT_MENTION_EXAMPLES[account] ?? "",
  };
}

/** Nom d'un mode d'envoi : ceux de La Poste en France, des noms qui valent pour toute poste ailleurs (#222). */
export function shippingLabel(mode: ShippingMode): string {
  const france = country() === "FR";
  switch (mode) {
    case "LETTER_UNTRACKED": return france ? t("Lettre non suivie") : t("Courrier simple");
    case "LETTER_TRACKED": return france ? t("Lettre suivie") : t("Courrier suivi");
    case "PARCEL_TRACKED": return t("Colis suivi");
    case "HAND_DELIVERY": return t("Remise en main propre");
  }
}
export const SHIPPING_MODES: ShippingMode[] = ["LETTER_UNTRACKED", "LETTER_TRACKED", "PARCEL_TRACKED", "HAND_DELIVERY"];
export const needsTracking = (mode: ShippingMode) => mode === "LETTER_TRACKED" || mode === "PARCEL_TRACKED";

export const STAGE_LABEL: Record<OrderStage, string> = {
  TO_PREPARE: "À préparer", PACKED: "Emballée", SHIPPED: "Remise", CANCELLED: "Annulée",
};
export const STAGE_VARIANT: Record<OrderStage, "warning" | "brand" | "success" | "outline"> = {
  TO_PREPARE: "warning", PACKED: "brand", SHIPPED: "success", CANCELLED: "outline",
};

const ERRORS: Record<string, string> = {
  INSUFFICIENT_STOCK: "Le stock disponible ne suffit plus pour cette vente. Vérifie les quantités.",
  WRONG_ITEM: "Ce code correspond à une autre carte que celle vendue.",
  UNKNOWN_SKU: "Aucune position ne porte ce code.",
  SCANNED_POSITION_UNAVAILABLE: "Cette position n'a pas d'exemplaire libre pour cette vente.",
  NOT_FULLY_PICKED: "Toutes les cartes doivent être prélevées avant l'emballage.",
  NOT_FULLY_PACKED: "La vente doit être emballée avant la remise.",
  TRACKING_REQUIRED: "Un envoi suivi a besoin de son numéro de suivi.",
  ALREADY_SHIPPED: "Cette vente est déjà remise : elle ne peut plus être annulée.",
};
export const salesMessage = (e: unknown) => (e instanceof ApiError ? (ERRORS[e.code] ? t(ERRORS[e.code]!) : e.message) : (e as Error).message);

/** Nom d'un transporteur : sa marque, la même dans toutes les langues. */
export const carrierLabel = (carrier: Carrier): string => (carrier === "OTHER" ? t("Autre") : CARRIER_NAMES[carrier]);
/** Transporteurs à proposer, ceux du pays du compte en tête. */
export const carrierChoices = (): Carrier[] => carriersFor(country());

/** Même règle que le serveur (`packages/shared/src/carriers.ts`) : le numéro et le pays du compte désignent le transporteur. */
export const detectCarrier = (tracking: string): Carrier | null => detectCarrierIn(tracking, country());

/** Page de suivi publique du transporteur ; Mondial Relay y veut le code postal de livraison, lu dans l'adresse. */
export function trackingUrl(carrier: Carrier | null, tracking: string, addressLines: string[] = []): string | null {
  return carrierTrackingUrl(carrier, tracking, { postcode: addressLines.join(" ").match(/\b\d{5}\b/)?.[0] ?? null });
}

export const DELIVERY_LABEL: Record<string, string> = {
  HANDED_OVER: "Déposée", IN_TRANSIT: "En route", DELIVERED: "Livrée", RETURNED: "Retournée", LOST: "Perdue",
};
export const DELIVERY_VARIANT: Record<string, "outline" | "brand" | "success" | "destructive"> = {
  HANDED_OVER: "outline", IN_TRANSIT: "brand", DELIVERED: "success", RETURNED: "destructive", LOST: "destructive",
};

/** Message de demande d'avis : celui des réglages, ou le message par défaut ; {acheteur} et {boutique} remplacés. */
export function reviewMessage(template: string, buyer: string | null, shop: string): string {
  const base = template.trim() || t("Bonjour {acheteur},\n\nVotre commande est bien arrivée ? J'espère que les cartes vous plaisent ! Si tout vous convient, un petit avis m'aiderait beaucoup.\n\nMerci et à bientôt,\n{boutique}");
  return base.replaceAll("{acheteur}", buyer ?? "").replaceAll("{boutique}", shop).replace(/Bonjour ,/g, "Bonjour,").replace(/Hello ,/g, "Hello,");
}

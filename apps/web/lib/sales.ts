import { CARRIER_NAMES, carriersFor, detectCarrier as detectCarrierIn, trackingUrl as carrierTrackingUrl } from "@dexlane/shared";
import { ApiError } from "./api";
import { country, t } from "./i18n";
import type { Carrier, OrderStage, ShippingMode } from "./types";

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

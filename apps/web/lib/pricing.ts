import { formatDay } from "./format";
import { t } from "./i18n";
import type { PricingSettings } from "./types";

export type Category = "BULK" | "LOT" | "SINGLE" | "PREMIUM" | "REVIEW";

export const CATEGORY_LABEL: Record<Category, string> = {
  BULK: "Vrac", LOT: "Lot", SINGLE: "À l'unité", PREMIUM: "Premium", REVIEW: "À revoir",
};
export const CATEGORY_VARIANT: Record<Category, "neutral" | "outline" | "brand" | "success" | "warning"> = {
  BULK: "neutral", LOT: "outline", SINGLE: "brand", PREMIUM: "success", REVIEW: "warning",
};
export const DECIDABLE_CATEGORIES: Exclude<Category, "REVIEW">[] = ["BULK", "LOT", "SINGLE", "PREMIUM"];

export const REASON_LABEL: Record<string, string> = {
  NO_REFERENCE: "Aucune cotation pour cette variante",
  STALE_REFERENCE: "Cotation trop ancienne",
  AMBIGUOUS_REFERENCE: "Cotation partagée avec une autre variante",
  VARIANT_INCOMPLETE: "Variante à confirmer dans le catalogue",
  GREY_ZONE: "Entre lot et vente à l'unité : à toi de décider",
  BELOW_COST: "Le prix ne couvre pas le coût d'achat",
  HELD_AT_COST: "Marché sous le prix d'achat : prix tenu au coût, vente plus lente",
  PREMIUM_NOT_UNIQUE: "Valeur premium : à vendre en exemplaire unique",
  DRIFT: "Le marché a bougé depuis ton prix",
  SELL_IN_LOT: "Trop peu chère pour être vendue seule, frais compris : à mettre en lot",
};
/** Motif traduit dans la langue de l'interface (à appeler au rendu). */
export const reasonLabel = (code: string) => (REASON_LABEL[code] ? t(REASON_LABEL[code]!) : code);

export const QUOTE_LABEL: Record<string, string> = {
  SOLD_ESTIMATE: "Ventes réussies", SOLD_AVG_7D: "7 j", SOLD_AVG_30D: "30 j", SOLD_AVG_1D: "veille",
  LISTED_TREND: "Tendance", LISTED_LOW: "Prix le plus bas", MARKET: "Prix du marché",
};
/** Le nom de la source des cotes (#220). */
export const sourceName = (source: string | null | undefined) => (source === "tcgplayer" ? "TCGplayer" : "Cardmarket");
/** « Cardmarket » ou, pour une cote convertie dans la devise du compte, « Cardmarket, au taux du 3 déc. ». */
export const sourceNote = (basis: { source?: string | null; rateDay?: string | null }) =>
  basis.rateDay ? t("{source}, au taux du {date}", { source: sourceName(basis.source), date: formatDay(basis.rateDay) }) : sourceName(basis.source);
/** Fiabilité d'une estimation d'après les ventes. */
export const CONFIDENCE_LABEL: Record<"HIGH" | "MEDIUM" | "LOW", string> = {
  HIGH: "fiable", MEDIUM: "prix en mouvement", LOW: "peu de ventes",
};
export const CONFIDENCE_HINT: Record<"HIGH" | "MEDIUM" | "LOW", string> = {
  HIGH: "Des ventes cette semaine et ce mois, à des prix proches.",
  MEDIUM: "Les ventes de la semaine s'écartent de plus de 20 % de celles du mois.",
  LOW: "Une seule période de ventes renseignée : estimation à confirmer.",
};
/** Source de cote traduite dans la langue de l'interface (à appeler au rendu). */
export const quoteLabel = (type: string) => (QUOTE_LABEL[type] ? t(QUOTE_LABEL[type]!) : type);

/** Catégorie que donnent les seuils pour un prix, sans tenir compte des motifs de revue (même règle que le serveur). */
export function tierOf(priceCents: number, s: PricingSettings): Exclude<Category, "REVIEW"> {
  if (priceCents < s.bulkBelowCents) return "BULK";
  if (priceCents < s.lotBelowCents) return "LOT";
  if (priceCents < s.premiumFromCents) return "SINGLE";
  return "PREMIUM";
}

/** Frais d'eBay.fr par statut du vendeur (même valeurs que le serveur, packages/pricing/src/rules.ts, #162). */
export const FEE_PRESETS: Record<PricingSettings["sellerStatus"], Pick<PricingSettings, "feeBasisPoints" | "feePerSaleCents" | "feePerListingCents">> = {
  PROFESSIONAL: { feeBasisPoints: 1122, feePerSaleCents: 42, feePerListingCents: 0 },
  PRIVATE: { feeBasisPoints: 0, feePerSaleCents: 0, feePerListingCents: 0 },
};

/** Prix minimum rentable d'une vente à l'unité : coût, fournitures, frais et marge minimale (même règle que le serveur). */
export function minimumSingleCents(averageCostCents: number, saleCostCents: number, s: PricingSettings): number {
  const fixed = averageCostCents + saleCostCents + s.feePerSaleCents + s.feePerListingCents + s.minMarginCents;
  return Math.ceil((fixed * 10_000) / (10_000 - s.feeBasisPoints));
}

/** Arrondi des prix calculés (même règle que le serveur) : au pas configuré à partir du seuil. */
export function roundPrice(cents: number, s: PricingSettings): number {
  if (s.roundStepCents <= 1 || cents < s.roundFromCents) return cents;
  return Math.round(cents / s.roundStepCents) * s.roundStepCents;
}

const DAY_MS = 24 * 3600 * 1000;
/** « aujourd'hui », « hier », « il y a 12 j ». */
export function age(iso: string): string {
  const days = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / DAY_MS));
  return days === 0 ? t("aujourd'hui") : days === 1 ? t("hier") : t("il y a {days} j", { days });
}

export { moneyInput } from "./format";

export const STRATEGY_OPTIONS: { value: "FAST" | "BALANCED" | "MARGIN"; label: string; hint: string }[] = [
  { value: "FAST", label: "Vendre vite", hint: "Au bas des ventes réussies, aligné sur l'annonce la moins chère : la carte part tout de suite." },
  { value: "BALANCED", label: "Équilibré", hint: "Au prix auquel la carte s'est vendue : ventes du mois, ajustées par celles de la semaine." },
  { value: "MARGIN", label: "Marge maximale", hint: "Au haut des ventes réussies : plus de marge, vente plus lente." },
];

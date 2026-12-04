import { currencyDecimals, currencySymbol, defaultAmount, formatAmount, parseAmount, toMajor } from "@dexlane/shared";
import { currency, intlLocale, t, timeZone } from "./i18n";
import type { CandidateVariant, Movement, Position } from "./types";
import { conditionCode } from "./conditions";

/**
 * Montant dans la devise du compte (#219), dans le format de la langue de l'interface : « 12,50 € », « €12.50 »,
 * « $12.50 », « ¥1,250 ». `cents` est en unités mineures de cette devise (centimes, ou yens entiers).
 */
export const formatMoney = (cents: number, options?: Intl.NumberFormatOptions) => formatAmount(cents, currency(), intlLocale(), options);
/** Montant sans décimales, pour un axe ou un total arrondi : « 12 € », « $1,250 ». */
export const formatWholeMoney = (cents: number) => formatMoney(cents, { maximumFractionDigits: 0 });
/** Le montant est-il rond dans la devise du compte (pas de centimes) ? */
export const isWholeMoney = (cents: number) => cents % 10 ** currencyDecimals(currency()) === 0;
/** Le symbole de la devise du compte : « € », « $ », « £ ». */
export const moneySymbol = () => currencySymbol(currency(), intlLocale());
/** Libellé d'un champ de montant : « Prix unitaire (€) », « Unit price ($) ». */
export const inCurrency = (label: string) => `${label} (${moneySymbol()})`;
/** Montant sans décimales quand il est rond : « 10 € », « 10,40 € », « $10 ». */
export const formatRoundMoney = (cents: number) => formatMoney(cents, { trailingZeroDisplay: "stripIfInteger" } as Intl.NumberFormatOptions);
/**
 * Un seuil pensé en centimes d'euro, à l'échelle de la devise du compte (#220) : 100 se lit « 1 € », « 1 $ », « 100 ¥ »,
 * « 10 kr ». Pour les fourchettes de prix proposées, pas pour convertir un montant.
 */
export function scaledAmount(euroCents: number): number;
export function scaledAmount(euroCents: number | undefined): number | undefined;
export function scaledAmount(euroCents: number | undefined): number | undefined {
  return euroCents === undefined ? undefined : defaultAmount(euroCents, currency());
}
/** Libellé d'une fourchette de montants : « Moins de 1 € », « 1 € à 10 € », « 200 € et plus ». */
export function moneyRange(min: number | undefined, max: number | undefined): string {
  if (!min) return t("Moins de {max}", { max: formatRoundMoney(max ?? 0) });
  if (max === undefined) return t("{min} et plus", { min: formatRoundMoney(min) });
  return t("{min} à {max}", { min: formatRoundMoney(min), max: formatRoundMoney(max) });
}
/** Montant à mettre dans un champ de saisie : « 12,50 » en français, « 12.50 » en anglais, « 1250 » en yens. */
export const moneyInput = (cents: number): string => amountInput(cents, currency());
/** Le même, pour un montant dans une devise donnée (le prix cible d'une carte suivie, en euros). */
export function amountInput(cents: number, code: string): string {
  const text = toMajor(cents, code).toFixed(currencyDecimals(code));
  return intlLocale().startsWith("fr") ? text.replace(".", ",") : text;
}
/** Nombre entier ou décimal, dans le format de la langue de l'interface. */
export const formatNumber = (n: number, options?: Intl.NumberFormatOptions) => n.toLocaleString(intlLocale(), options);

/**
 * « 12,34 » | « 12.3 » | « 12 » → 1234 ; null si la saisie n'est pas un montant positif valide dans la devise du
 * compte (des centimes en yens, par exemple).
 */
export const parseMoney = (input: string): number | null => parseAmount(input, currency());

const FINISH: Record<string, string> = { normal: "Normale", holo: "Holo", reverse: "Reverse", unknown: "Finition inconnue" };

export function variantLabel(v: Pick<CandidateVariant, "finish" | "edition" | "stamp" | "subtype">): string {
  return [
    FINISH[v.finish] ? t(FINISH[v.finish]!) : v.finish,
    v.edition === "1st" ? t("1re édition") : v.edition,
    v.subtype,
    v.stamp && t("tampon {stamp}", { stamp: v.stamp }),
  ].filter(Boolean).join(" · ");
}

/** Visuel TCGdex : l'URL du catalogue est une base à compléter par qualité et format. */
export const cardImage = (imageUrl: string | null, quality: "low" | "high" = "low") =>
  imageUrl ? `${imageUrl}/${quality}.webp` : null;

const REASONS: [RegExp, string][] = [
  [/^no card detected$/, "aucune carte détectée sur la photo"],
  [/^name partial$/, "nom partiellement lisible"],
  [/^name unreadable$/, "nom illisible"],
  [/^number partial$/, "numéro partiellement lisible"],
  [/^number unreadable$/, "numéro illisible"],
  [/^language not determined$/, "langue non déterminée"],
];
export function reviewReason(reason: string): string {
  for (const [pattern, label] of REASONS) if (pattern.test(reason)) return t(label);
  return reason.replace(/^model note: /, t("remarque du modèle : "));
}

const MOVEMENTS: Record<string, string> = {
  RECEIVE: "Entrée", MOVE: "Déplacement", ALLOCATE: "Réservation", RELEASE: "Libération", PICK: "Prélèvement",
  SHIP_OUT: "Expédition", RETURN_IN: "Retour client", INSPECT_OK: "Contrôle OK", INSPECT_KO: "Contrôle KO",
  QUARANTINE: "Quarantaine", UNQUARANTINE: "Fin de quarantaine", BULK_EXTRACT: "Extraction du vrac",
  ADJUST: "Correction", LOST: "Perte", DISPOSED: "Mise au rebut",
};
export const movementLabel = (m: Pick<Movement, "movementType">) => (MOVEMENTS[m.movementType] ? t(MOVEMENTS[m.movementType]!) : m.movementType);

export const LIFECYCLE: Record<string, string> = { DRAFT: "Brouillon", ACTIVE: "Active", ARCHIVED: "Archivée" };

export function positionTitle(p: Pick<Position, "card" | "bulk">): string {
  return p.card?.name ?? p.bulk?.label ?? t("Position");
}

export function positionSubtitle(p: Pick<Position, "card" | "bulk" | "offer">): string {
  if (p.card) {
    return [`${p.card.setId} ${p.card.localNumber}`, p.card.language.toUpperCase(), variantLabel({ ...p.card, stamp: "", subtype: "" }), conditionCode(p.offer?.condition)]
      .filter(Boolean).join(" · ");
  }
  return t("Lot de vrac");
}

export const formatDateTime = (iso: string) =>
  new Intl.DateTimeFormat(intlLocale(), { dateStyle: "short", timeStyle: "short", timeZone: timeZone() }).format(new Date(iso));

/** « 2026-11-18 » → « mer. 18 nov » (« Wed 18 Nov » en anglais) */
export const dayLabel = (day: string) =>
  new Intl.DateTimeFormat(intlLocale(), { weekday: "short", day: "numeric", month: "short" }).format(new Date(`${day}T12:00:00`)).replace(/\.$/, "");

/** « 2026-12-03 » → « 3 déc. 2026 » (« 3 Dec 2026 »), pour un jour sans heure : le jour d'un taux de change. */
export const formatDay = (day: string) =>
  new Intl.DateTimeFormat(intlLocale(), { day: "numeric", month: "short", year: "numeric" }).format(new Date(`${day}T12:00:00`));

/**
 * Montant d'une cote ou d'une annonce dans sa propre devise, quelle que soit celle du compte (#220) : Cardmarket en
 * euros, TCGplayer en dollars, une annonce eBay dans la devise de son site.
 */
export const formatIn = (cents: number, currency: string, options?: Intl.NumberFormatOptions) => formatAmount(cents, currency, intlLocale(), options);

/** Formateur de dates à la demande, dans la langue de l'interface (à créer au rendu, jamais au chargement du module). */
export const dateFormat = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(intlLocale(), options);

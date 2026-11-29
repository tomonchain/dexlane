/**
 * Limites d'un compte (#140) : cartes publiées et photos lues par mois, fonctionnalités ouvertes, pack de dépassement.
 * Le cœur ne connaît pas de forfaits : il compte l'usage et applique les limites que l'édition lui donne (crochet
 * `entitlements` de apps/api/src/edition.ts). Sans édition, aucune limite : toutes les fonctionnalités, sans quota.
 *
 * Une « carte publiée » est une offre mise en ligne pour la première fois sur un canal : réviser un prix, mettre à
 * jour une quantité ou remettre en ligne une annonce ne compte pas, et un lot compte pour une seule carte.
 */

/** Ce qu'une édition peut réserver à certains comptes. */
export type Feature = "ebay" | "bulk" | "sync" | "suggestions" | "team" | "support";
export const FEATURES: Feature[] = ["ebay", "bulk", "sync", "suggestions", "team", "support"];
export const isFeature = (v: unknown): v is Feature => typeof v === "string" && (FEATURES as string[]).includes(v);

/** Un forfait de l'édition, tel qu'on le nomme à l'écran. */
export interface PlanRef {
  id: string;
  name: string;
}

export interface Entitlements {
  /** Le forfait du compte, pour l'afficher ; null : aucun (installation sans forfaits, compte d'installation). */
  plan: PlanRef | null;
  /** Cartes publiées par mois ; null : sans limite. */
  cardsPerMonth: number | null;
  /** Photos lues par Claude par mois ; null : sans limite. */
  scansPerMonth: number | null;
  features: Feature[];
  /** Une publication en masse commencée sous le quota va au bout, ses dépassements couverts par des packs (forfait payant). */
  coverOverage: boolean;
  /** Pack de dépassement que l'édition propose ; null : aucun. */
  pack: { cards: number; scans: number; priceCents: number } | null;
}

/** Sans édition, ou pour le compte d'installation : tout est ouvert, sans quota. */
export const UNLIMITED: Entitlements = { plan: null, cardsPerMonth: null, scansPerMonth: null, features: [...FEATURES], coverOverage: false, pack: null };

/** Garde-fou de débit, quelles que soient les limites (installation comprise) : scans par minute et par compte. */
export const SCANS_PER_MINUTE = 60;

/** Premier jour du mois, heure de Paris, au format AAAA-MM-JJ : la période du quota. */
export function quotaMonth(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit" }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${get("year")}-${get("month")}-01`;
}

/** Premier jour du mois suivant (AAAA-MM-JJ). */
export function nextQuotaMonth(month: string): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
}

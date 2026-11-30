/**
 * Catégories d'e-mails (#156). Chaque modèle appartient à une catégorie, qui dit si l'on peut s'en désabonner et si elle
 * est active par défaut. Principe : peu d'e-mails, tous utiles ; la progression (succès, niveaux, cartes du classeur,
 * réserve) reste dans l'application et ne part jamais par e-mail.
 *
 * `billing` et `marketing` n'existent que si l'édition les ouvre (facturation, newsletter de l'édition hébergée) : une
 * installation n'a ni forfait ni lettre d'information.
 */
export type CategoryId = "security" | "billing" | "legal" | "ebay" | "operations" | "product" | "digest" | "marketing" | "service";

export interface Category {
  id: CategoryId;
  /** Obligatoire : ni interrupteur, ni lien, ni en-tête de désinscription. */
  mandatory: boolean;
  /** État d'une catégorie désactivable tant que l'utilisateur n'a rien choisi. */
  defaultOn: boolean;
  /** Ne part qu'avec un consentement enregistré (date, texte, source). */
  consentRequired: boolean;
  /** Ouverte seulement par l'édition. */
  editionOnly: boolean;
  /** Ne figure pas dans les réglages (e-mails de service hors compte : invitation, demande au support). */
  hidden: boolean;
}

const category = (id: CategoryId, c: Partial<Omit<Category, "id">>): Category => ({
  id, mandatory: false, defaultOn: true, consentRequired: false, editionOnly: false, hidden: false, ...c,
});

export const CATEGORIES: Record<CategoryId, Category> = {
  security: category("security", { mandatory: true }),
  billing: category("billing", { mandatory: true, editionOnly: true }),
  legal: category("legal", { mandatory: true }),
  ebay: category("ebay", { mandatory: true }),
  operations: category("operations", {}),
  product: category("product", {}),
  digest: category("digest", { defaultOn: false }),
  marketing: category("marketing", { defaultOn: false, consentRequired: true, editionOnly: true }),
  service: category("service", { mandatory: true, hidden: true }),
};

/** Les catégories désactivables, dans l'ordre des réglages. */
export const OPTIONAL_CATEGORIES: CategoryId[] = ["operations", "product", "digest", "marketing"];
/** Les catégories obligatoires montrées dans les réglages, avec leur phrase d'explication. */
export const MANDATORY_CATEGORIES: CategoryId[] = ["security", "billing", "legal", "ebay"];

let editionCategories: CategoryId[] = [];

/** L'édition ouvre ses catégories (`billing`, `marketing`) ; une installation n'en ouvre aucune. */
export function openEditionCategories(ids: CategoryId[]): void {
  editionCategories = ids.filter((id) => CATEGORIES[id].editionOnly);
}

/** La catégorie existe-t-elle sur cette installation ? */
export const categoryAvailable = (id: CategoryId): boolean => !CATEGORIES[id].editionOnly || editionCategories.includes(id);

export const isOptional = (id: CategoryId): boolean => !CATEGORIES[id].mandatory;

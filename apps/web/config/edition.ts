/*
 * Ce que l'instance ajoute autour de l'application. Ce dépôt sert une seule boutique : pas de page d'accueil publique,
 * pas de pages légales. L'édition hébergée (dexlane.app) remplace ce fichier par le sien (#105) ; un réglage nouveau
 * s'ajoute ici, avec sa valeur pour une installation.
 */

export interface Edition {
  /** Sans session, `/` sert la page d'accueil publique ; sinon, il mène à la connexion. */
  landing: boolean;
  /** Pages légales liées depuis les écrans de compte ; `null` : aucune. */
  legal: { terms: string; privacy: string; contact: string } | null;
  /** Phrase au pied du mur de cartes des écrans de compte (hors connexion). */
  tagline: string;
  /** Sous le titre de l'inscription, et description de la page pour les moteurs. */
  signupLead: string;
  /** Image de partage des écrans de compte ; `null` : aucune. */
  ogImage: { url: string; width: number; height: number; alt: string } | null;
  /**
   * Inscriptions fermées : adresse de la liste d'attente, où mènent `/signup` et la connexion ; `null` : inscription sur
   * invitation de l'équipe seulement (#116).
   */
  waitlist: string | null;
  /** Administration du service, liée depuis Réglages pour les administrateurs ; `null` : aucune. */
  admin: string | null;
  /**
   * Page des forfaits de l'édition (#140), où mènent une fonctionnalité verrouillée et un quota atteint ; `null` : aucune
   * (une installation n'a pas de forfaits, rien n'y est verrouillé).
   */
  planUrl: string | null;
  /** Lignes que l'édition ajoute à Réglages, section « Compte » (son forfait, sa facturation…). */
  settingsLinks: { href: string; label: string; hint: string }[];
  /**
   * Lettre d'information (#156) : l'inscription propose une case, non cochée, pour la recevoir. L'API doit ouvrir la
   * catégorie `marketing` (apps/api/src/edition.ts). Une installation n'en a pas.
   */
  marketingEmails: boolean;
  /**
   * Version propre à l'édition (#293) : son nom (« dexlane.app ») et son journal des versions, `changelog`, chemin depuis
   * la racine du dépôt d'un fichier `CHANGELOG.<nom>.md` au format de `CHANGELOG.md` ; sa version est sa dernière section
   * publiée. Réglages › Nouveautés le montre avant celui du cœur. `coreInstallNotes: false` y masque la rubrique « À faire
   * en mettant à jour » du cœur, qui ne concerne que qui installe. Absent : aucun (une installation n'a que la version du
   * cœur).
   */
  release?: { name: string; changelog: string; coreInstallNotes: boolean };
  /**
   * Traduction anglaise des textes de ce fichier (phrase du mur de cartes, chapeau de l'inscription, libellés des
   * lignes de réglages), par texte français ; un texte absent reste en français (#217). Ceux d'une installation sont
   * dans le dictionnaire de l'application (`lib/i18n/en`). Une autre langue de l'interface se traduit de la même
   * façon, par un champ à son nom (#225).
   */
  en?: Record<string, string>;
  /**
   * Texte français des codes d'erreur que l'API de l'édition ajoute (`apps/api/src/edition.ts`), par code (#276) ;
   * `{nom}` y est remplacé par `details.nom`, et le texte se traduit comme les autres textes de ce fichier (`en`).
   * Absent : aucun (une installation n'émet que les codes du cœur, dans `lib/errors.ts`).
   */
  errors?: Record<string, string>;
  /**
   * Encart au pied du bon de livraison (#306) : une phrase courte, traduite comme les autres textes de ce fichier, et un
   * QR vers `url`, dont `label` est la forme écrite en clair ; en noir sur les papiers thermiques, avec le logo et l'orange
   * de Dexlane sur A4. Le vendeur le retire dans Réglages › Boutique et documents. `{colis}` dans `url` est remplacé par
   * le jeton aléatoire de la commande (#321), que la route publique `/api/public/parcels/{jeton}` lit : les cartes du
   * colis, sans rien de l'acheteur ni du vendeur.
   * Texte neutre : il présente l'outil, sans inviter à acheter hors du canal de la vente ni donner les coordonnées du
   * vendeur. Absent : aucun (le bon d'une installation reste tel quel).
   */
  slipFooter?: { text: string; url: string; label: string };
}

export const EDITION: Edition = {
  landing: false,
  legal: null,
  tagline: "Du classeur à l'annonce eBay, en quelques secondes.",
  signupLead: "Le compte de ta boutique, pour scanner, ranger et vendre tes cartes.",
  ogImage: null,
  waitlist: null,
  admin: null,
  planUrl: null,
  settingsLinks: [],
  marketingEmails: false,
};

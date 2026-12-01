import type { Hono } from "hono";
import type { Db } from "@dexlane/db";
import type { PerkHooks } from "@dexlane/insights";
import { UNLIMITED_SOURCE, type EntitlementsSource } from "@dexlane/listings";
import type { Env } from "./env";
import type { CategoryId, EmailTemplate } from "@dexlane/email";
import type { Emails, Mailer } from "./mailer";
import type { SignupMode } from "./signup";

/*
 * Ce que l'instance ajoute à l'API (#116). Ce dépôt sert une boutique et n'ajoute rien ; l'édition hébergée
 * (dexlane.app) remplace ce fichier par le sien, comme apps/web/config/edition.ts. Un besoin nouveau de l'édition
 * hébergée s'ajoute ici, avec sa valeur pour une installation.
 */

/** Ce que l'API prête aux routes de l'édition. */
export interface EditionContext {
  /** Base sans cloisonnement : pour ce qui porte sur tout le service (administration, liste d'attente). */
  root: Db;
  /** Base cloisonnée au compte de la requête en cours. */
  sql: Db;
  /** Le service d'envoi (Resend, SMTP, ou les journaux du serveur sans service configuré). */
  mailer: () => Mailer;
  /** La file des e-mails (#156) : mise en file, envoi immédiat d'un e-mail qui bloque un parcours. */
  emails: Emails;
  /** Adresse publique du site (liens des e-mails). */
  baseUrl: () => string;
  /** Inscriptions ouvertes, ou sur invitation. */
  signup: SignupMode;
  /**
   * Renvoie un lien de vérification à cette adresse, si elle appartient à un utilisateur pas encore vérifié ; sinon
   * rien (#149). Pour une administration qui débloque un membre.
   */
  sendVerificationEmail: (email: string) => Promise<void>;
  onError: (err: unknown) => void;
}

/** Ce que l'API prête à l'édition pour un compte : la requête en cours, ou la tâche quotidienne de ce compte. */
export interface EditionAccountContext {
  /** Base sans cloisonnement. */
  root: Db;
  /** Base cloisonnée au compte (current_account_id()). */
  sql: Db;
  accountId: string;
  /** Qui agit : l'adresse de l'utilisateur, ou le serveur. */
  actor: string;
  /** Adresse publique du site (retours de paiement, liens). */
  baseUrl: () => string;
  /** La file des e-mails (#156) : paiement reçu, paiement en échec, résiliation… */
  emails: Emails;
}

/** Ce que l'édition ajoute aux e-mails (#156). */
export interface EditionEmails {
  /** Catégories que l'édition ouvre : `billing` (facturation), `marketing` (lettre d'information, avec consentement). */
  categories: CategoryId[];
  /** Ses modèles (paiement, résiliation, renouvellement, parrainage, lettre d'information). */
  templates: EmailTemplate<any>[];
  /** Signature des e-mails produit (démarrage, récaps) ; null : « L'équipe Dexlane ». */
  productSignature: string | null;
  /** Ligne de l'éditeur sous chaque e-mail (raison sociale, adresse) ; null : `EMAIL_PUBLISHER`, sinon aucune. */
  publisher: string | null;
}

/** L'abonnement payant d'un compte, tel que l'édition le connaît, pour Réglages › Forfait. */
export interface BillingSummary {
  /** active, trialing, past_due (paiement en échec, le forfait reste ouvert un temps), canceled… */
  status: string;
  /** Prochaine échéance, ou fin de l'abonnement s'il est résilié. */
  renewsAt: string | null;
  cancelAtPeriodEnd: boolean;
  /** Un lien de gestion (factures, moyen de paiement, résiliation) existe. */
  manageable: boolean;
}

/** Envoyer le titulaire payer ailleurs (adresse absolue) avant que le changement ne prenne effet. */
export interface PaymentRedirect {
  redirect: string;
}

/** Une clé que l'administrateur peut saisir dans l'application (#137) ; `name` est sa variable d'environnement. */
export interface SecretDefinition {
  name: string;
  /** Service auquel elle sert (titre de section). */
  group: string;
  label: string;
  /** secret : jamais montrée ; text : réglage non secret, montré en entier ; choice : une valeur parmi `choices`. */
  kind: "secret" | "text" | "choice";
  choices?: string[];
  help?: string;
}

export interface ApiEdition {
  /** Routes en plus, enregistrées après celles du cœur. Une route `/api/admin/…` vérifie elle-même le rôle. */
  routes(app: Hono<Env>, ctx: EditionContext): void;
  /** Chemins de ces routes qui travaillent hors de tout compte (comme `/api/public/…`, déjà hors compte). */
  unscoped(path: string): boolean;
  /**
   * Inscriptions sur invitation : l'édition laisse-t-elle s'inscrire cette adresse (une invitation qu'elle a envoyée) ?
   * Une adresse invitée dans une équipe peut toujours s'inscrire.
   */
  allowSignup(root: Db, email: string): Promise<boolean>;
  /**
   * Les limites de chaque compte (#140) : cartes et scans par mois, fonctionnalités, pack de dépassement. Le cœur ne
   * connaît pas de forfaits ; sans édition, aucune limite. Le forfait, son changement et l'achat de packs sont à l'édition.
   */
  entitlements: EntitlementsSource;
  /** Avantages de progression propres à l'édition (bonus de cartes) ; aucun dans le cœur. */
  perkHooks: PerkHooks;
  /** L'abonnement du compte, s'il y en a un. */
  billing(ctx: EditionAccountContext): Promise<BillingSummary | null>;
  /** Le lien de gestion de l'abonnement ; `null` : il n'y en a pas. */
  billingPortal(ctx: EditionAccountContext): Promise<PaymentRedirect | null>;
  /** Ce que l'édition fait chaque jour pour un compte (tâche quotidienne, `POST /api/edition/daily`). */
  daily(ctx: EditionAccountContext): Promise<Record<string, unknown>>;
  /**
   * Un compte vient d'être créé (inscription, ou membre retiré d'une équipe qui repart sur un compte vide) : l'édition
   * peut le préparer (forfait de départ, période d'essai…). Base sans cloisonnement.
   */
  accountCreated(ctx: { root: Db; accountId: string; signupCode: string | null }): Promise<void>;
  /**
   * Juste avant l'effacement d'un compte, ses données encore lisibles (#127) : l'édition clôt ce qu'elle tient au dehors
   * (un abonnement, par exemple). Une erreur bloque l'effacement, qui sera retenté.
   */
  accountErasing(ctx: { root: Db; accountId: string }): Promise<void>;
  /** Clés propres à l'édition que l'administrateur peut saisir dans l'application, en plus de celles du cœur (#137). */
  secrets: SecretDefinition[];
  /** E-mails de l'édition : ses catégories, ses modèles, sa signature, sa ligne d'éditeur (#156). */
  emails: EditionEmails;
}

export const apiEdition: ApiEdition = {
  routes: () => undefined,
  unscoped: () => false,
  allowSignup: async () => false,
  entitlements: UNLIMITED_SOURCE,
  perkHooks: {},
  billing: async () => null,
  billingPortal: async () => null,
  daily: async () => ({}),
  accountCreated: async () => undefined,
  accountErasing: async () => undefined,
  secrets: [],
  // Une installation n'a ni facturation ni lettre d'information.
  emails: { categories: [], templates: [], productSignature: null, publisher: null },
};

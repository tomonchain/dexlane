import { EDITION } from "../config/edition";
import { t } from "./i18n";

/*
 * Messages d'erreur de l'API, traduits par code (#224). L'API répond `{ error: { code, message, details } }` : son
 * message, tantôt en français, tantôt en anglais, reste pour les journaux et pour les agents ; l'interface affiche le
 * texte de cette table, dans la langue de l'utilisateur. Un écran qui en sait plus sur ce qu'on faisait garde son
 * propre texte (`scanErrorMessage`, `salesMessage`, `catalogMessage`).
 *
 * Un code à plusieurs causes les distingue par `details.reason` ; sans motif connu, il garde un texte général.
 * Chaque code que l'API émet doit figurer ici : `pnpm --filter @dexlane/web test` le vérifie (`scripts/errors-check.ts`).
 * Ceux qu'une édition ajoute avec ses propres routes ont leur texte dans `config/edition.ts` (`errors`, #276).
 */

type Details = Record<string, unknown>;
const text = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : typeof value === "number" ? String(value) : null);

const PLAN_NAMES: Record<string, string> = { decouverte: "Découverte", solo: "Solo", pro: "Pro", boutique: "Boutique" };

const TEXTS: Record<string, (d: Details) => string> = {
  API_ERROR: () => t("Le serveur a répondu de façon inattendue. Réessaie dans un instant."),
  API_UNREACHABLE: () => t("Le serveur dexlane ne répond pas. Vérifie qu'il est démarré."),
  CROSS_ORIGIN: () => t("Demande refusée : elle ne vient pas de cette application."),
  INVALID_SETUP_TOKEN: () => t("Jeton d'installation refusé."),
  TOO_LARGE: () => t("Envoi trop volumineux."),
  ACQUISITION_LOT_NOT_FOUND: () => t("Ce lot d'acquisition n'existe plus."),
  ADJUST_BELOW_COMMITTED: () => t("Le compte est plus bas que les exemplaires réservés, en contrôle ou en quarantaine."),
  AGENT_TOKEN_NOT_FOUND: () => t("Ce jeton n'existe plus."),
  ALLOCATION_NOT_FOUND: () => t("Cette ligne ne fait pas partie de la vente."),
  ALREADY_SHIPPED: () => t("Cette vente est déjà remise : elle ne peut plus être annulée."),
  AUTOPILOT_NEEDS_CONDITION: () => t("Le pilote automatique a besoin d'un état par défaut pour le lot."),
  AUTOPILOT_OFF: () => t("Le pilote automatique est coupé pour ce lot."),
  AVATAR_NOT_FOUND: () => t("Pas de photo de profil."),
  AVATAR_TOO_LARGE: () => t("La photo de profil doit faire moins de 512 Ko."),
  BAD_SIGNATURE: () => t("Signature invalide."),
  BATCH_ALREADY_RECEIVED: () => t("Ce lot est déjà entré en stock."),
  BATCH_NOT_READY: () => t("Des cartes du lot attendent encore une décision."),
  BETA_ONLY: () => t("Cette fonctionnalité est en test : elle s'ouvre avec l'accès anticipé (niveau 3)."),
  CANNOT_REMOVE_OWNER: () => t("Le propriétaire ne peut pas se retirer de son compte."),
  CARD_NOT_FOUND: () => t("Cette carte n'existe pas dans le catalogue."),
  CARDTRADER_NOT_CONNECTED: () => t("Aucun compte CardTrader n'est connecté : colle son jeton dans Réglages › Canaux de vente."),
  CARDTRADER_ORDER_UNREADABLE: () => t("Une commande CardTrader n'a pas pu être lue : elle n'est pas importée. Écris au support pour qu'on la regarde."),
  CARDTRADER_PRICE_MISMATCH: () => t("CardTrader n'a pas retenu le prix ou la quantité demandés : l'annonce a été retirée. Vérifie que ton compte CardTrader vend dans la devise de ton compte."),
  CARDTRADER_TOKEN_REFUSED: () => t("CardTrader refuse ce jeton : copie-le de nouveau depuis ton compte CardTrader."),
  CARDTRADER_UNAVAILABLE: () => t("CardTrader ne répond pas pour l'instant. Réessaie dans quelques minutes."),
  CATALOG_CARD_NOT_FOUND: () => t("Cette carte n'existe pas dans cette langue."),
  CATALOG_POKEMON_NOT_FOUND: () => t("Aucune carte de ce Pokémon dans cette langue."),
  CATALOG_SET_NOT_FOUND: () => t("Cette série n'existe pas dans cette langue."),
  CATALOG_SOURCE_UNAVAILABLE: () => t("La source du catalogue (TCGdex) ne répond pas. Réessaie dans un moment."),
  CHANNEL_DISABLED: () => t("Ce canal de vente est désactivé."),
  CHANNEL_NOT_CONFIGURED: () => t("Ce canal de vente n'est pas configuré sur cette installation."),
  CHANNEL_NOT_READY: () => t("Ce canal de vente n'est pas encore prêt."),
  CONFIRMATION_REQUIRED: () => t("Cette action doit être confirmée."),
  CURRENCY_LOCKED: () => t("La devise d'un compte ne change plus une fois qu'il a des prix, des coûts ou des ventes."),
  DATABASE_UNAVAILABLE: () => t("La base de données ne répond pas pour l'instant. Réessaie dans quelques secondes."),
  DATE_IN_PAST: () => t("Une mise en ligne ne se planifie pas dans le passé."),
  DUPLICATE_LINE: () => t("Chaque carte n'apparaît qu'une fois dans une vente."),
  EBAY_BAD_CREDENTIALS: () => t("eBay refuse les identifiants de l'application : vérifie EBAY_CLIENT_ID, EBAY_CLIENT_SECRET et EBAY_ENV."),
  EBAY_CONSENT_EXPIRED: () => t("Cette autorisation eBay a expiré ou a déjà servi : recommence la connexion."),
  EBAY_GRADE_UNKNOWN: () => t("eBay ne reconnaît pas cette note de gradation."),
  EBAY_NOT_CONFIGURED: () => t("Les clés de l'application eBay ne sont pas configurées (EBAY_CLIENT_ID, EBAY_CLIENT_SECRET)."),
  EBAY_NOT_SET_UP: () => t("Choisis les règles de vente et le lieu d'expédition eBay dans Réglages › Canaux de vente."),
  EBAY_OFFER_MISSING: () => t("Cette offre n'existe plus sur eBay : publie-la à nouveau."),
  EBAY_UNAVAILABLE: () => t("eBay ne répond pas : réessaie plus tard."),
  EMAIL_TAKEN: () => t("Cette adresse est déjà utilisée par un autre compte."),
  EMPTY_ORDER: () => t("Une vente a besoin d'au moins une ligne."),
  FLOOR_ABOVE_TARGET: () => t("Le prix plancher ne peut pas dépasser le prix cible."),
  FORBIDDEN: () => t("Tu n'as pas le droit de faire ça."),
  GRADING_NEEDS_UNIQUE: () => t("Seul un exemplaire unique peut être gradé : sépare-le d'abord du lot de cartes identiques."),
  HTTP_ERROR: () => t("La demande a échoué. Réessaie."),
  IDEMPOTENCY_KEY_REQUIRED: () => t("Demande incomplète : recharge la page, puis réessaie."),
  IDEMPOTENCY_KEY_REUSED: () => t("Cette demande a déjà été envoyée avec un autre contenu : recharge la page, puis réessaie."),
  IMAGE_REQUIRED: () => t("Aucune image reçue."),
  IMAGE_TOO_LARGE: () => t("Image trop lourde : 5 Mo au plus."),
  INSTALLATION_ACCOUNT: () => t("Le compte d'installation ne peut pas être supprimé."),
  INSUFFICIENT_STOCK: () => t("Pas assez d'exemplaires disponibles."),
  INTERNAL_ERROR: () => t("Erreur du serveur. Réessaie dans un instant."),
  INVALID_ACCOUNT: () => t("Compte inconnu."),
  INVALID_ALERT_SETTINGS: () => t("Réglages d'alerte invalides : une fenêtre de 1 à 90 jours, un seuil de 1 à 500 %, une variation minimale positive."),
  INVALID_BULK_DESCRIPTOR: () => t("Indique le type de cartes du vrac."),
  INVALID_COST: () => t("Coût invalide."),
  INVALID_COSTS: () => t("Coûts invalides."),
  INVALID_CURSOR: () => t("Page introuvable : recharge la liste."),
  INVALID_DISCOUNT: () => t("L'écart doit être compris entre 1 et 90 %."),
  INVALID_JSON: () => t("Demande illisible."),
  INVALID_LINK: () => t("Ce lien de désinscription n'est pas valable."),
  INVALID_LOCATION_CODE: () => t("Code d'emplacement invalide : des lettres, des chiffres et des tirets, en segments séparés par « / »."),
  INVALID_PERCENT: () => t("La baisse est un pourcentage entier entre 1 et 90."),
  INVALID_PERIOD: () => t("Une période est un mois (AAAA-MM) ou une année (AAAA)."),
  INVALID_PRICE: () => t("Prix invalide."),
  INVALID_PRICE_SOURCE: () => t("Source de prix inconnue."),
  INVALID_QUANTITY: () => t("Quantité invalide."),
  INVALID_SCHEDULE: () => t("Planification invalide : entre 1 et 500 mises en ligne par jour, à partir d'aujourd'hui."),
  INVALID_SET_CODE: () => t("Un code de série fait 1 à 20 lettres, chiffres, espaces, points ou tirets."),
  INVALID_SUPPLY: () => t("Fourniture invalide : vérifie les champs."),
  INVALID_TARGET: () => t("Le vrac s'extrait vers une carte à l'unité ou vers des cartes identiques."),
  INVALID_TIMEZONE: () => t("Fuseau horaire inconnu."),
  INVALID_VALUE: () => t("Valeur non acceptée pour ce réglage."),
  INVITATION_NOT_FOUND: () => t("Cette invitation n'est plus valable : demande un nouveau lien."),
  ITEM_ALREADY_RECEIVED: () => t("Cette carte est déjà en stock : corrige-la depuis le stock."),
  LINK_EXPIRED: () => t("Ce lien a expiré ou a déjà servi."),
  LISTING_NOT_FOUND: () => t("Cette annonce n'existe pas ou est terminée."),
  LISTING_NOT_READY: () => t("Cette offre n'est pas prête à être mise en ligne."),
  LOCATION_HAS_CHILDREN: () => t("Cet emplacement contient encore des sous-emplacements."),
  LOCATION_IN_USE: () => t("Cet emplacement a déjà contenu du stock : il ne se supprime pas."),
  LOCATION_NOT_FOUND: () => t("Cet emplacement n'existe pas."),
  LOT_NOT_FOUND: () => t("Ce lot n'existe pas."),
  LOT_TITLE_REQUIRED: () => t("Un lot a besoin d'un titre."),
  LOT_TITLE_TOO_LONG: () => t("Le titre du lot est trop long."),
  LOT_TOO_SMALL: () => t("Un lot regroupe au moins deux cartes."),
  MEMBER_NOT_FOUND: () => t("Ce membre ne fait pas partie de l'équipe."),
  NOTHING_TO_BUNDLE: () => t("Aucune de ces cartes ne dort."),
  NOTHING_TO_PACK: () => t("Cette vente n'a rien à emballer."),
  NOTHING_TO_SHIP: () => t("Cette vente n'a rien à expédier."),
  NOTICE_TOO_SHORT: () => t("La date d'effet est trop proche : le préavis n'est pas respecté."),
  NOT_BULK: () => t("Cette position n'est pas un lot de vrac."),
  NOT_CONFIGURED: () => t("Ce service n'est pas configuré sur cette installation."),
  NOT_DELIVERED: () => t("La commande doit être livrée avant de demander un avis."),
  NOT_DRAFT: () => t("Cette position n'est plus un brouillon."),
  NOT_FOUND: () => t("Introuvable."),
  NOT_FULLY_PACKED: () => t("La vente doit être emballée avant la remise."),
  NOT_FULLY_PICKED: () => t("Toutes les cartes doivent être prélevées avant l'emballage."),
  NOT_SHIPPED: () => t("La vente n'a pas encore été remise au transporteur."),
  NOT_SIMULATED: () => t("Une commande ne se simule que sur une annonce simulée."),
  NO_BILLING: () => t("Pas d'abonnement à gérer."),
  NO_PACK: () => t("Aucun pack n'est proposé pour ce compte."),
  OFFER_NOT_FOUND: () => t("Cette carte n'est plus en stock."),
  OFFER_NOT_SELLABLE: () => t("Cette offre n'a pas de stock vendable."),
  ORDER_LINE_NOT_FOUND: () => t("Cette ligne de vente n'existe pas."),
  ORDER_NOT_FOUND: () => t("Cette vente n'existe pas."),
  OWNER_ONLY: () => t("Seul le propriétaire du compte peut faire ça."),
  PARCEL_NOT_FOUND: () => t("Ce lien de colis n'existe pas."),
  PHOTO_NOT_FOUND: () => t("Cette photo n'existe plus."),
  PHOTO_STORAGE_FAILED: () => t("La photo n'a pas pu être enregistrée ou relue. Réessaie."),
  PHOTO_STORAGE_UNAVAILABLE: () => t("Le stockage des photos n'est pas configuré sur cette installation."),
  PUBLICATION_DONE: () => t("Cette mise en ligne a déjà eu lieu."),
  PUBLICATION_NOT_FOUND: () => t("Cette mise en ligne n'existe plus."),
  QUOTA_EXCEEDED: () => t("Quota du mois atteint : ajoute un pack de cartes ou change de forfait (Réglages › Forfait). Tes annonces en ligne ne bougent pas."),
  QUOTA_POSTPONED: () => t("Quota du mois atteint : la carte sera publiée le mois prochain."),
  RATES_UNAVAILABLE: () => t("Les taux de change ne sont pas disponibles pour l'instant."),
  RATES_UNREADABLE: () => t("Les taux de change ne sont pas disponibles pour l'instant."),
  READ_ONLY_SESSION: () => t("Une session du support est en lecture seule."),
  REASON_REQUIRED: () => t("Un ajustement d'inventaire a besoin d'un motif."),
  RECAP_NOT_FOUND: () => t("Pas de récap pour cette période."),
  REFUSED: () => t("Le modèle n'a pas pu lire cette photo. Recherche la carte à la main ou reprends la photo."),
  REVIEW_ALREADY_REQUESTED: () => t("La demande d'avis a déjà été faite."),
  REVIEW_MESSAGE_EMPTY: () => t("Le message de demande d'avis est vide."),
  REVIEW_NOT_SENDABLE: () => t("Ce canal ne permet pas d'écrire à l'acheteur : copie le message."),
  SAME_EMAIL: () => t("C'est déjà l'adresse du compte."),
  SCANNED_POSITION_UNAVAILABLE: () => t("Cette position n'a pas d'exemplaire libre pour cette vente."),
  SCAN_BATCH_NOT_FOUND: () => t("Ce lot de scan n'existe pas."),
  SCAN_ITEM_NOT_FOUND: () => t("Cette carte du lot n'existe pas."),
  SCAN_QUOTA_EXCEEDED: () => t("Scans du mois épuisés : ajoute un pack ou change de forfait (Réglages › Forfait). La carte peut se rechercher à la main."),
  SCAN_RATE_LIMITED: () => t("Trop de scans en une minute. Patiente un instant, puis reprends."),
  SCAN_UNAVAILABLE: () => t("La lecture automatique est indisponible. Recherche la carte à la main."),
  SECRETS_KEY_MISSING: () => t("Définis DEXLANE_SECRETS_KEY (ou DEXLANE_API_TOKEN) pour enregistrer des clés."),
  SECRET_NOT_FOUND: () => t("Clé inconnue."),
  SERVER_MISCONFIGURED: () => t("Le serveur est mal configuré."),
  SERVER_ONLY: () => t("Réservé au serveur."),
  SESSION_EXPIRED: () => t("Session expirée."),
  SET_NOT_FOUND: () => t("Cette série n'est pas dans le catalogue."),
  SHIPMENT_NOT_FOUND: () => t("Cette vente n'a pas d'envoi."),
  SIGNUP_CLOSED: () => t("Les inscriptions se font sur invitation."),
  STOCK_ITEM_NOT_FOUND: () => t("Cette position de stock n'existe pas."),
  SUPPLY_NOT_FOUND: () => t("Cette fourniture n'existe plus."),
  SUPPORT_REFERENCE_REQUIRED: () => t("Ouvrir une session sur un compte demande la référence de la demande du client."),
  TEAM_HAS_MEMBERS: () => t("Ton compte actuel a une équipe : retire ses membres avant d'en rejoindre un autre."),
  TOO_MANY_TOKENS: () => t("20 jetons au plus : révoque d'abord un jeton inutilisé."),
  TRACKING_REQUIRED: () => t("Un envoi suivi a besoin de son numéro de suivi."),
  TRUNCATED: () => t("La lecture a été interrompue. Reprends la photo ou recherche la carte à la main."),
  UNAUTHORIZED: () => t("Session expirée."),
  UNKNOWN_OFFER_SKU: () => t("Cette commande cite une offre inconnue."),
  UNKNOWN_SKU: () => t("Aucune position ne porte ce code."),
  UNPARSEABLE: () => t("La lecture n'a pas abouti. Reprends la photo ou recherche la carte à la main."),
  UNSUPPORTED_MEDIA_TYPE: () => t("Format d'image non pris en charge : JPEG, PNG ou WebP."),
  VALIDATION_ERROR: () => t("Saisie invalide : vérifie les champs."),
  VARIANT_NOT_FOUND: () => t("Cette variante n'existe plus dans le catalogue. Relance la recherche."),
  WATCHED_CARD_NOT_FOUND: () => t("Cette carte n'est pas suivie."),
  WEAK_PASSWORD: () => t("Le mot de passe est trop court ou trop long."),
  WRONG_ITEM: () => t("Ce code correspond à une autre carte que celle vendue."),
  WRONG_PASSWORD: () => t("Mot de passe incorrect."),
  ALREADY_MEMBER: (d) => (d.reason === "SELF" ? t("Tu fais déjà partie de ce compte.") : t("Cette personne fait déjà partie de l'équipe.")),
  CURRENCY_MISMATCH: (d) => t("Ce site eBay vend en {expected}, les prix du compte sont en {currency}.", { expected: text(d.expected) ?? "?", currency: text(d.currency) ?? "?" }),
  EBAY_MISSING_ASPECTS: (d) => t("eBay exige des caractéristiques que Dexlane ne sait pas remplir : {aspects}.", { aspects: Array.isArray(d.aspects) ? d.aspects.join(", ") : "?" }),
  CARDTRADER_NO_BLUEPRINT: (d) => {
    switch (d.reason) {
      case "NO_EXPANSION": return t("CardTrader ne connaît pas la série de cette carte.");
      case "LANGUAGE": return t("CardTrader ne propose pas cette carte dans cette langue.");
      case "CONDITION": return t("CardTrader n'accepte pas cet état pour cette carte.");
      default: return t("CardTrader ne connaît pas cette carte dans sa série.");
    }
  },
  CARDTRADER_NOT_SUPPORTED: (d) => (d.reason === "LOT"
    ? t("CardTrader vend les cartes une à une : un lot ne s'y publie pas.")
    : t("Les cartes gradées ne se publient pas encore sur CardTrader.")),
  CARDTRADER_REJECTED: (d) => t("CardTrader a refusé la demande : {detail}", { detail: text(d.detail) ?? "?" }),
  EBAY_NOT_CONNECTED: (d) => (d.connectionLost
    ? t("L'autorisation du compte eBay a expiré ou a été retirée : reconnecte le compte.")
    : t("Aucun compte eBay n'est connecté : connecte-le dans Réglages › Canaux de vente.")),
  FEATURE_NOT_IN_PLAN: (d) => t("Disponible à partir du forfait {plan} (Réglages › Forfait).", { plan: PLAN_NAMES[text(d.requiredPlan) ?? ""] ?? text(d.requiredPlan) ?? "" }),
  INVITATION_OTHER_EMAIL: (d) => (text(d.email)
    ? t("Cette invitation est pour {email} : connecte-toi avec cette adresse.", { email: text(d.email)! })
    : t("Cette invitation est pour une autre adresse : connecte-toi avec elle.")),
  INVALID_STATE: (d) => {
    switch (d.reason) {
      case "NESTED_LOT": return t("Un lot ne peut pas contenir un autre lot.");
      case "LOT_CLOSED": return t("Ce lot est déjà vendu ou défait.");
      case "LOT_IN_ORDER": return t("Ce lot est dans une commande en cours : annule-la d'abord.");
      default: return t("Cette action n'est plus possible dans l'état actuel.");
    }
  },
  INVALID_EBAY_SETTINGS: (d) => {
    switch (d.reason) {
      case "SITE": return t("Site eBay inconnu.");
      case "CATEGORY": return t("Numéro de catégorie invalide.");
      case "SHIPPING_SERVICE": return t("Choisis un service d'envoi.");
      case "SHIPPING_COST": return t("Frais de port invalides.");
      case "HANDLING_DAYS": return t("Le délai de préparation doit être compris entre 1 et 10 jours.");
      case "LOCATION": return t("Indique le code postal et la ville d'expédition.");
      case "RETURN_DAYS": return t("Ce site eBay n'accepte pas ce délai de retour. Délais acceptés, en jours : {days}.", { days: Array.isArray(d.returnDays) ? d.returnDays.join(", ") : "?" });
      default: return t("Réglages eBay invalides.");
    }
  },
  INVALID_LISTING_SETTINGS: (d) => {
    switch (d.reason) {
      case "TITLE_EMPTY": return t("Le modèle de titre est vide.");
      case "DESCRIPTION_EMPTY": return t("Le modèle de description est vide.");
      case "TEMPLATE_TOO_LONG": return t("Le modèle est trop long.");
      case "PHOTO_SIZE": return t("La taille des photos doit être comprise entre 800 et 2400 pixels.");
      case "MARGIN": return t("La marge doit être comprise entre 0 et 30 %.");
      case "TRIM": return t("Le rognage doit être compris entre 0 et 8 %.");
      case "CAPTION_TOO_LONG": return t("Le texte des photos est limité à 60 caractères.");
      case "BACKGROUND_COLOR": return t("Couleur de fond invalide.");
      case "BACKGROUND_MISSING": return t("L'image de fond n'existe plus : choisis-en une autre.");
      case "LOGO_MISSING": return t("Le logo n'existe plus : choisis-en un autre.");
      case "PROMO_MISSING": return t("L'image de fin d'annonce n'existe plus : choisis-en une autre.");
      default: return t("Réglages d'annonce invalides.");
    }
  },
  INVALID_PRICING_SETTINGS: (d) => {
    switch (d.reason) {
      case "NOT_INTEGERS": return t("Toutes les valeurs doivent être des nombres entiers positifs.");
      case "STRATEGY": return t("Stratégie de prix inconnue.");
      case "SELLER_STATUS": return t("Statut de vendeur inconnu.");
      case "FEES": return t("Frais trop élevés : 50 % au plus.");
      case "THRESHOLDS": return t("Les seuils doivent se suivre : vrac ≤ lot ≤ unité ≤ premium.");
      case "LIMITS": return t("Cote d'au moins 1 jour, plancher de 100 % au plus, écart d'au moins 1 %.");
      case "CONDITION_PERCENT": return t("Les parts par état doivent être comprises entre 1 et 200 %.");
      case "ROUND_STEP": return t("Le pas d'arrondi doit être d'au moins 1.");
      default: return t("Règles de prix invalides.");
    }
  },
  EBAY_REJECTED: (d) => {
    // `detail` : l'explication d'eBay, dans la langue de son site, citée telle quelle ; `codes` : ses numéros d'erreur.
    const detail = text(d.detail);
    switch (d.reason) {
      case "NO_REFRESH_TOKEN": return t("eBay n'a pas fourni de quoi garder le compte connecté : recommence la connexion.");
      case "ORDER_INCOMPLETE": return t("eBay : la commande ne donne pas l'acheteur ou l'annonce vendue.");
      case "QUANTITY": return t("eBay a refusé la quantité.");
      case "AUTHORIZATION": return detail ? t("eBay refuse l'autorisation : {detail}", { detail }) : t("eBay refuse l'autorisation.");
      default: {
        if (!detail) return t("eBay a refusé la demande.");
        const codes = Array.isArray(d.codes) ? d.codes.join(", ") : "";
        return codes ? t("eBay a refusé la demande : {detail} (erreur {codes})", { detail, codes }) : t("eBay a refusé la demande : {detail}", { detail });
      }
    }
  },
  REVIEW_MESSAGE_TOO_LONG: (d) => (text(d.max) ? t("Le message dépasse {max} caractères.", { max: text(d.max)! }) : t("Le message est trop long.")),
};

/**
 * Codes que l'API de l'édition ajoute (#276) : leur texte est dans `EDITION.errors`, `{nom}` y prend `details.nom`.
 */
const EDITION_TEXTS: Record<string, string> = EDITION.errors ?? {};
function editionText(template: string, d: Details): string {
  const vars: Record<string, string> = {};
  for (const [key, value] of Object.entries(d)) {
    const said = text(value);
    if (said !== null) vars[key] = said;
  }
  return t(template, vars);
}

/** Les codes que l'interface sait dire : ceux du cœur, puis ceux de l'édition. */
export const KNOWN_ERROR_CODES: ReadonlySet<string> = new Set([...Object.keys(TEXTS), ...Object.keys(EDITION_TEXTS)]);

/** Le texte d'une erreur de l'API dans la langue de l'utilisateur ; null pour un code que la table ne connaît pas. */
export function errorText(code: string | undefined, details?: unknown): string | null {
  if (!code) return null;
  const d = details && typeof details === "object" ? (details as Details) : {};
  const entry = TEXTS[code];
  if (entry) return entry(d);
  const template = EDITION_TEXTS[code];
  return template === undefined ? null : editionText(template, d);
}

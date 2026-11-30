/**
 * Textes des e-mails, en français (#156). Les `{variables}` sont remplacées à l'envoi. Une autre langue s'ajoute par un
 * fichier de même forme (`en.ts`), choisi d'après la langue de l'utilisateur.
 *
 * Les textes sont ceux du catalogue validé ; ceux marqués « à valider » attendent l'avis d'un juriste.
 */
export const fr = {
  common: {
    brand: "Dexlane",
    signatureTeam: "L'équipe Dexlane",
    buttonFallback: "Le bouton ne marche pas ? Copie ce lien dans ton navigateur :",
    footerMandatory: "E-mail de service lié à ton compte Dexlane. Tu le reçois même si tu t'es désabonné des autres e-mails.",
    footerService: "E-mail de service envoyé par Dexlane.",
    unsubscribe: "Se désabonner de ce type d'e-mails",
    manage: "Gérer mes notifications",
    and: "et",
    more: "et {n} autres",
  },

  categories: {
    security: { label: "Compte et sécurité", explanation: "Confirmation d'adresse, mot de passe, connexions inhabituelles : pour protéger ton compte." },
    billing: { label: "Facturation", explanation: "Paiements, forfait, résiliation et renouvellement : la loi et ton forfait en dépendent." },
    legal: { label: "Conditions et données", explanation: "Évolution des conditions ou des prix, suppression et export de tes données." },
    ebay: { label: "Connexion eBay", explanation: "Quand Dexlane perd l'accès à ton compte eBay, tes annonces ne sont plus synchronisées." },
    operations: { label: "Fonctionnement", explanation: "Quota du mois, publications en échec, import terminé." },
    product: { label: "Démarrage et récaps", explanation: "Les deux relances de démarrage, le récap du mois et de l'année." },
    digest: { label: "Commandes à préparer", explanation: "Chaque matin à 8 h, la liste des commandes à préparer, s'il y en a." },
    marketing: { label: "Nouveautés de Dexlane", explanation: "Un e-mail par mois au maximum, seulement si tu l'as demandé." },
    service: { label: "Service", explanation: "" },
  },

  /** La case de l'inscription et des réglages ; son texte exact est gardé avec le consentement. */
  marketingConsent: "Je veux recevoir les nouveautés de Dexlane (un e-mail par mois au maximum).",

  // ───────────────────────── Sécurité ─────────────────────────

  verify_email: {
    subject: "Confirme ton adresse e-mail",
    text: "Bienvenue sur Dexlane ! Confirme ton adresse pour activer ton compte. Ce lien est valable 24 heures. Si tu n'as pas créé de compte, ignore ce message.",
    button: "Confirmer mon adresse",
  },
  password_reset: {
    subject: "Réinitialise ton mot de passe",
    text: "Tu as demandé à réinitialiser ton mot de passe. Ce lien est valable 30 minutes et ne fonctionne qu'une fois. Ce n'est pas toi ? Ignore ce message : ton mot de passe ne change pas.",
    button: "Choisir un nouveau mot de passe",
  },
  password_changed: {
    subject: "Ton mot de passe a été modifié",
    text: "Le mot de passe de ton compte Dexlane a été modifié le {date} à {heure}. Si ce n'est pas toi, réinitialise-le tout de suite et écris-nous en répondant à cet e-mail.",
    button: "Réinitialiser mon mot de passe",
  },
  email_change_old: {
    subject: "L'adresse e-mail de ton compte a été modifiée",
    text: "L'adresse de ton compte Dexlane va passer à {nouvelle_adresse_masquee}. Si ce n'est pas toi, bloque ce changement avec le bouton ci-dessous. Il est valable 7 jours.",
    button: "Ce n'est pas moi",
  },
  email_change_new: {
    subject: "Confirme ta nouvelle adresse e-mail",
    text: "Confirme cette adresse pour l'utiliser avec ton compte Dexlane. Ce lien est valable 24 heures.",
    button: "Confirmer cette adresse",
  },
  two_factor_changed: {
    subjectOn: "Double authentification activée",
    subjectOff: "Double authentification désactivée",
    textOn: "La double authentification de ton compte a été activée le {date} à {heure}. Si ce n'est pas toi, réinitialise ton mot de passe et écris-nous.",
    textOff: "La double authentification de ton compte a été désactivée le {date} à {heure}. Si ce n'est pas toi, réinitialise ton mot de passe et écris-nous.",
  },
  new_device_login: {
    subject: "Nouvelle connexion à ton compte",
    text: "Connexion le {date} à {heure} depuis {navigateur} sur {systeme}, {pays}. Si c'est toi, il n'y a rien à faire. Sinon, change ton mot de passe tout de suite.",
    button: "Changer mon mot de passe",
    unknownBrowser: "un navigateur inconnu",
    unknownSystem: "un système inconnu",
    unknownCountry: "pays inconnu",
  },
  support_access: {
    subject: "Le support a consulté ton compte",
    text: "Le {date} à {heure}, {prenom} de l'équipe Dexlane a consulté ton compte en lecture seule pour traiter ta demande {reference}. Aucune modification n'a été faite. Une question ? Réponds à cet e-mail.",
  },
  already_registered: {
    subject: "Tu as déjà un compte Dexlane",
    text: "Quelqu'un vient de s'inscrire avec cette adresse, mais elle a déjà un compte Dexlane. Si c'est toi, connecte-toi. Mot de passe oublié ? Tu peux le réinitialiser depuis la page de connexion. Si ce n'est pas toi, ignore ce message : ton compte n'a pas changé.",
    button: "Se connecter",
  },

  // ───────────────────────── Conditions et données ─────────────────────────

  terms_or_price_change: {
    subjectTerms: "Évolution de nos conditions d'utilisation",
    subjectPrices: "Évolution de nos tarifs",
    changes: "Ce qui change",
    effective: "Date d'effet",
    rightToCancel: "Si tu n'es pas d'accord, tu peux résilier sans frais avant cette date.",
  },
  account_deletion_requested: {
    subject: "Demande de suppression de ton compte",
    text: "Ton compte Dexlane sera supprimé le {date_suppression}. D'ici là, tu peux annuler. La suppression retire l'accès de Dexlane à ton compte eBay et efface tes données. Tes annonces déjà en ligne restent sur eBay. Les factures sont conservées pendant la durée légale.",
    button: "Annuler la suppression",
  },
  account_deleted: {
    subject: "Ton compte Dexlane a été supprimé",
    text: "Ton compte et tes données ont été supprimés le {date}. Merci d'avoir utilisé Dexlane.",
  },
  data_export_ready: {
    subject: "Ton export de données est prêt",
    text: "Ton export est disponible pendant 7 jours. Il faut être connecté pour le télécharger.",
    button: "Télécharger mon export",
  },

  // ───────────────────────── eBay ─────────────────────────

  ebay_token_expiring: {
    subject: "Ta connexion eBay expire le {date}",
    text: "Pour que Dexlane continue de publier tes cartes et de synchroniser ton stock, reconnecte ton compte eBay. Ça prend une minute.",
    button: "Reconnecter eBay",
  },
  ebay_disconnected: {
    subject: "Dexlane n'a plus accès à ton compte eBay",
    text: "Depuis le {date}, Dexlane ne peut plus publier ni synchroniser ton stock ({cause}). Tes annonces déjà en ligne restent en ligne, mais leurs prix et leurs quantités ne sont plus mis à jour.",
    warning: "Attention : une carte vendue ailleurs ne sera plus retirée d'eBay automatiquement.",
    button: "Reconnecter eBay",
    causes: {
      expired: "la connexion a expiré",
      revoked: "l'accès a été retiré depuis eBay",
      refused: "eBay a refusé la connexion",
    },
  },
  ebay_account_closed: {
    subject: "Ton compte eBay a été fermé",
    text: "eBay nous a informés de la fermeture du compte {pseudo_ebay}. Nous avons supprimé les données eBay associées à ton compte Dexlane. Pour continuer à publier, connecte un autre compte eBay.",
  },

  // ───────────────────────── Fonctionnement ─────────────────────────

  quota_80: {
    subject: "Tu as utilisé 80 % de tes cartes du mois",
    text: "{utilisees} cartes publiées sur {quota} ce mois-ci, et {reserve} cartes dans ta réserve. Ton quota repart le {date_renouvellement}.",
    button: "Voir les options",
  },
  quota_reached: {
    subject: "Ton quota du mois est atteint",
    pause: "Tes publications sont en pause jusqu'au {date_renouvellement}.",
    continuePackAndPlan: "Pour continuer dès maintenant : un pack de {pack_cartes} cartes pour {pack_prix}, ou le forfait {forfait_superieur}.",
    continuePack: "Pour continuer dès maintenant : un pack de {pack_cartes} cartes pour {pack_prix}.",
    continuePlan: "Pour continuer dès maintenant : le forfait {forfait_superieur}.",
    online: "Tes annonces en ligne ne sont pas concernées.",
    button: "Continuer à publier",
  },
  publish_failures_digest: {
    subjectOne: "1 annonce n'a pas pu être publiée",
    subject: "{n} annonces n'ont pas pu être publiées",
    intro: "Ces cartes n'ont pas pu être mises en ligne :",
    button: "Corriger les annonces",
    reasons: {
      EBAY_NOT_CONNECTED: "la connexion eBay est perdue",
      QUOTA_EXCEEDED: "le quota du mois est atteint",
      MISSING_PHOTO: "il manque une photo",
      MISSING_PRICE: "le prix n'est pas fixé",
      EBAY_SETTINGS_MISSING: "les réglages de vente eBay sont incomplets",
      EBAY_REJECTED: "eBay a refusé l'annonce",
      EBAY_UNAVAILABLE: "eBay ne répondait pas",
      OUT_OF_STOCK: "la carte n'est plus en stock",
      other: "erreur inattendue",
    } as Record<string, string>,
  },
  batch_scan_ready: {
    subject: "Ton import de {n} cartes est prêt",
    text: "{reconnues} cartes reconnues, {a_verifier} à vérifier avant publication.",
    button: "Voir l'import",
  },

  // ───────────────────────── Produit ─────────────────────────

  onboarding_connect_ebay: {
    subject: "Il te manque une étape",
    text: "Pour publier tes cartes, Dexlane a besoin d'accéder à ton compte eBay. Ça prend une minute, via la connexion officielle d'eBay, et tu peux retirer cet accès à tout moment depuis eBay.",
    button: "Connecter eBay",
  },
  onboarding_first_listing: {
    subject: "Tes {quota_disponible} cartes du mois t'attendent",
    subjectUnlimited: "Tes cartes t'attendent",
    text: "Ajoute une carte, vérifie la fiche, publie. La première prend deux minutes, les suivantes beaucoup moins. Une question ? Réponds à cet e-mail, c'est moi qui lis.",
    button: "Publier ma première carte",
  },
  monthly_recap: {
    subject: "Ton mois de {mois} sur Dexlane",
    intro: "Voici ton mois de {mois}. Le détail, le chiffre d'affaires et une image à partager t'attendent dans l'application.",
    published: "cartes publiées",
    sold: "cartes vendues",
    saved: "de temps gagné",
    button: "Voir mon récap",
  },
  annual_recap: {
    subject: "Ton année {annee} sur Dexlane",
    intro: "Voici ton année {annee}. Le détail, le chiffre d'affaires et une image à partager t'attendent dans l'application.",
    button: "Voir mon année",
  },

  // ───────────────────────── Commandes à préparer ─────────────────────────

  orders_digest: {
    subjectOne: "1 commande à préparer",
    subject: "{n} commandes à préparer",
    intro: "Les commandes qui attendent d'être préparées :",
    order: "Commande {numero}",
    cardsOne: "1 carte",
    cards: "{n} cartes",
    button: "Préparer les commandes",
  },

  // ───────────────────────── Service (hors catalogue) ─────────────────────────

  team_invitation: {
    subject: "Tu es invité sur Dexlane",
    text: "{invitant} t'invite à rejoindre son compte Dexlane : son stock, ses annonces et ses ventes. Le lien est valable 7 jours. Si tu ne connais pas cette personne, ignore ce message.",
    button: "Rejoindre le compte",
  },
  support_request: {
    subject: "Support Dexlane : {objet}",
    subjectPriority: "[PRIORITAIRE] Support Dexlane : {objet}",
    from: "De",
    plan: "Forfait",
    priority: "Priorité",
    priorityValue: "Support prioritaire",
  },
};

export type Messages = typeof fr;

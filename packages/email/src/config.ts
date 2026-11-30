/**
 * Réglages des e-mails (#156). Les délais légaux marqués « à valider » attendent l'avis d'un juriste.
 */
export const emailConfig = {
  /** Au plus tant d'e-mails non obligatoires par utilisateur et par jour (heure locale) ; au-delà, reportés au lendemain. */
  dailyOptionalLimit: 2,
  /** Plage d'envoi des e-mails non urgents, en heures locales : [début, fin[. */
  sendWindow: { start: 8, end: 21 },
  /** Délais avant chaque nouvelle tentative après un échec d'envoi ; au-delà, l'e-mail est en échec. */
  retryDelaysMinutes: [1, 5, 30, 120, 720],
  /** Un e-mail resté « en cours d'envoi » plus longtemps (processus interrompu) est repris. */
  staleSendingMinutes: 10,
  /** E-mails traités par passage de la file. */
  batchSize: 50,

  /** Préavis minimal d'une évolution des conditions ou des prix (à valider par un juriste). */
  termsChangeNoticeDays: 30,
  /** Délai de grâce avant la suppression effective d'un compte. */
  accountDeletionGraceDays: 7,
  /** Durée de disponibilité d'un export de données. */
  dataExportDays: 7,

  /** Durées des liens d'action, en minutes. */
  links: {
    verifyEmail: 24 * 60,
    passwordReset: 30,
    emailChangeConfirm: 24 * 60,
    emailChangeBlock: 7 * 24 * 60,
  },

  /** Rappels avant l'expiration de la connexion eBay, en jours. */
  ebayTokenReminderDays: [30, 7],
  /** Relance après la perte de la connexion eBay, en jours ; ensuite plus rien. */
  ebayDisconnectedReminderDays: [3],
  /** Au plus un récapitulatif des publications en échec toutes les tant d'heures. */
  publishFailuresEveryHours: 6,
  /** Cartes listées dans le récapitulatif des publications en échec. */
  publishFailuresListed: 10,
  /** Relances de démarrage : jours après l'inscription, et fenêtre au-delà de laquelle on ne relance plus. */
  onboarding: { connectEbayDays: 2, firstListingDays: 7, windowDays: 3 },
  /** Heure locale du récapitulatif des commandes à préparer. */
  ordersDigestHour: 8,
} as const;

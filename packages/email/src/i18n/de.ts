import type { Messages } from "./fr";

/**
 * Textes des e-mails, en allemand (#225) : même forme que `fr.ts`, mêmes `{variables}` (vérifié par les tests). Choisi
 * d'après la langue de l'utilisateur.
 */
export const de: Messages = {
  common: {
    brand: "Dexlane",
    signatureTeam: "Dein Dexlane-Team",
    buttonFallback: "Der Button funktioniert nicht? Kopiere diesen Link in deinen Browser:",
    footerMandatory: "Service-E-Mail zu deinem Dexlane-Konto. Du erhältst sie auch dann, wenn du andere E-Mails abbestellt hast.",
    footerService: "Service-E-Mail von Dexlane.",
    unsubscribe: "Diese Art von E-Mails abbestellen",
    manage: "Meine Benachrichtigungen verwalten",
    and: "und",
    more: "und {n} weitere",
  },

  categories: {
    security: { label: "Konto und Sicherheit", explanation: "Bestätigung der Adresse, Passwort, ungewöhnliche Anmeldungen: zum Schutz deines Kontos." },
    billing: { label: "Abrechnung", explanation: "Zahlungen, Tarif, Kündigung und Verlängerung: Gesetz und Tarif schreiben sie vor." },
    legal: { label: "Bedingungen und Daten", explanation: "Änderungen der Bedingungen oder Preise, Löschung und Export deiner Daten." },
    ebay: { label: "eBay-Verbindung", explanation: "Wenn Dexlane den Zugriff auf dein eBay-Konto verliert, werden deine Angebote nicht mehr synchronisiert." },
    operations: { label: "Betrieb", explanation: "Monatskontingent, fehlgeschlagene Veröffentlichungen, abgeschlossener Import." },
    product: { label: "Einstieg und Rückblicke", explanation: "Die zwei Erinnerungen zum Einstieg, der Rückblick auf den Monat und auf das Jahr." },
    digest: { label: "Bestellungen zum Vorbereiten", explanation: "Jeden Morgen um 8 Uhr die Liste der Bestellungen, die vorzubereiten sind, falls es welche gibt." },
    marketing: { label: "Neuigkeiten von Dexlane", explanation: "Höchstens eine E-Mail pro Monat, nur wenn du sie angefordert hast." },
    service: { label: "Service", explanation: "" },
  },

  marketingConsent: "Ich möchte die Neuigkeiten von Dexlane erhalten (höchstens eine E-Mail pro Monat).",

  // ───────────────────────── Sécurité ─────────────────────────

  verify_email: {
    subject: "Bestätige deine E-Mail-Adresse",
    text: "Willkommen bei Dexlane! Bestätige deine Adresse, um dein Konto zu aktivieren. Dieser Link ist 24 Stunden gültig. Wenn du kein Konto erstellt hast, ignoriere diese Nachricht.",
    button: "Meine Adresse bestätigen",
  },
  password_reset: {
    subject: "Setze dein Passwort zurück",
    text: "Du hast darum gebeten, dein Passwort zurückzusetzen. Dieser Link ist 30 Minuten gültig und funktioniert nur einmal. Du warst das nicht? Ignoriere diese Nachricht: Dein Passwort bleibt unverändert.",
    button: "Neues Passwort wählen",
  },
  password_changed: {
    subject: "Dein Passwort wurde geändert",
    text: "Das Passwort deines Dexlane-Kontos wurde am {date} um {heure} geändert. Falls du das nicht warst, setze es sofort zurück und schreib uns, indem du auf diese E-Mail antwortest.",
    button: "Mein Passwort zurücksetzen",
  },
  email_change_old: {
    subject: "Die E-Mail-Adresse deines Kontos wurde geändert",
    text: "Die Adresse deines Dexlane-Kontos wird auf {nouvelle_adresse_masquee} geändert. Falls du das nicht warst, blockiere diese Änderung mit dem Button unten. Er ist 7 Tage gültig.",
    button: "Das war ich nicht",
  },
  email_change_new: {
    subject: "Bestätige deine neue E-Mail-Adresse",
    text: "Bestätige diese Adresse, um sie mit deinem Dexlane-Konto zu verwenden. Dieser Link ist 24 Stunden gültig.",
    button: "Diese Adresse bestätigen",
  },
  two_factor_changed: {
    subjectOn: "Zwei-Faktor-Authentifizierung aktiviert",
    subjectOff: "Zwei-Faktor-Authentifizierung deaktiviert",
    textOn: "Die Zwei-Faktor-Authentifizierung deines Kontos wurde am {date} um {heure} aktiviert. Falls du das nicht warst, setze dein Passwort zurück und schreib uns.",
    textOff: "Die Zwei-Faktor-Authentifizierung deines Kontos wurde am {date} um {heure} deaktiviert. Falls du das nicht warst, setze dein Passwort zurück und schreib uns.",
  },
  new_device_login: {
    subject: "Neue Anmeldung bei deinem Konto",
    text: "Anmeldung am {date} um {heure} mit {navigateur} auf {systeme}, {pays}. Wenn du das warst, musst du nichts tun. Andernfalls ändere sofort dein Passwort.",
    button: "Mein Passwort ändern",
    unknownBrowser: "einem unbekannten Browser",
    unknownSystem: "einem unbekannten System",
    unknownCountry: "unbekanntes Land",
  },
  support_access: {
    subject: "Der Support hat dein Konto eingesehen",
    text: "Am {date} um {heure} hat {prenom} aus dem Dexlane-Team dein Konto schreibgeschützt eingesehen, um deine Anfrage {reference} zu bearbeiten. Es wurde nichts verändert. Eine Frage? Antworte auf diese E-Mail.",
  },
  already_registered: {
    subject: "Du hast bereits ein Dexlane-Konto",
    text: "Jemand hat sich gerade mit dieser Adresse registriert, aber sie hat bereits ein Dexlane-Konto. Wenn du das warst, melde dich an. Passwort vergessen? Du kannst es auf der Anmeldeseite zurücksetzen. Wenn du das nicht warst, ignoriere diese Nachricht: Dein Konto hat sich nicht verändert.",
    button: "Anmelden",
  },

  // ───────────────────────── Conditions et données ─────────────────────────

  terms_or_price_change: {
    subjectTerms: "Änderung unserer Nutzungsbedingungen",
    subjectPrices: "Änderung unserer Preise",
    changes: "Was sich ändert",
    effective: "Gültig ab",
    rightToCancel: "Wenn du nicht einverstanden bist, kannst du vor diesem Datum kostenlos kündigen.",
  },
  account_deletion_requested: {
    subject: "Anfrage zur Löschung deines Kontos",
    text: "Dein Dexlane-Konto wird am {date_suppression} gelöscht. Bis dahin kannst du die Löschung abbrechen. Mit der Löschung verliert Dexlane den Zugriff auf dein eBay-Konto und deine Daten werden gelöscht. Deine bereits eingestellten Angebote bleiben auf eBay. Rechnungen werden für die gesetzliche Dauer aufbewahrt.",
    button: "Löschung abbrechen",
  },
  account_deleted: {
    subject: "Dein Dexlane-Konto wurde gelöscht",
    text: "Dein Konto und deine Daten wurden am {date} gelöscht. Danke, dass du Dexlane genutzt hast.",
  },
  data_export_ready: {
    subject: "Dein Datenexport ist bereit",
    text: "Dein Export steht 7 Tage lang zur Verfügung. Zum Herunterladen musst du angemeldet sein.",
    button: "Meinen Export herunterladen",
  },

  // ───────────────────────── eBay ─────────────────────────

  ebay_token_expiring: {
    subject: "Deine eBay-Verbindung läuft am {date} ab",
    text: "Damit Dexlane weiterhin deine Karten einstellt und deinen Bestand synchronisiert, verbinde dein eBay-Konto erneut. Das dauert eine Minute.",
    button: "eBay erneut verbinden",
  },
  ebay_disconnected: {
    subject: "Dexlane hat keinen Zugriff mehr auf dein eBay-Konto",
    text: "Seit dem {date} kann Dexlane keine Angebote mehr einstellen und deinen Bestand nicht mehr synchronisieren ({cause}). Deine bereits eingestellten Angebote bleiben online, aber ihre Preise und Mengen werden nicht mehr aktualisiert.",
    warning: "Achtung: Eine anderswo verkaufte Karte wird nicht mehr automatisch von eBay entfernt.",
    button: "eBay erneut verbinden",
    causes: {
      expired: "die Verbindung ist abgelaufen",
      revoked: "der Zugriff wurde über eBay entzogen",
      refused: "eBay hat die Verbindung abgelehnt",
    },
  },
  ebay_account_closed: {
    subject: "Dein eBay-Konto wurde geschlossen",
    text: "eBay hat uns mitgeteilt, dass das Konto {pseudo_ebay} geschlossen wurde. Wir haben die mit deinem Dexlane-Konto verknüpften eBay-Daten gelöscht. Um weiterhin Angebote einzustellen, verbinde ein anderes eBay-Konto.",
  },

  // ───────────────────────── Fonctionnement ─────────────────────────

  quota_80: {
    subject: "Du hast 80 % deiner Karten für diesen Monat genutzt",
    text: "{utilisees} von {quota} Karten diesen Monat eingestellt, und {reserve} Karten in deiner Reserve. Dein Kontingent wird am {date_renouvellement} zurückgesetzt.",
    button: "Optionen ansehen",
  },
  quota_reached: {
    subject: "Dein Monatskontingent ist erreicht",
    pause: "Deine Veröffentlichungen sind bis zum {date_renouvellement} pausiert.",
    continuePackAndPlan: "Um sofort weiterzumachen: ein Paket mit {pack_cartes} Karten für {pack_prix} oder der Tarif {forfait_superieur}.",
    continuePack: "Um sofort weiterzumachen: ein Paket mit {pack_cartes} Karten für {pack_prix}.",
    continuePlan: "Um sofort weiterzumachen: der Tarif {forfait_superieur}.",
    online: "Deine online stehenden Angebote sind nicht betroffen.",
    button: "Weiter veröffentlichen",
  },
  publish_failures_digest: {
    subjectOne: "1 Angebot konnte nicht veröffentlicht werden",
    subject: "{n} Angebote konnten nicht veröffentlicht werden",
    intro: "Diese Karten konnten nicht eingestellt werden:",
    button: "Angebote korrigieren",
    reasons: {
      EBAY_NOT_CONNECTED: "die eBay-Verbindung ist unterbrochen",
      QUOTA_EXCEEDED: "das Monatskontingent ist erreicht",
      MISSING_PHOTO: "ein Foto fehlt",
      MISSING_PRICE: "der Preis ist nicht festgelegt",
      EBAY_SETTINGS_MISSING: "die eBay-Verkaufseinstellungen sind unvollständig",
      EBAY_REJECTED: "eBay hat das Angebot abgelehnt",
      EBAY_UNAVAILABLE: "eBay hat nicht geantwortet",
      OUT_OF_STOCK: "die Karte ist nicht mehr auf Lager",
      other: "unerwarteter Fehler",
    },
  },
  batch_scan_ready: {
    subject: "Dein Import von {n} Karten ist bereit",
    text: "{reconnues} Karten erkannt, {a_verifier} vor der Veröffentlichung zu prüfen.",
    button: "Import ansehen",
  },

  // ───────────────────────── Produit ─────────────────────────

  onboarding_connect_ebay: {
    subject: "Dir fehlt noch ein Schritt",
    text: "Um deine Karten einzustellen, braucht Dexlane Zugriff auf dein eBay-Konto. Das dauert eine Minute, über die offizielle Anmeldung von eBay, und du kannst diesen Zugriff jederzeit über eBay wieder entziehen.",
    button: "eBay verbinden",
  },
  onboarding_first_listing: {
    subject: "Deine {quota_disponible} Karten für diesen Monat warten auf dich",
    subjectUnlimited: "Deine Karten warten auf dich",
    text: "Füge eine Karte hinzu, prüfe die Karteikarte, veröffentliche sie. Die erste dauert zwei Minuten, die nächsten deutlich weniger. Eine Frage? Antworte auf diese E-Mail, ich lese sie selbst.",
    button: "Meine erste Karte veröffentlichen",
  },
  monthly_recap: {
    subject: "Dein {mois} bei Dexlane",
    intro: "Hier ist dein {mois}. Die Details, der Umsatz und ein Bild zum Teilen warten in der App auf dich.",
    published: "Karten eingestellt",
    sold: "Karten verkauft",
    saved: "Zeit gespart",
    button: "Meinen Rückblick ansehen",
  },
  annual_recap: {
    subject: "Dein Jahr {annee} bei Dexlane",
    intro: "Hier ist dein Jahr {annee}. Die Details, der Umsatz und ein Bild zum Teilen warten in der App auf dich.",
    button: "Mein Jahr ansehen",
  },

  // ───────────────────────── Commandes à préparer ─────────────────────────

  orders_digest: {
    subjectOne: "1 Bestellung zum Vorbereiten",
    subject: "{n} Bestellungen zum Vorbereiten",
    intro: "Diese Bestellungen warten darauf, vorbereitet zu werden:",
    order: "Bestellung {numero}",
    cardsOne: "1 Karte",
    cards: "{n} Karten",
    button: "Bestellungen vorbereiten",
  },

  // ───────────────────────── Service (hors catalogue) ─────────────────────────

  team_invitation: {
    subject: "Du wurdest zu Dexlane eingeladen",
    text: "{invitant} lädt dich ein, dem Dexlane-Konto beizutreten: Bestand, Angebote und Verkäufe. Der Link ist 7 Tage gültig. Wenn du diese Person nicht kennst, ignoriere diese Nachricht.",
    button: "Dem Konto beitreten",
  },
  support_request: {
    subject: "Dexlane-Support: {objet}",
    subjectPriority: "[PRIORITÄT] Dexlane-Support: {objet}",
    from: "Von",
    plan: "Tarif",
    priority: "Priorität",
    priorityValue: "Priorisierter Support",
  },
};

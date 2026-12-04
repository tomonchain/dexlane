import type { Messages } from "./fr";

/**
 * Textes des e-mails, en italien (#225) : même forme que `fr.ts`, mêmes `{variables}` (vérifié par les tests). Choisi
 * d'après la langue de l'utilisateur.
 */
export const it: Messages = {
  common: {
    brand: "Dexlane",
    signatureTeam: "Il team Dexlane",
    buttonFallback: "Il pulsante non funziona? Copia questo link nel tuo browser:",
    footerMandatory: "E-mail di servizio legata al tuo account Dexlane. La ricevi anche se ti sei disiscritto dalle altre e-mail.",
    footerService: "E-mail di servizio inviata da Dexlane.",
    unsubscribe: "Disiscriviti da questo tipo di e-mail",
    manage: "Gestisci le mie notifiche",
    and: "e",
    more: "e altri {n}",
  },

  categories: {
    security: { label: "Account e sicurezza", explanation: "Conferma dell'indirizzo, password, accessi insoliti: per proteggere il tuo account." },
    billing: { label: "Fatturazione", explanation: "Pagamenti, piano, disdetta e rinnovo: la legge e il tuo piano ne dipendono." },
    legal: { label: "Condizioni e dati", explanation: "Modifiche alle condizioni o ai prezzi, cancellazione ed esportazione dei tuoi dati." },
    ebay: { label: "Connessione a eBay", explanation: "Quando Dexlane perde l'accesso al tuo account eBay, le tue inserzioni non vengono più sincronizzate." },
    operations: { label: "Funzionamento", explanation: "Quota del mese, pubblicazioni non riuscite, importazione completata." },
    product: { label: "Primi passi e riepiloghi", explanation: "I due promemoria per iniziare, il riepilogo del mese e dell'anno." },
    digest: { label: "Ordini da preparare", explanation: "Ogni mattina alle 8, l'elenco degli ordini da preparare, se ce ne sono." },
    marketing: { label: "Novità di Dexlane", explanation: "Al massimo un'e-mail al mese, solo se l'hai richiesta." },
    service: { label: "Servizio", explanation: "" },
  },

  marketingConsent: "Voglio ricevere le novità di Dexlane (al massimo un'e-mail al mese).",

  // ───────────────────────── Sécurité ─────────────────────────

  verify_email: {
    subject: "Conferma il tuo indirizzo e-mail",
    text: "Benvenuto su Dexlane! Conferma il tuo indirizzo per attivare il tuo account. Questo link è valido per 24 ore. Se non hai creato un account, ignora questo messaggio.",
    button: "Conferma il mio indirizzo",
  },
  password_reset: {
    subject: "Reimposta la tua password",
    text: "Hai chiesto di reimpostare la tua password. Questo link è valido per 30 minuti e funziona una sola volta. Non sei stato tu? Ignora questo messaggio: la tua password non cambia.",
    button: "Scegli una nuova password",
  },
  password_changed: {
    subject: "La tua password è stata modificata",
    text: "La password del tuo account Dexlane è stata modificata il {date} alle {heure}. Se non sei stato tu, reimpostala subito e scrivici rispondendo a questa e-mail.",
    button: "Reimposta la mia password",
  },
  email_change_old: {
    subject: "L'indirizzo e-mail del tuo account è stato modificato",
    text: "L'indirizzo del tuo account Dexlane sta per diventare {nouvelle_adresse_masquee}. Se non sei stato tu, blocca questa modifica con il pulsante qui sotto. È valido per 7 giorni.",
    button: "Non sono stato io",
  },
  email_change_new: {
    subject: "Conferma il tuo nuovo indirizzo e-mail",
    text: "Conferma questo indirizzo per usarlo con il tuo account Dexlane. Questo link è valido per 24 ore.",
    button: "Conferma questo indirizzo",
  },
  two_factor_changed: {
    subjectOn: "Autenticazione a due fattori attivata",
    subjectOff: "Autenticazione a due fattori disattivata",
    textOn: "L'autenticazione a due fattori del tuo account è stata attivata il {date} alle {heure}. Se non sei stato tu, reimposta la tua password e scrivici.",
    textOff: "L'autenticazione a due fattori del tuo account è stata disattivata il {date} alle {heure}. Se non sei stato tu, reimposta la tua password e scrivici.",
  },
  new_device_login: {
    subject: "Nuovo accesso al tuo account",
    text: "Accesso il {date} alle {heure} da {navigateur} su {systeme}, {pays}. Se sei stato tu, non devi fare nulla. Altrimenti, cambia subito la tua password.",
    button: "Cambia la mia password",
    unknownBrowser: "un browser sconosciuto",
    unknownSystem: "un sistema sconosciuto",
    unknownCountry: "paese sconosciuto",
  },
  support_access: {
    subject: "Il supporto ha consultato il tuo account",
    text: "Il {date} alle {heure}, {prenom} del team Dexlane ha consultato il tuo account in sola lettura per gestire la tua richiesta {reference}. Non è stata apportata alcuna modifica. Hai una domanda? Rispondi a questa e-mail.",
  },
  already_registered: {
    subject: "Hai già un account Dexlane",
    text: "Qualcuno si è appena registrato con questo indirizzo, ma ha già un account Dexlane. Se sei stato tu, accedi. Hai dimenticato la password? Puoi reimpostarla dalla pagina di accesso. Se non sei stato tu, ignora questo messaggio: il tuo account non è cambiato.",
    button: "Accedi",
  },

  // ───────────────────────── Conditions et données ─────────────────────────

  terms_or_price_change: {
    subjectTerms: "Modifiche alle nostre condizioni d'uso",
    subjectPrices: "Modifiche alle nostre tariffe",
    changes: "Cosa cambia",
    effective: "Data di entrata in vigore",
    rightToCancel: "Se non sei d'accordo, puoi disdire senza costi prima di questa data.",
  },
  account_deletion_requested: {
    subject: "Richiesta di cancellazione del tuo account",
    text: "Il tuo account Dexlane verrà cancellato il {date_suppression}. Fino ad allora puoi annullare. La cancellazione revoca l'accesso di Dexlane al tuo account eBay ed elimina i tuoi dati. Le tue inserzioni già online restano su eBay. Le fatture vengono conservate per il periodo previsto dalla legge.",
    button: "Annulla la cancellazione",
  },
  account_deleted: {
    subject: "Il tuo account Dexlane è stato cancellato",
    text: "Il tuo account e i tuoi dati sono stati cancellati il {date}. Grazie per aver usato Dexlane.",
  },
  data_export_ready: {
    subject: "La tua esportazione dei dati è pronta",
    text: "La tua esportazione è disponibile per 7 giorni. Per scaricarla devi aver effettuato l'accesso.",
    button: "Scarica la mia esportazione",
  },

  // ───────────────────────── eBay ─────────────────────────

  ebay_token_expiring: {
    subject: "La tua connessione a eBay scade il {date}",
    text: "Perché Dexlane possa continuare a pubblicare le tue carte e a sincronizzare il tuo magazzino, riconnetti il tuo account eBay. Ci vuole un minuto.",
    button: "Riconnetti eBay",
  },
  ebay_disconnected: {
    subject: "Dexlane non ha più accesso al tuo account eBay",
    text: "Dal {date}, Dexlane non può più pubblicare né sincronizzare il tuo magazzino ({cause}). Le tue inserzioni già online restano online, ma i loro prezzi e le loro quantità non vengono più aggiornati.",
    warning: "Attenzione: una carta venduta altrove non verrà più rimossa automaticamente da eBay.",
    button: "Riconnetti eBay",
    causes: {
      expired: "la connessione è scaduta",
      revoked: "l'accesso è stato revocato da eBay",
      refused: "eBay ha rifiutato la connessione",
    },
  },
  ebay_account_closed: {
    subject: "Il tuo account eBay è stato chiuso",
    text: "eBay ci ha informati della chiusura dell'account {pseudo_ebay}. Abbiamo eliminato i dati eBay associati al tuo account Dexlane. Per continuare a pubblicare, collega un altro account eBay.",
  },

  // ───────────────────────── Fonctionnement ─────────────────────────

  quota_80: {
    subject: "Hai usato l'80% delle carte del mese",
    text: "{utilisees} carte pubblicate su {quota} questo mese, e {reserve} carte nella tua riserva. La tua quota si azzera il {date_renouvellement}.",
    button: "Vedi le opzioni",
  },
  quota_reached: {
    subject: "Hai raggiunto la quota del mese",
    pause: "Le tue pubblicazioni sono in pausa fino al {date_renouvellement}.",
    continuePackAndPlan: "Per continuare subito: un pacchetto da {pack_cartes} carte a {pack_prix}, oppure il piano {forfait_superieur}.",
    continuePack: "Per continuare subito: un pacchetto da {pack_cartes} carte a {pack_prix}.",
    continuePlan: "Per continuare subito: il piano {forfait_superieur}.",
    online: "Le tue inserzioni online non sono interessate.",
    button: "Continua a pubblicare",
  },
  publish_failures_digest: {
    subjectOne: "1 inserzione non è stata pubblicata",
    subject: "{n} inserzioni non sono state pubblicate",
    intro: "Queste carte non è stato possibile metterle online:",
    button: "Correggi le inserzioni",
    reasons: {
      EBAY_NOT_CONNECTED: "la connessione a eBay è persa",
      QUOTA_EXCEEDED: "la quota del mese è raggiunta",
      MISSING_PHOTO: "manca una foto",
      MISSING_PRICE: "il prezzo non è impostato",
      EBAY_SETTINGS_MISSING: "le impostazioni di vendita di eBay sono incomplete",
      EBAY_REJECTED: "eBay ha rifiutato l'inserzione",
      EBAY_UNAVAILABLE: "eBay non rispondeva",
      OUT_OF_STOCK: "la carta non è più in magazzino",
      other: "errore imprevisto",
    },
  },
  batch_scan_ready: {
    subject: "La tua importazione di {n} carte è pronta",
    text: "{reconnues} carte riconosciute, {a_verifier} da verificare prima della pubblicazione.",
    button: "Vedi l'importazione",
  },

  // ───────────────────────── Produit ─────────────────────────

  onboarding_connect_ebay: {
    subject: "Ti manca un passaggio",
    text: "Per pubblicare le tue carte, Dexlane ha bisogno di accedere al tuo account eBay. Ci vuole un minuto, tramite la connessione ufficiale di eBay, e puoi revocare questo accesso in qualsiasi momento da eBay.",
    button: "Connetti eBay",
  },
  onboarding_first_listing: {
    subject: "Le tue {quota_disponible} carte del mese ti aspettano",
    subjectUnlimited: "Le tue carte ti aspettano",
    text: "Aggiungi una carta, controlla la scheda, pubblica. La prima richiede due minuti, le successive molto meno. Hai una domanda? Rispondi a questa e-mail, sono io che leggo.",
    button: "Pubblica la mia prima carta",
  },
  monthly_recap: {
    subject: "Il tuo mese di {mois} su Dexlane",
    intro: "Ecco il tuo mese di {mois}. Il dettaglio, il fatturato e un'immagine da condividere ti aspettano nell'app.",
    published: "carte pubblicate",
    sold: "carte vendute",
    saved: "di tempo risparmiato",
    button: "Vedi il mio riepilogo",
  },
  annual_recap: {
    subject: "Il tuo {annee} su Dexlane",
    intro: "Ecco il tuo {annee}. Il dettaglio, il fatturato e un'immagine da condividere ti aspettano nell'app.",
    button: "Vedi il mio anno",
  },

  // ───────────────────────── Commandes à préparer ─────────────────────────

  orders_digest: {
    subjectOne: "1 ordine da preparare",
    subject: "{n} ordini da preparare",
    intro: "Gli ordini in attesa di essere preparati:",
    order: "Ordine {numero}",
    cardsOne: "1 carta",
    cards: "{n} carte",
    button: "Prepara gli ordini",
  },

  // ───────────────────────── Service (hors catalogue) ─────────────────────────

  team_invitation: {
    subject: "Sei stato invitato su Dexlane",
    text: "{invitant} ti invita a unirti al suo account Dexlane: il suo magazzino, le sue inserzioni e le sue vendite. Il link è valido per 7 giorni. Se non conosci questa persona, ignora questo messaggio.",
    button: "Unisciti all'account",
  },
  support_request: {
    subject: "Supporto Dexlane: {objet}",
    subjectPriority: "[PRIORITARIO] Supporto Dexlane: {objet}",
    from: "Da",
    plan: "Piano",
    priority: "Priorità",
    priorityValue: "Supporto prioritario",
  },
};

import { defineTemplate, type EmailTemplate, type Helpers } from "./template";

/*
 * Catalogue des e-mails du cœur (#156). Pour chacun : identifiant, catégorie, déclencheur, mise en forme, données
 * fictives. La clé de déduplication est posée par le code qui le met en file (voir `enqueueEmail`).
 *
 * Les e-mails de facturation, la lettre d'information et le parrainage sont ceux de l'édition hébergée : elle les ajoute
 * par `registerTemplates` (apps/api/src/edition.ts).
 */

const SAMPLE_AT = "2026-11-30T13:05:00.000Z";

const savedTime = (minutes: number) => {
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours} h ${String(minutes % 60).padStart(2, "0")}` : `${minutes} min`;
};

/** « alice@exemple.fr » → « a***e@e***e.fr » : assez pour se reconnaître, pas assez pour être lu en entier. */
export function maskEmail(email: string): string {
  const [local = "", domain = ""] = email.split("@");
  const mask = (s: string) => (s.length <= 2 ? `${s[0] ?? ""}***` : `${s[0]}***${s[s.length - 1]}`);
  const dot = domain.lastIndexOf(".");
  const host = dot > 0 ? domain.slice(0, dot) : domain;
  const tld = dot > 0 ? domain.slice(dot) : "";
  return `${mask(local)}@${mask(host)}${tld}`;
}

// ───────────────────────── Sécurité (obligatoire) ─────────────────────────

export const verifyEmail = defineTemplate<{ url: string }>({
  id: "verify_email", category: "security", immediate: true,
  trigger: "À l'inscription, et à une connexion sur une adresse pas encore confirmée (#149). Part directement.",
  sample: { url: "https://dexlane.app/api/auth/verify-email?token=exemple" },
  render: (v, h) => ({
    subject: h.m.verify_email.subject,
    body: { paragraphs: [h.m.verify_email.text], action: { label: h.m.verify_email.button, url: v.url } },
  }),
});

export const passwordReset = defineTemplate<{ url: string }>({
  id: "password_reset", category: "security", immediate: true,
  trigger: "« Mot de passe oublié ». Part directement ; l'écran répond la même chose que l'adresse existe ou non.",
  sample: { url: "https://dexlane.app/reset-password?token=exemple" },
  render: (v, h) => ({
    subject: h.m.password_reset.subject,
    body: { paragraphs: [h.m.password_reset.text], action: { label: h.m.password_reset.button, url: v.url } },
  }),
});

export const passwordChanged = defineTemplate<{ at: string }>({
  id: "password_changed", category: "security", immediate: true,
  trigger: "Après un changement ou une réinitialisation du mot de passe.",
  sample: { at: SAMPLE_AT },
  render: (v, h) => ({
    subject: h.m.password_changed.subject,
    body: {
      paragraphs: [h.fill(h.m.password_changed.text, { date: h.date(v.at), heure: h.time(v.at) })],
      action: { label: h.m.password_changed.button, url: h.url("/forgot-password") },
    },
  }),
});

export const emailChangeOld = defineTemplate<{ newEmailMasked: string; blockUrl: string }>({
  id: "email_change_old", category: "security", immediate: true,
  trigger: "À l'ancienne adresse, quand l'utilisateur demande à changer d'adresse. Le lien bloque le changement pendant 7 jours.",
  sample: { newEmailMasked: maskEmail("alice.martin@exemple.fr"), blockUrl: "https://dexlane.app/email/change/block?token=exemple" },
  render: (v, h) => ({
    subject: h.m.email_change_old.subject,
    body: {
      paragraphs: [h.fill(h.m.email_change_old.text, { nouvelle_adresse_masquee: v.newEmailMasked })],
      action: { label: h.m.email_change_old.button, url: v.blockUrl },
    },
  }),
});

export const emailChangeNew = defineTemplate<{ url: string }>({
  id: "email_change_new", category: "security", immediate: true,
  trigger: "À la nouvelle adresse, quand l'utilisateur demande à changer d'adresse. Part directement (parcours bloquant).",
  sample: { url: "https://dexlane.app/email/change/confirm?token=exemple" },
  render: (v, h) => ({
    subject: h.m.email_change_new.subject,
    body: { paragraphs: [h.m.email_change_new.text], action: { label: h.m.email_change_new.button, url: v.url } },
  }),
});

export const twoFactorChanged = defineTemplate<{ enabled: boolean; at: string }>({
  id: "two_factor_changed", category: "security", immediate: true,
  trigger: "Activation ou désactivation de la double authentification (pas encore proposée par l'application).",
  sample: { enabled: true, at: SAMPLE_AT },
  render: (v, h) => {
    const m = h.m.two_factor_changed;
    return {
      subject: v.enabled ? m.subjectOn : m.subjectOff,
      body: {
        paragraphs: [h.fill(v.enabled ? m.textOn : m.textOff, { date: h.date(v.at), heure: h.time(v.at) })],
        action: { label: h.m.password_changed.button, url: h.url("/forgot-password") },
      },
    };
  },
});

export const newDeviceLogin = defineTemplate<{ at: string; browser: string | null; system: string | null; country: string | null }>({
  id: "new_device_login", category: "security", immediate: true,
  trigger: "Connexion depuis un navigateur jamais vu sur ce compte (cookie d'appareil). Pays seulement, jamais de ville ni d'adresse IP.",
  sample: { at: SAMPLE_AT, browser: "Safari", system: "iOS", country: "FR" },
  render: (v, h) => {
    const m = h.m.new_device_login;
    let country = m.unknownCountry;
    if (v.country) {
      try {
        country = new Intl.DisplayNames(["fr"], { type: "region" }).of(v.country) ?? v.country;
      } catch {
        country = v.country;
      }
    }
    return {
      subject: m.subject,
      body: {
        paragraphs: [h.fill(m.text, { date: h.date(v.at), heure: h.time(v.at), navigateur: v.browser ?? m.unknownBrowser, systeme: v.system ?? m.unknownSystem, pays: country })],
        action: { label: m.button, url: h.url("/account") },
      },
    };
  },
});

export const supportAccess = defineTemplate<{ at: string; agentName: string; reference: string }>({
  id: "support_access", category: "security", immediate: true,
  trigger: "Le support ouvre une session en lecture seule sur le compte (« se connecter en tant que »), avec une référence de demande.",
  sample: { at: SAMPLE_AT, agentName: "Camille", reference: "n° 4F2A91" },
  render: (v, h) => ({
    subject: h.m.support_access.subject,
    body: { paragraphs: [h.fill(h.m.support_access.text, { date: h.date(v.at), heure: h.time(v.at), prenom: v.agentName, reference: v.reference })] },
  }),
});

export const alreadyRegistered = defineTemplate<{ loginUrl: string }>({
  id: "already_registered", category: "security", immediate: true,
  trigger: "Inscription avec une adresse qui a déjà un compte : l'écran ne le dit pas, l'e-mail prévient la personne.",
  sample: { loginUrl: "https://dexlane.app/login" },
  render: (v, h) => ({
    subject: h.m.already_registered.subject,
    body: { paragraphs: [h.m.already_registered.text], action: { label: h.m.already_registered.button, url: v.loginUrl } },
  }),
});

// ───────────────────────── Conditions et données (obligatoire) ─────────────────────────

export const termsOrPriceChange = defineTemplate<{ kind: "terms" | "prices"; changes: string; effectiveDate: string }>({
  id: "terms_or_price_change", category: "legal",
  trigger: "Envoi manuel par l'administrateur (Réglages › Installation), au moins `termsChangeNoticeDays` jours avant la date d'effet.",
  sample: { kind: "terms", changes: "La durée de conservation des photos passe de 12 à 24 mois.\nLe support répond désormais sous 48 heures ouvrées.", effectiveDate: "2027-01-15T00:00:00.000Z" },
  render: (v, h) => {
    const m = h.m.terms_or_price_change;
    return {
      subject: v.kind === "prices" ? m.subjectPrices : m.subjectTerms,
      body: {
        preheader: `${m.effective} : ${h.date(v.effectiveDate)}`,
        details: [{ label: m.changes, value: v.changes }, { label: m.effective, value: h.date(v.effectiveDate) }],
        paragraphs: [m.rightToCancel],
      },
    };
  },
});

export const accountDeletionRequested = defineTemplate<{ deletionDate: string }>({
  id: "account_deletion_requested", category: "legal", immediate: true,
  trigger: "Demande de suppression du compte ; la suppression a lieu après `accountDeletionGraceDays` jours.",
  sample: { deletionDate: "2026-12-07T13:05:00.000Z" },
  render: (v, h) => ({
    subject: h.m.account_deletion_requested.subject,
    body: {
      paragraphs: [h.fill(h.m.account_deletion_requested.text, { date_suppression: h.date(v.deletionDate) })],
      action: { label: h.m.account_deletion_requested.button, url: h.url("/account") },
    },
  }),
});

export const accountDeleted = defineTemplate<{ at: string }>({
  id: "account_deleted", category: "legal", immediate: true,
  trigger: "Suppression effective, envoyé juste avant d'effacer l'adresse.",
  sample: { at: SAMPLE_AT },
  render: (v, h) => ({
    subject: h.m.account_deleted.subject,
    body: { paragraphs: [h.fill(h.m.account_deleted.text, { date: h.date(v.at) })] },
  }),
});

export const dataExportReady = defineTemplate<{ exportId: string }>({
  id: "data_export_ready", category: "legal",
  trigger: "L'export des données demandé dans Compte est prêt ; il se télécharge connecté, pendant 7 jours.",
  sample: { exportId: "00000000-0000-0000-0000-000000000000" },
  render: (_v, h) => ({
    subject: h.m.data_export_ready.subject,
    body: { paragraphs: [h.m.data_export_ready.text], action: { label: h.m.data_export_ready.button, url: h.url("/account#export") } },
  }),
});

// ───────────────────────── eBay (obligatoire) ─────────────────────────

export const ebayTokenExpiring = defineTemplate<{ expiresAt: string }>({
  id: "ebay_token_expiring", category: "ebay",
  trigger: "30 jours puis 7 jours avant l'expiration de la connexion eBay (jeton de renouvellement).",
  sample: { expiresAt: "2026-12-30T10:00:00.000Z" },
  render: (v, h) => ({
    subject: h.fill(h.m.ebay_token_expiring.subject, { date: h.date(v.expiresAt) }),
    body: { paragraphs: [h.m.ebay_token_expiring.text], action: { label: h.m.ebay_token_expiring.button, url: h.url("/settings/channels") } },
  }),
});

export type EbayDisconnectCause = "expired" | "revoked" | "refused";

export const ebayDisconnected = defineTemplate<{ since: string; cause: EbayDisconnectCause }>({
  id: "ebay_disconnected", category: "ebay", immediate: true,
  trigger: "Dès que le renouvellement de la connexion eBay échoue ou que l'accès a été retiré ; relance à J+3 si rien n'a changé.",
  sample: { since: SAMPLE_AT, cause: "revoked" },
  render: (v, h) => {
    const m = h.m.ebay_disconnected;
    return {
      subject: m.subject,
      body: {
        paragraphs: [h.fill(m.text, { date: h.date(v.since), cause: m.causes[v.cause] ?? m.causes.refused })],
        callout: m.warning,
        action: { label: m.button, url: h.url("/settings/channels") },
      },
    };
  },
});

export const ebayAccountClosed = defineTemplate<{ username: string }>({
  id: "ebay_account_closed", category: "ebay",
  trigger: "Notification de suppression de compte d'eBay pour un compte connecté.",
  sample: { username: "boutique-cartes-75" },
  render: (v, h) => ({
    subject: h.m.ebay_account_closed.subject,
    body: { paragraphs: [h.fill(h.m.ebay_account_closed.text, { pseudo_ebay: v.username })] },
  }),
});

// ───────────────────────── Fonctionnement (désactivable) ─────────────────────────

export const quota80 = defineTemplate<{ used: number; quota: number; reserve: number; renewsOn: string; optionsPath?: string }>({
  id: "quota_80", category: "operations",
  trigger: "À 80 % du quota mensuel de cartes publiées, une fois par mois.",
  sample: { used: 80, quota: 100, reserve: 40, renewsOn: "2026-12-01" },
  render: (v, h) => ({
    subject: h.m.quota_80.subject,
    body: {
      paragraphs: [h.fill(h.m.quota_80.text, { utilisees: h.number(v.used), quota: h.number(v.quota), reserve: h.number(v.reserve), date_renouvellement: h.date(`${v.renewsOn}T12:00:00Z`) })],
      action: { label: h.m.quota_80.button, url: h.url(v.optionsPath ?? "/settings/plan") },
    },
  }),
});

export const quotaReached = defineTemplate<{ renewsOn: string; pack: { cards: number; priceCents: number } | null; upgradePlan: string | null; optionsPath?: string }>({
  id: "quota_reached", category: "operations",
  trigger: "Quand le quota du mois et la réserve sont épuisés, une fois par mois.",
  sample: { renewsOn: "2026-12-01", pack: { cards: 500, priceCents: 1000 }, upgradePlan: "Pro" },
  render: (v, h) => {
    const m = h.m.quota_reached;
    const vars = { pack_cartes: v.pack ? h.number(v.pack.cards) : "", pack_prix: v.pack ? h.money(v.pack.priceCents) : "", forfait_superieur: v.upgradePlan ?? "" };
    const next = v.pack && v.upgradePlan ? m.continuePackAndPlan : v.pack ? m.continuePack : v.upgradePlan ? m.continuePlan : null;
    return {
      subject: m.subject,
      body: {
        paragraphs: [
          [h.fill(m.pause, { date_renouvellement: h.date(`${v.renewsOn}T12:00:00Z`) }), next ? h.fill(next, vars) : null, m.online].filter(Boolean).join(" "),
        ],
        action: { label: m.button, url: h.url(v.optionsPath ?? "/settings/plan") },
      },
    };
  },
});

export const publishFailuresDigest = defineTemplate<{ total: number; failures: { name: string; reason: string }[] }>({
  id: "publish_failures_digest", category: "operations",
  trigger: "Fin d'une publication en arrière-plan (planifiée) avec au moins un échec ; au plus un toutes les 6 heures, les échecs suivants sont regroupés.",
  sample: {
    total: 12,
    failures: [
      { name: "Dracaufeu ex 199/165 · 151", reason: "MISSING_PHOTO" },
      { name: "Pikachu 025/165 · 151", reason: "EBAY_REJECTED" },
      { name: "Mew ex 151/165 · 151", reason: "MISSING_PRICE" },
    ],
  },
  render: (v, h) => {
    const m = h.m.publish_failures_digest;
    const shown = v.failures.slice(0, 10);
    const rest = v.total - shown.length;
    const items = shown.map((f) => ({ label: f.name, detail: m.reasons[f.reason] ?? m.reasons.other! }));
    // « et {reste} autres » ferme la liste.
    if (rest > 0) items.push({ label: h.fill(h.m.common.more, { n: h.number(rest) }), detail: "" });
    return {
      subject: v.total === 1 ? m.subjectOne : h.fill(m.subject, { n: h.number(v.total) }),
      body: { paragraphs: [m.intro], items, action: { label: m.button, url: h.url("/listings") } },
    };
  },
});

export const batchScanReady = defineTemplate<{ batchId: string; total: number; recognized: number; toReview: number }>({
  id: "batch_scan_ready", category: "operations",
  trigger: "Fin d'un import traité dans la nuit (pas encore de traitement de nuit dans l'application).",
  sample: { batchId: "00000000-0000-0000-0000-000000000000", total: 120, recognized: 112, toReview: 8 },
  render: (v, h) => ({
    subject: h.fill(h.m.batch_scan_ready.subject, { n: h.number(v.total) }),
    body: {
      paragraphs: [h.fill(h.m.batch_scan_ready.text, { reconnues: h.number(v.recognized), a_verifier: h.number(v.toReview) })],
      action: { label: h.m.batch_scan_ready.button, url: h.url(`/scanner/batch?id=${v.batchId}`) },
    },
  }),
});

// ───────────────────────── Produit (désactivable) ─────────────────────────

export const onboardingConnectEbay = defineTemplate<Record<string, never>>({
  id: "onboarding_connect_ebay", category: "product",
  trigger: "2 jours après l'inscription, si le compte eBay n'est pas connecté. Une seule fois.",
  sample: {},
  render: (_v, h) => ({
    subject: h.m.onboarding_connect_ebay.subject,
    body: { paragraphs: [h.m.onboarding_connect_ebay.text], action: { label: h.m.onboarding_connect_ebay.button, url: h.url("/settings/channels") } },
  }),
});

export const onboardingFirstListing = defineTemplate<{ available: number | null }>({
  id: "onboarding_first_listing", category: "product",
  trigger: "7 jours après l'inscription, si eBay est connecté mais qu'aucune annonce n'est publiée. Dernière relance de démarrage.",
  sample: { available: 20 },
  render: (v, h) => ({
    subject: v.available === null ? h.m.onboarding_first_listing.subjectUnlimited : h.fill(h.m.onboarding_first_listing.subject, { quota_disponible: h.number(v.available) }),
    body: { paragraphs: [h.m.onboarding_first_listing.text], action: { label: h.m.onboarding_first_listing.button, url: h.url("/add") } },
  }),
});

type RecapVars = { period: string; published: number; sold: number; timeSavedMinutes: number };
const recapHighlights = (v: RecapVars, h: Helpers) => [
  { value: h.number(v.published), label: h.m.monthly_recap.published },
  { value: h.number(v.sold), label: h.m.monthly_recap.sold },
  { value: savedTime(v.timeSavedMinutes), label: h.m.monthly_recap.saved },
];

export const monthlyRecap = defineTemplate<RecapVars>({
  id: "monthly_recap", category: "product",
  trigger: "Le 1er du mois, quand le récap du mois précédent existe. Pas de montant dans l'e-mail.",
  sample: { period: "2026-11", published: 86, sold: 41, timeSavedMinutes: 172 },
  render: (v, h) => {
    const mois = h.month(v.period);
    return {
      subject: h.fill(h.m.monthly_recap.subject, { mois }),
      body: { paragraphs: [h.fill(h.m.monthly_recap.intro, { mois })], highlights: recapHighlights(v, h), action: { label: h.m.monthly_recap.button, url: h.url(`/recap/${v.period}`) } },
    };
  },
});

export const annualRecap = defineTemplate<RecapVars>({
  id: "annual_recap", category: "product",
  trigger: "Le 1er janvier, quand le récap de l'année existe. Pas de montant dans l'e-mail.",
  sample: { period: "2026", published: 912, sold: 455, timeSavedMinutes: 1824 },
  render: (v, h) => ({
    subject: h.fill(h.m.annual_recap.subject, { annee: v.period }),
    body: { paragraphs: [h.fill(h.m.annual_recap.intro, { annee: v.period })], highlights: recapHighlights(v, h), action: { label: h.m.annual_recap.button, url: h.url(`/recap/${v.period}`) } },
  }),
});

// ───────────────────────── Commandes à préparer (désactivé par défaut) ─────────────────────────

export const ordersDigest = defineTemplate<{ orders: { number: string; cards: number }[] }>({
  id: "orders_digest", category: "digest",
  trigger: "Chaque jour à 8 h, heure locale, s'il y a au moins une commande à préparer. Sans adresse ni nom d'acheteur.",
  sample: { orders: [{ number: "12-11111-22222", cards: 3 }, { number: "12-33333-44444", cards: 1 }, { number: "V-2026-0042", cards: 2 }] },
  render: (v, h) => {
    const m = h.m.orders_digest;
    const n = v.orders.length;
    return {
      subject: n === 1 ? m.subjectOne : h.fill(m.subject, { n: h.number(n) }),
      body: {
        paragraphs: [m.intro],
        items: v.orders.map((o) => ({ label: h.fill(m.order, { numero: o.number }), detail: o.cards === 1 ? m.cardsOne : h.fill(m.cards, { n: h.number(o.cards) }) })),
        action: { label: m.button, url: h.url("/sales") },
      },
    };
  },
});

// ───────────────────────── Service (hors catalogue, sans compte) ─────────────────────────

export const teamInvitation = defineTemplate<{ inviter: string; url: string }>({
  id: "team_invitation", category: "service", immediate: true,
  trigger: "Invitation dans l'équipe d'un compte (Réglages › Équipe).",
  sample: { inviter: "Boutique des Cartes", url: "https://dexlane.app/join?token=exemple" },
  render: (v, h) => ({
    subject: h.m.team_invitation.subject,
    body: { paragraphs: [h.fill(h.m.team_invitation.text, { invitant: v.inviter })], action: { label: h.m.team_invitation.button, url: v.url } },
  }),
});

export const supportRequest = defineTemplate<{ from: string; subject: string; message: string; plan: string | null; priority: boolean }>({
  id: "support_request", category: "service", immediate: true,
  trigger: "Une question au support (Réglages › Support), envoyée à SUPPORT_EMAIL.",
  sample: { from: "vendeur@exemple.fr", subject: "Import de mes cartes", message: "Bonjour,\n\nComment importer un fichier CSV ?", plan: null, priority: false },
  render: (v, h) => {
    const m = h.m.support_request;
    return {
      subject: h.fill(v.priority ? m.subjectPriority : m.subject, { objet: v.subject }),
      body: {
        heading: v.subject,
        preheader: `${v.priority ? `${m.priorityValue} · ` : ""}${v.from}`,
        details: [
          { label: m.from, value: v.from },
          ...(v.plan ? [{ label: m.plan, value: v.plan }] : []),
          ...(v.priority ? [{ label: m.priority, value: m.priorityValue }] : []),
        ],
        paragraphs: v.message.split(/\n{2,}/),
      },
    };
  },
});

/** Les modèles du cœur, dans l'ordre du catalogue. */
export const CORE_TEMPLATES: EmailTemplate<any>[] = [
  verifyEmail, passwordReset, passwordChanged, emailChangeOld, emailChangeNew, twoFactorChanged, newDeviceLogin, supportAccess, alreadyRegistered,
  termsOrPriceChange, accountDeletionRequested, accountDeleted, dataExportReady,
  ebayTokenExpiring, ebayDisconnected, ebayAccountClosed,
  quota80, quotaReached, publishFailuresDigest, batchScanReady,
  onboardingConnectEbay, onboardingFirstListing, monthlyRecap, annualRecap,
  ordersDigest,
  teamInvitation, supportRequest,
];

const registry = new Map<string, EmailTemplate<any>>(CORE_TEMPLATES.map((t) => [t.id, t]));

/** L'édition ajoute ses modèles (facturation, lettre d'information, parrainage). */
export function registerTemplates(templates: EmailTemplate<any>[]): void {
  for (const t of templates) registry.set(t.id, t);
}

export function getTemplate(id: string): EmailTemplate<any> | undefined {
  return registry.get(id);
}

export function allTemplates(): EmailTemplate<any>[] {
  return [...registry.values()];
}

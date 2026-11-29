/** Envoi des e-mails transactionnels (vérification d'adresse, mot de passe oublié). */
export interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** En-têtes en plus (désinscription en un clic : List-Unsubscribe). */
  headers?: Record<string, string>;
}
export interface Mailer {
  send(mail: Mail): Promise<void>;
}

/** Envoi par Resend (https://resend.com) : une clé d'API et une adresse d'expédition sur un domaine vérifié. */
export function resendMailer(apiKey: string, from: string): Mailer {
  return {
    async send(mail) {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from, to: [mail.to], subject: mail.subject, text: mail.text, html: mail.html, ...(mail.headers ? { headers: mail.headers } : {}) }),
      });
      if (!res.ok) throw new Error(`Resend answered ${res.status}: ${(await res.text().catch(() => "")).slice(0, 300)}`);
    },
  };
}

/** En développement, sans Resend : l'e-mail est écrit dans la console, lien compris. */
export function consoleMailer(): Mailer {
  return {
    async send(mail) {
      console.info(`[mail] à ${mail.to} — ${mail.subject}\n${mail.text}`);
    },
  };
}

/**
 * Le service d'envoi d'après l'environnement : Resend si `RESEND_API_KEY` et `EMAIL_FROM` sont définis, la console en
 * développement, rien sinon (l'inscription répond alors qu'elle n'est pas configurée).
 */
export function mailerFromEnv(env: NodeJS.ProcessEnv = process.env): Mailer | null {
  if (env.RESEND_API_KEY && env.EMAIL_FROM) return resendMailer(env.RESEND_API_KEY, env.EMAIL_FROM);
  return env.NODE_ENV === "production" ? null : consoleMailer();
}

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Ce que dit un e-mail ; le gabarit commun le met en page (#145). */
interface Content {
  /** Le titre en tête de la carte. */
  title: string;
  /** Le texte d'aperçu de la boîte de réception ; par défaut, la première ligne. */
  preheader?: string;
  /** Des paragraphes ; un retour à la ligne y reste un retour à la ligne. */
  lines: string[];
  /** Quelques chiffres mis en avant (le récap). */
  highlights?: { value: string; label: string }[];
  /** Un encadré de libellés et de valeurs, avant le texte (le support). */
  details?: { label: string; value: string }[];
  /** Le bouton, et son lien en clair dessous. */
  action?: { label: string; url: string };
  /** Une précision en bas de la carte : durée du lien, « si ce n'est pas toi… ». */
  note?: string;
  /** Lien de désinscription, sous la carte. */
  unsubscribe?: string;
}

/*
 * Les couleurs du site (apps/web/app/globals.css) : papier chaud, encre, et l'orange du logo pour seul accent. Mise en
 * page en tableaux et styles en ligne pour Gmail et Outlook ; le mode sombre, là où le client le prend en charge.
 */
const C = { paper: "#f6f4f0", card: "#ffffff", line: "#ebe7e1", ink: "#1d1a17", text: "#3b3631", muted: "#77706a", orange: "#f18a1f", soft: "#fdf3e6", box: "#faf8f5", link: "#b45a0c" };
const FONT = `-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif`;
const DARK = `@media (prefers-color-scheme: dark) {
  .bg { background: #161412 !important; }
  .card { background: #1f1c19 !important; border-color: #2e2a26 !important; }
  .ink { color: #f3f1ed !important; }
  .text { color: #d9d4cd !important; }
  .muted { color: #a39c94 !important; }
  .box { background: #26221f !important; border-color: #2e2a26 !important; }
  .hl { background: #2e2419 !important; }
  .rule { border-color: #2e2a26 !important; }
  .logo-back { background: #4a443e !important; }
  .btn { background: #f18a1f !important; color: #1d1a17 !important; }
  .link { color: #f7a34a !important; }
}
@media (max-width: 520px) { .pad { padding: 28px 22px !important; } }`;

/** Le logo de l'application, sans image : deux cartes, la grise derrière, l'orange devant, puis « dexlane ». */
const LOGO = `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td valign="top" style="padding:0 2px 0 0"><div class="logo-back" style="width:11px;height:16px;border-radius:3px;background:#e2ddd6;font-size:0;line-height:0">&nbsp;</div></td>
<td valign="top" style="padding:3px 9px 0 0"><div style="width:11px;height:16px;border-radius:3px;background:${C.orange};font-size:0;line-height:0">&nbsp;</div></td>
<td valign="middle" class="ink" style="font-family:${FONT};font-size:18px;font-weight:600;letter-spacing:-0.02em;color:${C.ink}">dexlane</td>
</tr></table>`;

const paragraph = (l: string) => `<p class="text" style="margin:0 0 16px;font-size:15px;line-height:1.65;color:${C.text}">${escapeHtml(l).replace(/\n/g, "<br>")}</p>`;

function htmlBody(subject: string, c: Content): string {
  const preheader = c.preheader ?? c.lines[0] ?? "";
  const highlights = c.highlights?.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 20px"><tr>${c.highlights
        .map((h, i) => `<td width="${Math.floor(100 / c.highlights!.length)}%" style="padding:0 ${i < c.highlights!.length - 1 ? "6px" : "0"} 0 ${i > 0 ? "6px" : "0"}">
<div class="hl" style="background:${C.soft};border-radius:12px;padding:16px 18px">
<div class="ink" style="font-size:24px;font-weight:600;letter-spacing:-0.02em;color:${C.ink}">${escapeHtml(h.value)}</div>
<div class="muted" style="margin-top:2px;font-size:13px;color:${C.muted}">${escapeHtml(h.label)}</div></div></td>`)
        .join("")}</tr></table>`
    : "";
  const details = c.details?.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="box" style="margin:0 0 20px;background:${C.box};border:1px solid ${C.line};border-radius:12px">${c.details
        .map((d) => `<tr><td class="muted" style="padding:10px 0 10px 16px;font-size:13px;color:${C.muted};white-space:nowrap;vertical-align:top">${escapeHtml(d.label)}</td><td class="ink" style="padding:10px 16px;font-size:14px;color:${C.ink};word-break:break-word">${escapeHtml(d.value)}</td></tr>`)
        .join("")}</table>`
    : "";
  const action = c.action
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 16px"><tr><td class="btn" style="border-radius:10px;background:${C.ink}">
<a class="btn" href="${escapeHtml(c.action.url)}" style="display:inline-block;padding:13px 22px;border-radius:10px;background:${C.ink};color:#ffffff;font-family:${FONT};font-size:15px;font-weight:600;text-decoration:none">${escapeHtml(c.action.label)}&nbsp;&rarr;</a></td></tr></table>
<p class="muted" style="margin:0 0 4px;font-size:12px;line-height:1.6;color:${C.muted}">Le bouton ne marche pas&nbsp;? Copie ce lien dans ton navigateur&nbsp;:</p>
<p style="margin:0;font-size:12px;line-height:1.6;word-break:break-all"><a href="${escapeHtml(c.action.url)}" class="link" style="color:${C.link};text-decoration:underline">${escapeHtml(c.action.url)}</a></p>`
    : "";
  const note = c.note
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:28px"><tr><td class="rule muted" style="border-top:1px solid ${C.line};padding-top:20px;font-size:13px;line-height:1.6;color:${C.muted}">${escapeHtml(c.note)}</td></tr></table>`
    : "";
  const unsubscribe = c.unsubscribe
    ? `<br><a href="${escapeHtml(c.unsubscribe)}" class="muted" style="color:${C.muted};text-decoration:underline">Ne plus recevoir cet e-mail</a>`
    : "";
  return `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">
<title>${escapeHtml(subject)}</title><style>${DARK}</style></head>
<body class="bg" style="margin:0;padding:0;background:${C.paper};-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all">${escapeHtml(preheader)}${"&#8199;&#847;".repeat(40)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="bg" style="background:${C.paper}"><tr><td align="center" style="padding:40px 16px;font-family:${FONT}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px">
<tr><td style="padding:0 4px 18px">${LOGO}</td></tr>
<tr><td class="card" style="background:${C.card};border:1px solid ${C.line};border-radius:16px;overflow:hidden">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td style="height:4px;line-height:4px;font-size:0;background:${C.orange};background-image:linear-gradient(90deg,${C.orange},#f7b267)">&nbsp;</td></tr>
<tr><td class="pad" style="padding:36px 36px 32px;font-family:${FONT}">
<h1 class="ink" style="margin:0 0 18px;font-size:22px;line-height:1.3;font-weight:600;letter-spacing:-0.02em;color:${C.ink}">${escapeHtml(c.title)}</h1>
${details}${c.lines.map(paragraph).join("\n")}
${highlights}${action}${note}
</td></tr></table></td></tr>
<tr><td class="muted" style="padding:20px 4px 0;font-family:${FONT};font-size:12px;line-height:1.6;color:${C.muted}">Dexlane, le stock, les annonces et les ventes de tes cartes au même endroit.${unsubscribe}</td></tr>
</table></td></tr></table>
</body></html>`;
}

/** La version texte : le même contenu ; le lien d'action est le premier lien du texte. */
function textBody(c: Content): string {
  return [
    c.title,
    ...(c.details?.length ? [c.details.map((d) => `${d.label} : ${d.value}`).join("\n")] : []),
    ...c.lines,
    ...(c.highlights?.length ? [c.highlights.map((h) => `${h.value} ${h.label}`).join(" · ")] : []),
    ...(c.action ? [`${c.action.label} : ${c.action.url}`] : []),
    ...(c.note ? [c.note] : []),
    ...(c.unsubscribe ? [`Ne plus recevoir cet e-mail : ${c.unsubscribe}`] : []),
  ].join("\n\n");
}

/** Un e-mail du gabarit commun, en HTML et en texte. */
function compose(to: string, subject: string, content: Content): Mail {
  return { to, subject, text: textBody(content), html: htmlBody(subject, content) };
}

export const verificationMail = (to: string, url: string) =>
  compose(to, "Confirme ton adresse e-mail", {
    title: "Bienvenue sur Dexlane",
    preheader: "Un clic pour confirmer ton adresse et ouvrir ton compte.",
    lines: ["Plus qu'une étape : confirme ton adresse pour ouvrir ton compte. Tu pourras ensuite relier eBay et ajouter tes premières cartes."],
    action: { label: "Confirmer mon adresse", url },
    note: "Le lien est valable 24 heures. Si tu n'es pas à l'origine de cette inscription, ignore ce message.",
  });

export const alreadyRegisteredMail = (to: string, loginUrl: string) =>
  compose(to, "Tu as déjà un compte Dexlane", {
    title: "Tu as déjà un compte",
    lines: ["Quelqu'un vient de s'inscrire avec cette adresse, mais elle a déjà un compte Dexlane.", "Si c'est toi, connecte-toi. Mot de passe oublié ? Tu peux le réinitialiser depuis la page de connexion."],
    action: { label: "Se connecter", url: loginUrl },
    note: "Si ce n'est pas toi, ignore ce message : ton compte n'a pas changé.",
  });

export const passwordResetMail = (to: string, url: string) =>
  compose(to, "Réinitialise ton mot de passe", {
    title: "Nouveau mot de passe",
    lines: ["Tu as demandé à changer ton mot de passe Dexlane. Choisis-en un nouveau avec le bouton ci-dessous."],
    action: { label: "Choisir un nouveau mot de passe", url },
    note: "Le lien est valable 1 heure. Si tu n'as rien demandé, ignore ce message : ton mot de passe n'a pas changé.",
  });

export const invitationMail = (to: string, inviter: string, url: string) =>
  compose(to, "Tu es invité sur Dexlane", {
    title: "Tu es invité sur Dexlane",
    lines: [`${inviter} t'invite à rejoindre son compte Dexlane : son stock, ses annonces et ses ventes.`],
    action: { label: "Rejoindre le compte", url },
    note: "Le lien est valable 7 jours. Si tu ne connais pas cette personne, ignore ce message.",
  });

export const supportMail = (to: string, input: { from: string; subject: string; message: string; plan: string | null; priority: boolean }) =>
  compose(to, `${input.priority ? "[PRIORITAIRE] " : ""}Support Dexlane : ${input.subject}`, {
    title: input.subject,
    preheader: `${input.priority ? "Prioritaire · " : ""}${input.from}`,
    details: [
      { label: "De", value: input.from },
      ...(input.plan ? [{ label: "Forfait", value: input.plan }] : []),
      ...(input.priority ? [{ label: "Priorité", value: "Support prioritaire" }] : []),
    ],
    lines: input.message.split(/\n{2,}/),
  });

/** Le récap du mois (ou de l'année) est prêt : ses deux chiffres, un lien vers la page, un lien de désinscription. */
export const recapMail = (to: string, input: { period: string; cardsSold: number; timeSavedMinutes: number; url: string; unsubscribe: string }) => {
  const hours = Math.floor(input.timeSavedMinutes / 60);
  const minutes = input.timeSavedMinutes % 60;
  const saved = hours > 0 ? `${hours} h ${String(minutes).padStart(2, "0")}` : `${minutes} min`;
  const plural = input.cardsSold > 1 ? "s" : "";
  return {
    ...compose(to, `Ton récap ${input.period} est prêt`, {
      title: `Ton récap ${input.period}`,
      preheader: `${input.cardsSold} carte${plural} vendue${plural}, environ ${saved} gagnées.`,
      lines: ["Voici ce que Dexlane a fait pour toi. Le détail et une image à partager t'attendent sur la page du récap."],
      highlights: [
        { value: String(input.cardsSold), label: `carte${plural} vendue${plural}` },
        { value: saved, label: "de temps gagné" },
      ],
      action: { label: "Voir mon récap", url: input.url },
      note: "Tu reçois cet e-mail parce que le récap mensuel est activé dans tes notifications.",
      unsubscribe: input.unsubscribe,
    }),
    headers: { "List-Unsubscribe": `<${input.unsubscribe}>` },
  };
};

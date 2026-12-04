/**
 * Mise en page commune des e-mails (#145, #156) : « Dexlane » en texte en haut, une carte, un seul bouton d'action, pas
 * d'image. Tableaux et styles en ligne pour Gmail et Outlook ; le mode sombre là où le client le prend en charge. Chaque
 * e-mail a aussi sa version texte brut, avec le même contenu.
 */

/** Ce que dit un e-mail ; la mise en page ajoute la signature et le pied de page. */
export interface Body {
  /** Texte d'aperçu de la boîte de réception ; par défaut, le premier paragraphe. */
  preheader?: string;
  /** Titre en tête de la carte ; par défaut, l'objet. */
  heading?: string;
  paragraphs: string[];
  /** Libellés et valeurs, avant le texte (demande au support, évolution des conditions). */
  details?: { label: string; value: string }[];
  /** Une liste (publications en échec, commandes à préparer). */
  items?: { label: string; detail?: string }[];
  /** Encadré bien visible, en HTML comme en texte brut (date limite, avertissement). */
  callout?: string;
  /** Quelques chiffres mis en avant (récap). */
  highlights?: { value: string; label: string }[];
  /** L'unique bouton, et son lien en clair dessous. */
  action?: { label: string; url: string };
  /** Une précision en bas de la carte. */
  note?: string;
}

export interface Frame {
  /** Signature sous le texte : « L'équipe Dexlane », ou celle des e-mails produit. */
  signature: string | null;
  /** Pied de page : la phrase des e-mails obligatoires, ou les liens de désinscription. */
  footer: { kind: "mandatory"; text: string } | { kind: "optional"; unsubscribe: { label: string; url: string }; manage: { label: string; url: string } };
  /** Ligne de l'éditeur (raison sociale, adresse) ; null : aucune. */
  publisher: string | null;
  brand: string;
  buttonFallback: string;
  lang: string;
}

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/* Les couleurs du site (apps/web/app/globals.css) : papier chaud, encre, et l'orange du logo pour seul accent. */
const C = { paper: "#f6f4f0", card: "#ffffff", line: "#ebe7e1", ink: "#1d1a17", text: "#3b3631", muted: "#77706a", orange: "#f18a1f", soft: "#fdf3e6", box: "#faf8f5", link: "#b45a0c", callout: "#fff6ea", calloutLine: "#f3c48a" };
const FONT = `-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif`;
const DARK = `@media (prefers-color-scheme: dark) {
  .bg { background: #161412 !important; }
  .card { background: #1f1c19 !important; border-color: #2e2a26 !important; }
  .ink { color: #f3f1ed !important; }
  .text { color: #d9d4cd !important; }
  .muted { color: #a39c94 !important; }
  .box { background: #26221f !important; border-color: #2e2a26 !important; }
  .hl { background: #2e2419 !important; }
  .callout { background: #33261a !important; border-color: #7a5326 !important; color: #f7d9b5 !important; }
  .rule { border-color: #2e2a26 !important; }
  .btn { background: #f18a1f !important; color: #1d1a17 !important; }
  .link { color: #f7a34a !important; }
}
@media (max-width: 520px) { .pad { padding: 28px 22px !important; } }`;

const paragraph = (l: string) => `<p class="text" style="margin:0 0 16px;font-size:15px;line-height:1.65;color:${C.text}">${escapeHtml(l).replace(/\n/g, "<br>")}</p>`;

export function renderHtml(subject: string, body: Body, frame: Frame): string {
  const preheader = body.preheader ?? body.paragraphs[0] ?? "";
  const details = body.details?.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="box" style="margin:0 0 20px;background:${C.box};border:1px solid ${C.line};border-radius:12px">${body.details
        .map((d) => `<tr><td class="muted" style="padding:10px 0 10px 16px;font-size:13px;color:${C.muted};white-space:nowrap;vertical-align:top">${escapeHtml(d.label)}</td><td class="ink" style="padding:10px 16px;font-size:14px;color:${C.ink};word-break:break-word">${escapeHtml(d.value).replace(/\n/g, "<br>")}</td></tr>`)
        .join("")}</table>`
    : "";
  const items = body.items?.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="box" style="margin:0 0 20px;background:${C.box};border:1px solid ${C.line};border-radius:12px">${body.items
        .map((it, i) => `<tr><td class="${i > 0 ? "rule " : ""}text" style="padding:10px 16px;font-size:14px;line-height:1.5;color:${C.text};${i > 0 ? `border-top:1px solid ${C.line};` : ""}"><span class="ink" style="color:${C.ink};font-weight:600">${escapeHtml(it.label)}</span>${it.detail ? `<br><span class="muted" style="color:${C.muted};font-size:13px">${escapeHtml(it.detail)}</span>` : ""}</td></tr>`)
        .join("")}</table>`
    : "";
  const callout = body.callout
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 20px"><tr><td class="callout" style="background:${C.callout};border:1px solid ${C.calloutLine};border-radius:12px;padding:14px 16px;font-size:15px;line-height:1.55;font-weight:600;color:${C.ink}">${escapeHtml(body.callout)}</td></tr></table>`
    : "";
  const highlights = body.highlights?.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 20px"><tr>${body.highlights
        .map((h, i) => `<td width="${Math.floor(100 / body.highlights!.length)}%" style="padding:0 ${i < body.highlights!.length - 1 ? "6px" : "0"} 0 ${i > 0 ? "6px" : "0"}">
<div class="hl" style="background:${C.soft};border-radius:12px;padding:16px 18px">
<div class="ink" style="font-size:24px;font-weight:600;letter-spacing:-0.02em;color:${C.ink}">${escapeHtml(h.value)}</div>
<div class="muted" style="margin-top:2px;font-size:13px;color:${C.muted}">${escapeHtml(h.label)}</div></div></td>`)
        .join("")}</tr></table>`
    : "";
  const action = body.action
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 16px"><tr><td class="btn" style="border-radius:10px;background:${C.ink}">
<a class="btn" href="${escapeHtml(body.action.url)}" style="display:inline-block;padding:13px 22px;border-radius:10px;background:${C.ink};color:#ffffff;font-family:${FONT};font-size:15px;font-weight:600;text-decoration:none">${escapeHtml(body.action.label)}</a></td></tr></table>
<p class="muted" style="margin:0 0 4px;font-size:12px;line-height:1.6;color:${C.muted}">${escapeHtml(frame.buttonFallback)}</p>
<p style="margin:0;font-size:12px;line-height:1.6;word-break:break-all"><a href="${escapeHtml(body.action.url)}" class="link" style="color:${C.link};text-decoration:underline">${escapeHtml(body.action.url)}</a></p>`
    : "";
  const signature = frame.signature ? `<p class="text" style="margin:24px 0 0;font-size:15px;line-height:1.65;color:${C.text}">${escapeHtml(frame.signature)}</p>` : "";
  const note = body.note
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:28px"><tr><td class="rule muted" style="border-top:1px solid ${C.line};padding-top:20px;font-size:13px;line-height:1.6;color:${C.muted}">${escapeHtml(body.note)}</td></tr></table>`
    : "";
  const footerLine = frame.footer.kind === "mandatory"
    ? escapeHtml(frame.footer.text)
    : `<a href="${escapeHtml(frame.footer.unsubscribe.url)}" class="muted" style="color:${C.muted};text-decoration:underline">${escapeHtml(frame.footer.unsubscribe.label)}</a> · <a href="${escapeHtml(frame.footer.manage.url)}" class="muted" style="color:${C.muted};text-decoration:underline">${escapeHtml(frame.footer.manage.label)}</a>`;
  const publisher = frame.publisher ? `<br>${escapeHtml(frame.publisher)}` : "";
  return `<!doctype html>
<html lang="${frame.lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">
<title>${escapeHtml(subject)}</title><style>${DARK}</style></head>
<body class="bg" style="margin:0;padding:0;background:${C.paper};-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all">${escapeHtml(preheader)}${"&#8199;&#847;".repeat(40)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="bg" style="background:${C.paper}"><tr><td align="center" style="padding:40px 16px;font-family:${FONT}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px">
<tr><td class="ink" style="padding:0 4px 18px;font-family:${FONT};font-size:19px;font-weight:700;letter-spacing:-0.02em;color:${C.ink}">${escapeHtml(frame.brand)}</td></tr>
<tr><td class="card" style="background:${C.card};border:1px solid ${C.line};border-radius:16px;overflow:hidden">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td style="height:4px;line-height:4px;font-size:0;background:${C.orange}">&nbsp;</td></tr>
<tr><td class="pad" style="padding:36px 36px 32px;font-family:${FONT}">
<h1 class="ink" style="margin:0 0 18px;font-size:22px;line-height:1.3;font-weight:600;letter-spacing:-0.02em;color:${C.ink}">${escapeHtml(body.heading ?? subject)}</h1>
${details}${body.paragraphs.map(paragraph).join("\n")}
${items}${callout}${highlights}${action}${signature}${note}
</td></tr></table></td></tr>
<tr><td class="muted" style="padding:20px 4px 0;font-family:${FONT};font-size:12px;line-height:1.6;color:${C.muted}">${footerLine}${publisher}</td></tr>
</table></td></tr></table>
</body></html>`;
}

/** Le deux-points entre un libellé et sa valeur : détaché du mot en français, collé ailleurs, pleine largeur en japonais. */
export const colonOf = (lang: string) => (lang === "fr" ? " : " : lang === "ja" ? "：" : ": ");

/** La version texte brut : le même contenu, dans le même ordre ; le lien d'action en clair. */
export function renderText(subject: string, body: Body, frame: Frame): string {
  const blocks: string[] = [body.heading ?? subject];
  const colon = colonOf(frame.lang);
  if (body.details?.length) blocks.push(body.details.map((d) => `${d.label}${colon}${d.value}`).join("\n"));
  blocks.push(...body.paragraphs);
  if (body.items?.length) blocks.push(body.items.map((it) => `- ${it.label}${it.detail ? `${colon}${it.detail}` : ""}`).join("\n"));
  if (body.callout) {
    const rule = "=".repeat(Math.min(72, Math.max(20, body.callout.length)));
    blocks.push(`${rule}\n${body.callout}\n${rule}`);
  }
  if (body.highlights?.length) blocks.push(body.highlights.map((h) => `${h.value} ${h.label}`).join("\n"));
  if (body.action) blocks.push(`${body.action.label}${colon}${body.action.url}`);
  if (frame.signature) blocks.push(frame.signature);
  if (body.note) blocks.push(body.note);
  const footer = frame.footer.kind === "mandatory"
    ? frame.footer.text
    : `${frame.footer.unsubscribe.label}${colon}${frame.footer.unsubscribe.url}\n${frame.footer.manage.label}${colon}${frame.footer.manage.url}`;
  blocks.push(`--\n${footer}${frame.publisher ? `\n${frame.publisher}` : ""}`);
  return `${blocks.join("\n\n")}\n`;
}

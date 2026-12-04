import { INTERFACE_LOCALES, interfaceLocale } from "@dexlane/shared";
import { CATEGORIES, type CategoryId } from "./categories";
import { TEXTS as MESSAGES, type EmailLocale, type Messages } from "./i18n";
import { renderHtml, renderText, type Body, type Frame } from "./layout";
import { safeTimeZone } from "./time";

/** Langues des e-mails ; le français est la langue d'origine, et celle d'un destinataire dont la langue n'est pas connue. */
export type Locale = EmailLocale;
export const EMAIL_LOCALES = Object.keys(MESSAGES) as Locale[];
/** Région des dates, des nombres et des montants d'une langue ; l'anglais s'écrit à la britannique. */
const INTL = Object.fromEntries(INTERFACE_LOCALES.map((l) => [l.value, l.intl])) as Record<Locale, string>;
/**
 * La langue d'un e-mail d'après la langue enregistrée d'un utilisateur ; absente : null. Une langue de l'interface
 * dont les e-mails n'ont pas encore les textes (#225) les reçoit en anglais.
 */
export const emailLocale = (value: unknown): Locale | null => {
  const known = interfaceLocale(value);
  return known === null ? null : EMAIL_LOCALES.includes(known as Locale) ? (known as Locale) : "en";
};
/** Textes d'une langue. */
export const messages = (locale: string | null | undefined): Messages => MESSAGES[emailLocale(locale) ?? "fr"];

/** Remplace les `{variables}` d'un texte. Une variable absente reste visible, pour qu'un oubli se voie au test. */
export function fill(text: string, vars: Record<string, string | number> = {}): string {
  return text.replace(/\{([a-z0-9_]+)\}/g, (match, key: string) => (key in vars ? String(vars[key]) : match));
}

/** Ce qu'un modèle reçoit pour se mettre en forme : les textes de la langue, et de quoi écrire dates, montants, liens. */
export interface Helpers {
  m: Messages;
  locale: Locale;
  fill: typeof fill;
  /** « 30 novembre 2026 » (« 30 November 2026 »), dans le fuseau du destinataire. */
  date: (iso: string | Date) => string;
  /** « 14 h 05 » (« 14:05 »). */
  time: (iso: string | Date) => string;
  /** « novembre 2026 » (AAAA-MM ou date). */
  month: (period: string) => string;
  /** « 10,00 € » (« €10.00 ») ; `cents` en unités mineures de la devise, l'euro par défaut. */
  money: (cents: number, currency?: string) => string;
  /** « 1 234 » (« 1,234 »). */
  number: (n: number) => string;
  /** Une durée en minutes : « 45 min », « 2 h 05 ». */
  duration: (minutes: number) => string;
  /** Adresse absolue d'un chemin de l'application. */
  url: (path: string) => string;
}

export interface TemplateOutput {
  subject: string;
  body: Body;
}

export interface EmailTemplate<V extends object = Record<string, unknown>> {
  id: string;
  category: CategoryId;
  /** Part tout de suite, sans attendre la plage d'envoi (sécurité, connexion eBay perdue). */
  immediate?: boolean;
  /** Ce qui le déclenche, pour la page de prévisualisation. */
  trigger: string;
  render: (vars: V, h: Helpers) => TemplateOutput;
  /** Données fictives : prévisualisation et tests d'instantané. */
  sample: V;
}

/** Contexte d'un envoi : adresse du site, fuseau et langue du destinataire, lien de désinscription, signature. */
export interface RenderContext {
  baseUrl: string;
  timeZone?: string | null;
  locale?: Locale;
  /** Page de désinscription de la catégorie, lien signé (catégories désactivables). */
  unsubscribeUrl?: string;
  /** Adresse de la désinscription en un clic (POST, RFC 8058) ; par défaut la page. */
  oneClickUrl?: string;
  /** Signature des e-mails produit ; par défaut celle de l'équipe. */
  productSignature?: string | null;
  /** Ligne de l'éditeur sous chaque e-mail ; null : aucune. */
  publisher?: string | null;
}

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
  /** En-têtes de désinscription en un clic (RFC 8058), pour les catégories désactivables. */
  headers: Record<string, string>;
}

export function helpers(ctx: RenderContext): Helpers {
  const timeZone = safeTimeZone(ctx.timeZone);
  const locale = ctx.locale ?? "fr";
  const m = MESSAGES[locale];
  // L'anglais s'écrit à la britannique : « 30 November 2026 » et « 14:05 » se lisent sans ambiguïté partout.
  const intl = INTL[locale];
  const asDate = (v: string | Date) => (v instanceof Date ? v : new Date(v));
  const base = ctx.baseUrl.replace(/\/+$/, "");
  // L'espace fine insécable des nombres français devient une espace insécable, que tous les lecteurs d'e-mails affichent.
  const plain = (text: string) => text.replace(/\u202f/g, "\u00a0");
  return {
    m,
    locale,
    fill,
    date: (v) => {
      const text = new Intl.DateTimeFormat(intl, { day: "numeric", month: "long", year: "numeric", timeZone }).format(asDate(v));
      // « 1er décembre 2026 » : l'ordinal du premier jour du mois, comme on l'écrit en français.
      return locale === "fr" ? text.replace(/^1 /, "1er ") : text;
    },
    time: (v) => {
      const p = new Intl.DateTimeFormat(intl, { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).formatToParts(asDate(v));
      const get = (t: string) => p.find((x) => x.type === t)?.value ?? "00";
      return locale === "fr" ? `${Number(get("hour"))} h ${get("minute")}` : `${get("hour")}:${get("minute")}`;
    },
    month: (period) => new Intl.DateTimeFormat(intl, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${period.slice(0, 7)}-01T12:00:00Z`)),
    money: (cents, currency = "EUR") => {
      // Montant en unités mineures de sa devise : centimes d'euro, yens entiers (#219).
      const format = new Intl.NumberFormat(intl, { style: "currency", currency });
      return plain(format.format(cents / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2)));
    },
    number: (n) => plain(new Intl.NumberFormat(intl).format(n)),
    duration: (minutes) => {
      const hours = Math.floor(minutes / 60);
      if (hours === 0) return locale === "ja" ? `${minutes}分` : `${minutes} min`;
      const rest = String(minutes % 60).padStart(2, "0");
      return locale === "fr" ? `${hours} h ${rest}` : locale === "ja" ? `${hours}時間${rest}分` : `${hours} h ${rest} min`;
    },
    url: (path) => (/^https?:\/\//.test(path) ? path : `${base}${path.startsWith("/") ? "" : "/"}${path}`),
  };
}

/** Met un modèle en forme : objet, HTML, texte brut, en-têtes. */
export function renderTemplate<V extends object>(template: EmailTemplate<V>, vars: V, ctx: RenderContext): RenderedEmail {
  const h = helpers(ctx);
  const { subject, body } = template.render(vars, h);
  const category = CATEGORIES[template.category];
  const signature = template.category === "service" ? null
    : template.category === "product" ? (ctx.productSignature?.trim() || h.m.common.signatureTeam)
    : h.m.common.signatureTeam;
  const headers: Record<string, string> = {};
  let footer: Frame["footer"];
  if (category.mandatory || !ctx.unsubscribeUrl) {
    footer = { kind: "mandatory", text: template.category === "service" ? h.m.common.footerService : h.m.common.footerMandatory };
  } else {
    footer = {
      kind: "optional",
      unsubscribe: { label: h.m.common.unsubscribe, url: ctx.unsubscribeUrl },
      manage: { label: h.m.common.manage, url: h.url("/settings/notifications") },
    };
    headers["List-Unsubscribe"] = `<${ctx.oneClickUrl ?? ctx.unsubscribeUrl}>`;
    headers["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click";
  }
  const frame: Frame = { signature, footer, publisher: ctx.publisher?.trim() || null, brand: h.m.common.brand, buttonFallback: h.m.common.buttonFallback, lang: h.locale };
  return { subject, html: renderHtml(subject, body, frame), text: renderText(subject, body, frame), headers };
}

/** Déclare un modèle, avec ses variables typées. */
export const defineTemplate = <V extends object>(t: EmailTemplate<V>): EmailTemplate<V> => t;

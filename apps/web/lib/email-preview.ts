import "server-only";
import { EMAIL_LOCALES, allTemplates, emailLocale, getTemplate, renderTemplate, type RenderedEmail } from "@dexlane/email";
import { INTERFACE_LOCALES } from "@dexlane/shared";
import { SITE_URL } from "@/config/site";

/**
 * Prévisualisation des e-mails (#156) : chaque modèle avec ses données fictives. Réservée au développement : en
 * production, les pages répondent 404.
 */
export const previewEnabled = () => process.env.NODE_ENV !== "production";

/** Ligne d'éditeur montrée tant qu'elle n'est pas réglée (EMAIL_PUBLISHER), pour qu'on la voie manquer. */
const PUBLISHER_PLACEHOLDER = "[À COMPLÉTER : raison sociale, adresse]";

export function previewTemplates() {
  return allTemplates();
}

/** Les langues dans lesquelles les e-mails existent, avec leur nom. */
export const previewLanguages = () => INTERFACE_LOCALES.filter((l) => (EMAIL_LOCALES as string[]).includes(l.value));

/** `lang` : la langue de l'aperçu (`en`, `de`…) ; sinon le français. */
export function renderPreview(id: string, lang?: string | null): (RenderedEmail & { category: string; trigger: string }) | null {
  const template = getTemplate(id);
  if (!template) return null;
  const base = (process.env.DEXLANE_PUBLIC_URL ?? SITE_URL).replace(/\/+$/, "");
  const rendered = renderTemplate(template, template.sample, {
    baseUrl: base,
    timeZone: "Europe/Paris",
    locale: emailLocale(lang) ?? "fr",
    unsubscribeUrl: `${base}/email/unsubscribe?t=exemple`,
    oneClickUrl: `${base}/email/unsubscribe/one-click?t=exemple`,
    productSignature: process.env.EMAIL_PRODUCT_SIGNATURE?.trim() || null,
    publisher: process.env.EMAIL_PUBLISHER?.trim() || PUBLISHER_PLACEHOLDER,
  });
  return { ...rendered, category: template.category, trigger: template.trigger };
}

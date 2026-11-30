import "server-only";
import { allTemplates, getTemplate, renderTemplate, type RenderedEmail } from "@dexlane/email";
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

export function renderPreview(id: string): (RenderedEmail & { category: string; trigger: string }) | null {
  const template = getTemplate(id);
  if (!template) return null;
  const base = (process.env.DEXLANE_PUBLIC_URL ?? SITE_URL).replace(/\/+$/, "");
  const rendered = renderTemplate(template, template.sample, {
    baseUrl: base,
    timeZone: "Europe/Paris",
    unsubscribeUrl: `${base}/email/unsubscribe?t=exemple`,
    oneClickUrl: `${base}/email/unsubscribe/one-click?t=exemple`,
    productSignature: process.env.EMAIL_PRODUCT_SIGNATURE?.trim() || null,
    publisher: process.env.EMAIL_PUBLISHER?.trim() || PUBLISHER_PLACEHOLDER,
  });
  return { ...rendered, category: template.category, trigger: template.trigger };
}

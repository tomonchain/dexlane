import "server-only";
import type { Metadata } from "next";
import { EDITION } from "@/config/edition";
import { defaultIntl, translate } from "@/lib/i18n";
import { requestLocale } from "@/lib/request-locale";
import type { PageSeo } from "./content";

/**
 * Métadonnées d'un écran de compte, dans la langue de la requête : titre et description propres, adresse canonique,
 * image de partage s'il y en a une.
 */
export async function authMetadata(seo: PageSeo, path: string, opts: { noindex?: boolean } = {}): Promise<Metadata> {
  const { locale } = await requestLocale();
  const [title, description] = [translate(locale, seo.title), translate(locale, seo.description)];
  const images = EDITION.ogImage ? [EDITION.ogImage] : undefined;
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: path },
    robots: opts.noindex ? { index: false, follow: false } : { index: true, follow: true },
    openGraph: { type: "website", locale: defaultIntl(locale).replace("-", "_"), siteName: "Dexlane", url: path, title, description, images },
    twitter: { card: images ? "summary_large_image" : "summary", title, description, images: images?.map((i) => i.url) },
  };
}

/** Titre d'un écran de compte sans référencement (liens reçus par e-mail), dans la langue de la requête. */
export async function privateTitle(title: string): Promise<Metadata> {
  const { locale } = await requestLocale();
  return { title: `${translate(locale, title)} · Dexlane`, robots: { index: false, follow: false } };
}

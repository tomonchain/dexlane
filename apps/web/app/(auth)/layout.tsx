import { GeistMono } from "@/components/fonts";
import { GeistSans } from "geist/font/sans";
import { Analytics } from "@vercel/analytics/next";
import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { I18nProvider } from "@/components/i18n-provider";
import { ThemeProvider } from "@/components/theme-provider";
import { SITE_URL } from "@/config/site";
import { setRequestLocale } from "@/lib/i18n";
import { requestLocale } from "@/lib/request-locale";
import "../globals.css";

/**
 * Layout racine des écrans de compte du site (inscription, vérification de l'adresse, mot de passe oublié) : sans
 * l'en-tête ni le pied de page marketing, chaque page se pose dans AuthLayout. Sans session ; la langue est celle de
 * l'appareil (cookie posé par le choix de la langue, sinon la langue du navigateur), comme dans l'application : ces
 * écrans sont donc rendus à la demande (#217). La connexion, elle, vit dans l'application (app/(app)/login).
 */
export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  applicationName: "Dexlane",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fbfaf8" },
    { media: "(prefers-color-scheme: dark)", color: "#0f0e0d" },
  ],
};

export default async function AuthRootLayout({ children }: { children: ReactNode }) {
  const { locale, intl, timeZone, currency, country } = await requestLocale();
  setRequestLocale(locale, intl, { timeZone, currency, country });
  return (
    // suppressHydrationWarning : la classe de thème est posée avant l'hydratation par next-themes.
    <html lang={locale} className={`${GeistSans.variable} ${GeistMono.variable}`} suppressHydrationWarning>
      <body>
        <I18nProvider locale={locale} intl={intl} timeZone={timeZone} currency={currency} country={country}>
          <ThemeProvider>
            <main>{children}</main>
          </ThemeProvider>
        </I18nProvider>
        <Analytics />
      </body>
    </html>
  );
}

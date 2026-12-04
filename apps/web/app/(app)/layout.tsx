import { GeistMono } from "@/components/fonts";
import { GeistSans } from "geist/font/sans";
import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import type { ReactNode } from "react";
import { Toaster } from "sonner";
import { AppShell } from "@/components/app-shell";
import { I18nProvider, LocaleSync } from "@/components/i18n-provider";
import { ThemeProvider } from "@/components/theme-provider";
import { setRequestLocale } from "@/lib/i18n";
import { requestLocale } from "@/lib/request-locale";
import { hasSessionCookie } from "@/lib/session";
import "../globals.css";

export async function generateMetadata(): Promise<Metadata> {
  const { locale } = await requestLocale();
  return {
    title: { default: "dexlane", template: "%s · dexlane" },
    description: locale === "en" ? "Pokémon card stock and trading" : "Stock et négoce de cartes Pokémon",
    robots: { index: false, follow: false },
    appleWebApp: { capable: true, title: "dexlane", statusBarStyle: "default" },
  };
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fbfaf8" },
    { media: "(prefers-color-scheme: dark)", color: "#0f0e0d" },
  ],
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // La racine du site est publique pour un visiteur, et l'accueil de l'application pour le propriétaire connecté.
  const signedIn = hasSessionCookie(await cookies());
  const { locale, intl, timeZone, currency, country } = await requestLocale();
  // Les composants serveur de cette requête (squelettes de chargement) traduisent dans sa langue.
  setRequestLocale(locale, intl, { timeZone, currency, country });
  return (
    // suppressHydrationWarning : la classe de thème est posée avant l'hydratation par next-themes.
    <html lang={locale} className={`${GeistSans.variable} ${GeistMono.variable}`} suppressHydrationWarning>
      <body>
        <I18nProvider locale={locale} intl={intl} timeZone={timeZone} currency={currency} country={country}>
          {/* La langue suit la personne : l'appareil et le compte s'accordent à l'ouverture (#217). */}
          {signedIn && <LocaleSync />}
          <ThemeProvider>
            <AppShell signedIn={signedIn}>{children}</AppShell>
            <Toaster position="top-center" richColors closeButton toastOptions={{ className: "font-sans" }} />
          </ThemeProvider>
        </I18nProvider>
      </body>
    </html>
  );
}

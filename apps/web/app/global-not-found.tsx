import { GeistMono } from "@/components/fonts";
import { GeistSans } from "geist/font/sans";
import type { Metadata } from "next";
import Link from "next/link";
import { Logo } from "@/components/brand";
import { AUTH } from "@/components/auth/content";
import { ThemeProvider } from "@/components/theme-provider";
import { translate } from "@/lib/i18n";
import { requestLocale } from "@/lib/request-locale";
import "./globals.css";

/**
 * Page 404 de toute l'instance (les adresses qui ne correspondent à aucune route). L'application et les écrans de
 * compte ont chacun leur layout racine : Next la rend sans layout, d'où l'import des styles et des polices ici.
 */
export async function generateMetadata(): Promise<Metadata> {
  const { locale } = await requestLocale();
  return { title: { absolute: translate(locale, AUTH.titles.notFound) }, robots: { index: false, follow: false } };
}

export default async function GlobalNotFound() {
  const { locale } = await requestLocale();
  return (
    <html lang={locale} className={`${GeistSans.variable} ${GeistMono.variable}`} suppressHydrationWarning>
      <body>
        <ThemeProvider>
          <main className="mx-auto grid min-h-dvh max-w-xl content-center justify-items-start gap-6 px-5 py-16">
            <Logo />
            <p className="font-mono text-sm text-muted-foreground">404</p>
            <h1 className="text-[2rem] leading-[1.06] font-[450] tracking-[-0.035em] text-balance">{translate(locale, AUTH.titles.notFound)}</h1>
            <Link href="/" className="border-b border-foreground/40 pb-0.5 text-[15px] font-medium outline-none hover:border-foreground focus-visible:border-foreground">
              {translate(locale, "Accueil")}
            </Link>
          </main>
        </ThemeProvider>
      </body>
    </html>
  );
}

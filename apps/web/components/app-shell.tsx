"use client";

import { CalendarClock, ChartColumn, CircleUserRound, House, LayoutGrid, Package, Receipt, Search, Settings, ShoppingBasket, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import { setMobileCornerSlot, setTopBannerSlot } from "@/lib/page-actions";
import { cn } from "@/lib/utils";
import { CommandMenu } from "./command-menu";
import { AchievementNotifier } from "./insights/notifier";
import { MORE_PATHS, MoreSheet } from "./more-menu";
import { ThemeSwitch } from "./theme";
import { useBetaFilter } from "@/components/beta";
import { ServiceNotice } from "@/components/service-notice";
import { EmailNotice } from "@/components/email-notice";
import { UserAvatar, useMyAvatar } from "./user-avatar";

/**
 * Les destinations. Tout le reste se trouve dans le parcours (ajout, fiche d'une carte) ou dans Réglages. Une entrée
 * `beta` (fonctionnalité en test, #97) n'apparaît qu'aux comptes en accès anticipé.
 */
const NAV: { href: string; label: string; short?: string; icon: LucideIcon; match: string[]; beta?: string }[] = [
  { href: "/", label: "Accueil", icon: House, match: [] },
  { href: "/stock", label: "Stock", icon: Package, match: ["/stock", "/inventory"] },
  { href: "/listings", label: "Mises en ligne", icon: CalendarClock, match: ["/listings"] },
  { href: "/buying", label: "Achats", icon: ShoppingBasket, match: ["/buying"], beta: "buying" },
  { href: "/sales", label: "Ventes", icon: Receipt, match: ["/sales"] },
  { href: "/stats", label: "Statistiques", short: "Stats", icon: ChartColumn, match: ["/stats"] },
  { href: "/settings", label: "Réglages", icon: Settings, match: ["/settings", "/pricing", "/locations", "/catalog", "/account", "/lots", "/join"] },
];
/**
 * Sur téléphone, quatre onglets et « Plus » (achats, statistiques, réglages et le reste) ; la recherche est en haut
 * à droite, avec le bouton rond « + » d'ajout de cartes sur l'accueil et le stock.
 */
const MOBILE_NAV = ["/", "/stock", "/listings", "/sales"].map((href) => NAV.find((n) => n.href === href)!);
const NO_SHELL = ["/login", "/welcome"];
const isCurrent = (pathname: string, item: (typeof NAV)[number]) =>
  item.href === "/" ? pathname === "/" : item.match.some((m) => pathname.startsWith(m));

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <span className="relative flex size-6 items-center justify-center" aria-hidden>
        <span className="absolute h-[18px] w-[13px] -translate-x-[3px] -rotate-12 rounded-[3px] bg-foreground/15" />
        <span className="absolute h-[18px] w-[13px] translate-x-[2px] rotate-6 rounded-[3px] bg-brand" />
      </span>
      <span className="text-base font-semibold tracking-tight">dexlane</span>
    </span>
  );
}

/**
 * Barre d'onglets qui se fait discrète, comme dans les applis de réseaux sociaux : réduite (icônes seules, plus petite)
 * quand on descend, en grand quand on remonte, en haut de page ou à chaque changement d'écran. L'état est aussi posé sur
 * <html> (data-nav-compact) pour que les barres d'action fixées au-dessus d'elle la suivent.
 */
function useCompactOnScroll(pathname: string): boolean {
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    setCompact(false);
    let last = window.scrollY;
    let frame = 0;
    const desktop = window.matchMedia("(min-width: 64rem)"); // la barre latérale ne change pas
    const onScroll = () => {
      if (desktop.matches) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const y = window.scrollY;
        if (y < 64) setCompact(false);
        else if (y > last + 6) setCompact(true);
        else if (y < last - 6) setCompact(false);
        last = y;
      });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
    };
  }, [pathname]);
  useEffect(() => {
    document.documentElement.toggleAttribute("data-nav-compact", compact);
  }, [compact]);
  return compact;
}

export function AppShell({ children, signedIn }: { children: ReactNode; signedIn: boolean }) {
  // L'accueil est servi à « / » quand une session est ouverte (proxy.ts) : « /home » et « / » sont le même écran.
  const rawPathname = usePathname();
  const pathname = rawPathname === "/home" ? "/" : rawPathname;
  const [searching, setSearching] = useState(false);

  const router = useRouter();
  // Sans session, la racine est la page de présentation publique : pas de navigation d'application autour.
  const bare = NO_SHELL.includes(pathname) || (pathname === "/" && !signedIn);
  const navCompact = useCompactOnScroll(pathname);
  const [more, setMore] = useState(false);
  // La photo de profil remplace l'icône du compte (#189).
  const avatar = useMyAvatar(!bare); // sans session, rien à lire
  const visible = useBetaFilter(!bare); // sans session, rien à lire

  // Première utilisation : tant que l'assistant de démarrage n'a pas été terminé ou passé, il s'ouvre de lui-même. Sauf
  // sur une invitation : la personne qui vient de créer son compte pour rejoindre une équipe ne configure pas le sien.
  const joining = pathname === "/join";
  useEffect(() => {
    if (bare || joining) return;
    let cancelled = false;
    api.appSettings()
      .then((s) => {
        if (cancelled) return;
        if (!s.onboardingDone) router.replace("/welcome");
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [bare, joining, router]);

  if (bare) return <main className="min-h-dvh">{children}</main>;

  return (
    <>
      {/* Barre latérale (ordinateur) */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-56 flex-col border-r bg-sidebar lg:flex print:!hidden">
        <Link href="/" className="flex h-14 items-center px-4 outline-none"><Logo /></Link>
        <div className="grid gap-2 px-3">
          <button
            type="button"
            onClick={() => setSearching(true)}
            className="flex h-9 w-full items-center gap-3 rounded-md px-2.5 text-sm text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/30"
          >
            <Search className="size-[18px]" aria-hidden />
            <span className="flex-1 text-left">{t("Rechercher")}</span>
            <kbd className="font-mono text-[11px] text-muted-foreground/80">⌘K</kbd>
          </button>
        </div>
        <nav className="flex-1 space-y-0.5 overflow-y-auto px-3 py-3" aria-label={t("Navigation principale")}>
          {NAV.filter(visible).map((item) => {
            const current = isCurrent(pathname, item);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={current ? "page" : undefined}
                className={cn(
                  "flex h-9 items-center gap-3 rounded-md px-2.5 text-sm font-medium text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/30",
                  current && "bg-accent text-foreground",
                )}
              >
                <item.icon className="size-[18px]" aria-hidden />
                {t(item.label)}
              </Link>
            );
          })}
        </nav>
        <div className="flex items-center justify-between gap-2 border-t p-3">
          <ThemeSwitch />
          <Link
            href="/account"
            aria-label={t("Compte")}
            className="flex size-8 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/30"
          >
            <UserAvatar src={avatar} className="size-6" fallback={<CircleUserRound className="size-[18px]" aria-hidden />} />
          </Link>
        </div>
      </aside>

      {/* Bandeau d'une page en test (#278) : en haut, sur toute la largeur du contenu. Le coin du téléphone (recherche,
          ajout) se place en dessous, puisqu'il suit le bloc suivant. */}
      <div ref={setTopBannerSlot} className="sticky top-0 z-30 empty:hidden lg:ml-56 print:hidden" data-testid="top-banner" />
      <div className="relative lg:pl-56 print:!pl-0">
        {/*
          Sur téléphone, pas de barre d'en-tête : la page commence directement par son titre, et la recherche et les
          réglages tiennent en deux icônes en haut à droite (le titre des pages leur laisse la place).
        */}
        <div className="absolute top-[calc(env(safe-area-inset-top)+0.625rem)] right-2 z-20 flex items-center gap-1 lg:hidden print:hidden" data-testid="mobile-corner">
          <button type="button" onClick={() => setSearching(true)} aria-label={t("Rechercher")} className="flex size-10 items-center justify-center rounded-full text-muted-foreground outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/30">
            <Search className="size-5" aria-hidden />
          </button>
          <div ref={setMobileCornerSlot} className="contents" />
        </div>
        <main className="mx-auto w-full max-w-[92rem] px-4 pt-[calc(env(safe-area-inset-top)+1rem)] pb-nav lg:px-8 lg:pt-6 lg:pb-10 print:!m-0 print:!max-w-none print:!p-0"><ServiceNotice /><EmailNotice />{children}</main>
      </div>

      {/*
        Onglets (téléphone) : une barre flottante, détachée des bords et translucide. Quand on fait défiler vers le bas,
        elle se réduit (icônes seules, plus petite) pour laisser la place au contenu, et reprend sa taille dès qu'on remonte.
      */}
      <nav
        className={cn(
          "fixed inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-30 mx-auto grid grid-cols-5 items-center rounded-full border border-border/70 bg-background/80 shadow-[0_8px_30px_-6px_rgb(0_0_0/0.18)] backdrop-blur-xl backdrop-saturate-150 motion-safe:transition-all motion-safe:duration-300 motion-safe:ease-out lg:hidden print:hidden",
          navCompact ? "h-12 max-w-64 px-1" : "h-16 max-w-md px-1.5",
        )}
        aria-label={t("Navigation principale")}
        data-testid="mobile-nav"
        data-compact={navCompact || undefined}
      >
        {MOBILE_NAV.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              aria-current={isCurrent(pathname, item) ? "page" : undefined}
              className={cn(
                "group flex h-full flex-col items-center justify-center text-[10px] font-medium text-muted-foreground outline-none aria-[current=page]:text-foreground",
                !navCompact && "gap-0.5",
              )}
            >
              <span className={cn(
                "flex items-center justify-center rounded-full transition-all duration-300 motion-reduce:transition-none group-hover:bg-accent/70 group-focus-visible:ring-[3px] group-focus-visible:ring-ring/30 group-aria-[current=page]:bg-accent",
                navCompact ? "h-8 w-10" : "h-7 w-12",
              )}>
                <item.icon className={cn("transition-all duration-300 motion-reduce:transition-none group-aria-[current=page]:stroke-[2.25]", navCompact ? "size-[18px]" : "size-5")} aria-hidden />
              </span>
              <span className={cn("overflow-hidden leading-none transition-all duration-300 motion-reduce:transition-none", navCompact ? "max-h-0 opacity-0" : "max-h-4 opacity-100")}>{t(item.short ?? item.label)}</span>
            </Link>
        ))}
        <button
          type="button"
          onClick={() => setMore(true)}
          aria-haspopup="dialog"
          aria-expanded={more}
          aria-current={!more && MORE_PATHS.some((p) => pathname.startsWith(p)) ? "page" : undefined}
          className={cn(
            "group flex h-full flex-col items-center justify-center text-[10px] font-medium text-muted-foreground outline-none aria-[current=page]:text-foreground aria-expanded:text-foreground",
            !navCompact && "gap-0.5",
          )}
          data-testid="more-button"
        >
          <span className={cn(
            "flex items-center justify-center rounded-full transition-all duration-300 motion-reduce:transition-none group-hover:bg-accent/70 group-focus-visible:ring-[3px] group-focus-visible:ring-ring/30 group-aria-[current=page]:bg-accent group-aria-expanded:bg-accent",
            navCompact ? "h-8 w-10" : "h-7 w-12",
          )}>
            <LayoutGrid className={cn("transition-all duration-300 motion-reduce:transition-none group-aria-[current=page]:stroke-[2.25]", navCompact ? "size-[18px]" : "size-5")} aria-hidden />
          </span>
          <span className={cn("overflow-hidden leading-none transition-all duration-300 motion-reduce:transition-none", navCompact ? "max-h-0 opacity-0" : "max-h-4 opacity-100")}>{t("Plus")}</span>
        </button>
      </nav>
      <MoreSheet open={more} onClose={() => setMore(false)} />

      <CommandMenu open={searching} onOpenChange={setSearching} />
      <AchievementNotifier />
    </>
  );
}

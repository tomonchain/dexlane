"use client";

import { Boxes, History, Layers, PackageOpen, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export type StockCategory = "cards" | "positions" | "supplies" | "movements";

const TABS: { value: StockCategory; label: string; icon: LucideIcon; href: string }[] = [
  { value: "cards", label: "Cartes", icon: Layers, href: "/stock" },
  { value: "positions", label: "Positions", icon: Boxes, href: "/stock?section=positions" },
  { value: "supplies", label: "Fournitures", icon: PackageOpen, href: "/stock?section=supplies" },
  { value: "movements", label: "Mouvements", icon: History, href: "/stock?section=movements" },
];

export const stockCategory = (value: string | null): StockCategory =>
  value === "positions" || value === "supplies" || value === "movements" ? value : "cards";

/**
 * Les rubriques du stock : les cartes à vendre, leurs positions physiques (une carte ou un lot à un emplacement, #188),
 * les fournitures d'expédition, et le journal de tout ce qui entre et sort.
 * Des onglets soulignés, pour ne pas les confondre avec les filtres en segments de chaque rubrique.
 */
export function StockTabs({ current, badges }: { current: StockCategory; badges?: Partial<Record<StockCategory, number>> }) {
  return (
    <nav aria-label={t("Rubriques du stock")} className="-mt-1 flex border-b" data-testid="stock-tabs">
      {TABS.map((tab) => {
        const active = tab.value === current;
        const badge = badges?.[tab.value];
        return (
          <Link
            key={tab.value}
            href={tab.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "-mb-px flex h-10 flex-1 items-center justify-center gap-1.5 border-b-2 border-transparent px-1.5 text-[13px] font-medium whitespace-nowrap text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/30 sm:flex-none sm:px-4 sm:text-sm",
              active && "border-foreground text-foreground",
            )}
          >
            {/* Quatre rubriques sur un téléphone : le nom seul, l'icône à partir d'une largeur de tablette. */}
            <tab.icon className="size-4 max-sm:hidden" aria-hidden />
            {t(tab.label)}
            {badge !== undefined && badge > 0 && (
              <span className="tabular rounded-full bg-warning-soft px-1.5 text-[11px] font-semibold text-warning" aria-label={t("{n} à commander", { n: badge })}>{badge}</span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}

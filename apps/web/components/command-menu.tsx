"use client";

import { Command } from "cmdk";
import { Archive, BookOpen, Boxes, ChartColumn, CreditCard, House, Images, Layers, LifeBuoy, Megaphone, Package, Receipt, ScanLine, Search, Settings, Tags, ShoppingBasket, Users, type LucideIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { Dialog } from "radix-ui";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { positionSubtitle, positionTitle } from "@/lib/format";
import { t } from "@/lib/i18n";
import type { Position } from "@/lib/types";
import { Code, Spinner } from "./ui/misc";
import { EDITION } from "@/config/edition";
import { useBetaFilter } from "./beta";

/** Les pages qu'on peut ouvrir ; une page `beta` (fonctionnalité en test, #97) n'est proposée qu'en accès anticipé. */
export const PAGES: readonly { href: string; label: string; hint: string; icon: LucideIcon; beta?: string }[] = [
  { href: "/", label: "Accueil", hint: "Ce qu'il y a à faire aujourd'hui", icon: House },
  { href: "/stock", label: "Stock", hint: "Toutes les cartes à vendre : prix, annonce, statut", icon: Package },
  { href: "/add", label: "Ajouter une carte", hint: "Photo ou recherche, puis entrée en stock", icon: ScanLine },
  { href: "/scanner/batch", label: "Ajouter un lot d'images", hint: "Importer les images d'un scanner à défilement", icon: Images },
  { href: "/bulk", label: "Ajouter du vrac", hint: "Enregistrer un lot agrégé", icon: Layers },
  { href: "/buying", label: "Achats", hint: "Cartes suivies, prix cibles, bonnes affaires", icon: ShoppingBasket, beta: "buying" },
  { href: "/sales", label: "Ventes", hint: "Vendre, préparer, remettre", icon: Receipt },
  { href: "/settings/shipping", label: "Frais d'envoi", hint: "Affranchissement, sleeve, top-loader, enveloppe", icon: Receipt },
  { href: "/stats", label: "Statistiques", hint: "Ce qui se vend, valeur du stock, variations de cote", icon: ChartColumn },
  { href: "/listings", label: "Mises en ligne", hint: "Planning de publication sur eBay et CardTrader", icon: Megaphone },
  { href: "/stock?section=positions", label: "Positions", hint: "Chaque position physique, par code et emplacement", icon: Boxes },
  { href: "/pricing", label: "Règles de prix", hint: "File de revue et règles de calcul", icon: Tags },
  { href: "/settings/listing", label: "Modèle d'annonce et photos", hint: "Titre, description, fond des photos, image de fin", icon: Megaphone },
  { href: "/settings/channels", label: "Canaux de vente", hint: "eBay, CardTrader : simulation ou réel", icon: Megaphone },
  { href: "/locations", label: "Emplacements", hint: "Boîtes, classeurs et lots d'acquisition", icon: Archive },
  { href: "/catalog", label: "Catalogue", hint: "Séries importées", icon: BookOpen },
  { href: "/lots", label: "Lots de vente", hint: "Des cartes vendues ensemble, en une seule annonce", icon: Package },
  { href: "/settings/team", label: "Équipe", hint: "Inviter les personnes qui travaillent avec toi", icon: Users },
  { href: "/settings/support", label: "Support", hint: "Une question, un bug, une idée : écrire au support", icon: LifeBuoy },
  { href: "/settings", label: "Réglages", hint: "Prix, annonces, emplacements, catalogue, compte", icon: Settings },
];

const item =
  "flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 text-sm outline-none data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground";

/** Palette de commandes (⌘K / Ctrl+K) : aller à une page ou retrouver une position par nom ou SKU. */
export function CommandMenu({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Position[]>([]);
  const [searching, setSearching] = useState(false);
  const visible = useBetaFilter();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onOpenChange]);

  useEffect(() => {
    if (!open) setQuery("");
  }, [open]);

  const q = query.trim();
  useEffect(() => {
    if (q.length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }
    let current = true;
    setSearching(true);
    const timer = setTimeout(() => {
      api.inventory({ q, limit: 6, lifecycle: "ALL" })
        .then((r) => current && setResults(r.items))
        .catch(() => current && setResults([]))
        .finally(() => current && setSearching(false));
    }, 200);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [q]);

  const go = (href: string) => {
    onOpenChange(false);
    router.push(href);
  };
  // Les pages de l'édition (son forfait…) s'y ajoutent (#140).
  const pages = [...PAGES.filter(visible), ...EDITION.settingsLinks.map((l) => ({ ...l, icon: CreditCard }))].filter((p) => !q || `${p.label} ${p.hint} ${t(p.label)} ${t(p.hint)}`.toLowerCase().includes(q.toLowerCase()));

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed top-[12dvh] left-1/2 z-50 w-[min(36rem,calc(100vw-1.5rem))] -translate-x-1/2 overflow-hidden rounded-2xl border bg-popover text-popover-foreground shadow-2xl outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95"
        >
          <Dialog.Title className="sr-only">{t("Recherche")}</Dialog.Title>
          <Command shouldFilter={false} label={t("Recherche")}>
            <div className="flex items-center gap-2.5 border-b px-4">
              {searching ? <Spinner /> : <Search className="size-4 text-muted-foreground" aria-hidden />}
              <Command.Input
                value={query}
                onValueChange={setQuery}
                placeholder={t("Nom de carte, SKU, page…")}
                className="h-13 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground/70 md:text-sm"
              />
              <kbd className="hidden rounded border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground sm:block">{t("Échap")}</kbd>
            </div>
            <Command.List className="max-h-[55dvh] overflow-y-auto p-2">
              <Command.Empty className="px-3 py-8 text-center text-sm text-muted-foreground">
                {searching ? t("Recherche…") : t("Aucun résultat.")}
              </Command.Empty>
              {results.length > 0 && (
                <Command.Group heading={t("Inventaire")} className="[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-muted-foreground [&_[cmdk-group-heading]]:uppercase">
                  {results.map((p) => (
                    <Command.Item key={p.id} value={p.id} onSelect={() => go(`/inventory/${p.unitSku}`)} className={item}>
                      <Package className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{positionTitle(p)}</span>
                        <span className="block truncate text-xs text-muted-foreground">{positionSubtitle(p)}</span>
                      </span>
                      <span className="grid justify-items-end gap-0.5 text-xs text-muted-foreground">
                        <Code>{p.unitSku}</Code>
                        <Code>{p.locationCode}</Code>
                      </span>
                    </Command.Item>
                  ))}
                </Command.Group>
              )}
              {pages.length > 0 && (
                <Command.Group heading={t("Aller à")} className="[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-muted-foreground [&_[cmdk-group-heading]]:uppercase">
                  {pages.map((p) => (
                    <Command.Item key={p.href} value={p.href} onSelect={() => go(p.href)} className={item}>
                      <p.icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                      <span className="font-medium">{t(p.label)}</span>
                      <span className="truncate text-xs text-muted-foreground">{t(p.hint)}</span>
                    </Command.Item>
                  ))}
                </Command.Group>
              )}
            </Command.List>
          </Command>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

"use client";

import { betaFeature } from "@dexlane/shared";
import { Construction, FlaskConical } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import { useTopBannerSlot } from "@/lib/page-actions";

/*
 * Fonctionnalités en test (#97) : `<Beta feature="id">` ne montre son contenu qu'aux comptes en accès anticipé, tant
 * que la fonctionnalité figure dans BETA_FEATURES (@dexlane/shared). Lancée pour tous, elle en sort et s'affiche partout.
 */

let access: Promise<boolean> | null = null;
/**
 * L'accès anticipé du compte, lu une fois par chargement de page. `enabled` à false (pas de session, écran de connexion) :
 * rien n'est lu, l'API renverrait vers la connexion.
 */
export function useBetaAccess(enabled = true): boolean | null {
  const [beta, setBeta] = useState<boolean | null>(null);
  useEffect(() => {
    if (!enabled) return;
    access ??= api.account().then((a) => a.beta).catch(() => false);
    void access.then(setBeta);
  }, [enabled]);
  return enabled ? beta : null;
}

/**
 * Si le compte voit une fonctionnalité : toujours une fois lancée pour tous (hors de BETA_FEATURES), sinon selon son accès
 * anticipé ; null tant que celui-ci n'est pas lu. Sans fonctionnalité (`undefined`), toujours.
 */
export function useBetaFeature(feature: string | undefined): boolean | null {
  const beta = useBetaAccess();
  if (!feature || !betaFeature(feature)) return true;
  return beta;
}

/** Filtre d'une liste d'entrées (navigation, recherche) : celles d'une fonctionnalité en test (`beta`) n'apparaissent qu'aux comptes en accès anticipé. */
export function useBetaFilter(enabled = true): (item: { beta?: string }) => boolean {
  const beta = useBetaAccess(enabled);
  return (item) => !item.beta || !betaFeature(item.beta) || beta === true;
}

export function BetaBadge() {
  return <Badge variant="warning" title={t("Fonctionnalité en test, ouverte en accès anticipé")}><FlaskConical /> {t("En test")}</Badge>;
}

export function Beta({ feature, children }: { feature: string; children: ReactNode }) {
  return useBetaFeature(feature) ? <>{children}</> : null;
}

/** Rayures de chantier, jaune et noir. */
const STRIPES = "repeating-linear-gradient(-45deg, #facc15 0 10px, #171717 10px 20px)";

/**
 * Bandeau d'une page en test (#278) : collé en haut de l'écran, sur toute la largeur du contenu, au visuel de chantier.
 * Tant que la fonctionnalité figure dans BETA_FEATURES ; lancée pour tous, il disparaît de lui-même.
 */
export function BetaBanner({ feature }: { feature: string }) {
  const slot = useTopBannerSlot();
  const def = betaFeature(feature);
  if (!slot || !def) return null;
  return createPortal(
    <div role="note" data-testid="beta-banner" className="pt-[env(safe-area-inset-top)] shadow-sm" style={{ backgroundColor: "#facc15" }}>
      <div aria-hidden className="h-1.5" style={{ background: STRIPES }} />
      <p className="flex items-center justify-center gap-2 px-4 py-1.5 text-center text-[13px] leading-tight font-semibold text-neutral-900">
        <Construction className="size-4 shrink-0" aria-hidden />
        <span>{t("{feature} : en chantier, pour test only", { feature: t(def.name) })}</span>
      </p>
      <div aria-hidden className="h-1.5" style={{ background: STRIPES }} />
    </div>,
    slot,
  );
}

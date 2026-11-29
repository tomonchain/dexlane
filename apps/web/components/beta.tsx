"use client";

import { betaFeature } from "@dexlane/shared";
import { FlaskConical } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";

/*
 * Fonctionnalités en test (#97) : `<Beta feature="id">` ne montre son contenu qu'aux comptes en accès anticipé, tant
 * que la fonctionnalité figure dans BETA_FEATURES (@dexlane/shared). Lancée pour tous, elle en sort et s'affiche partout.
 */

let access: Promise<boolean> | null = null;
/** L'accès anticipé du compte, lu une fois par chargement de page. */
export function useBetaAccess(): boolean | null {
  const [beta, setBeta] = useState<boolean | null>(null);
  useEffect(() => {
    access ??= api.account().then((a) => a.beta).catch(() => false);
    void access.then(setBeta);
  }, []);
  return beta;
}

export function BetaBadge() {
  return <Badge variant="warning" title={t("Fonctionnalité en test, ouverte en accès anticipé")}><FlaskConical /> {t("En test")}</Badge>;
}

export function Beta({ feature, children }: { feature: string; children: ReactNode }) {
  const beta = useBetaAccess();
  if (!betaFeature(feature)) return <>{children}</>;
  return beta ? <>{children}</> : null;
}

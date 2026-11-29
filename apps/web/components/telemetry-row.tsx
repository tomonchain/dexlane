"use client";

import { ChartNoAxesColumn, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";

/** Dans Réglages, pour l'administrateur : ce que l'installation envoie comme statistiques anonymes (#131). */
export function TelemetryRow() {
  const [admin, setAdmin] = useState(false);
  useEffect(() => {
    api.account().then((a) => setAdmin(a.role === "admin")).catch(() => undefined);
  }, []);
  if (!admin) return null;
  return (
    <Link href="/settings/telemetry" className="flex items-center gap-3 px-4 py-3 outline-none transition-colors hover:bg-accent/60 focus-visible:bg-accent" data-testid="telemetry-row">
      <ChartNoAxesColumn className="size-4 text-muted-foreground" aria-hidden />
      <span className="grid flex-1">
        <span className="text-sm font-medium">{t("Statistiques anonymes")}</span>
        <span className="text-[13px] text-muted-foreground">{t("Ce que l'installation envoie chaque jour pour améliorer Dexlane, et comment le couper")}</span>
      </span>
      <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
    </Link>
  );
}

"use client";

import { ChartNoAxesColumn, ChevronRight, KeyRound, Server, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { EDITION } from "@/config/edition";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";

function Row({ href, icon: Icon, label, hint, testId }: { href: string; icon: LucideIcon; label: string; hint: string; testId: string }) {
  return (
    <Link href={href} className="flex items-center gap-3 px-4 py-3 outline-none transition-colors hover:bg-accent/60 focus-visible:bg-accent" data-testid={testId}>
      <Icon className="size-4 text-muted-foreground" aria-hidden />
      <span className="grid flex-1">
        <span className="text-sm font-medium">{label}</span>
        <span className="text-[13px] text-muted-foreground">{hint}</span>
      </span>
      <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
    </Link>
  );
}

/**
 * Dans Réglages, pour l'administrateur de l'installation : ses réglages communs (#132) et ses statistiques anonymes
 * (#131). Quand l'édition a sa propre administration, les réglages communs s'y font.
 */
export function InstanceRows() {
  const [admin, setAdmin] = useState(false);
  useEffect(() => {
    api.account().then((a) => setAdmin(a.role === "admin")).catch(() => undefined);
  }, []);
  if (!admin) return null;
  return (
    <>
      {!EDITION.admin && (
        <>
          <Row href="/settings/installation" icon={Server} testId="installation-row" label={t("Installation")}
            hint={t("Bandeau d'annonce pour tous, accès anticipé aux fonctionnalités en test")} />
          <Row href="/settings/keys" icon={KeyRound} testId="keys-row" label={t("Clés d'API")}
            hint={t("Anthropic, eBay, e-mails, transporteurs : saisies ici, sans redéployer")} />
        </>
      )}
      <Row href="/settings/telemetry" icon={ChartNoAxesColumn} testId="telemetry-row" label={t("Statistiques anonymes")}
        hint={t("Ce que l'installation envoie chaque jour pour améliorer Dexlane, et comment le couper")} />
    </>
  );
}

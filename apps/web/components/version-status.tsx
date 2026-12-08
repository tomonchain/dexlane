"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import type { VersionStatus } from "@/lib/release";

const VERSION = process.env.NEXT_PUBLIC_APP_VERSION;
const COMMIT = process.env.NEXT_PUBLIC_APP_COMMIT;

/**
 * La version qui tourne (route `/version`, #293), et pour l'administrateur seulement, si elle est la dernière publiée :
 * un vendeur d'un service hébergé n'a rien à faire d'une mise à jour en cours de déploiement.
 */
export function useVersionStatus(): { status: VersionStatus | null; admin: boolean } {
  const [status, setStatus] = useState<VersionStatus | null>(null);
  const [admin, setAdmin] = useState(false);
  useEffect(() => {
    fetch("/version").then((r) => (r.ok ? r.json() : null)).then(setStatus).catch(() => undefined);
    api.account().then((a) => setAdmin(a.role === "admin")).catch(() => undefined);
  }, []);
  return { status, admin };
}

/** « À jour » ou « v0.16.0 publiée, pas encore en ligne ici » ; rien si on ne sait pas. */
export function UpdateBadge({ status }: { status: VersionStatus | null }) {
  if (!status?.latest || status.behind === null) return null;
  if (!status.behind) return <Badge variant="success" data-testid="update-status">{t("À jour")}</Badge>;
  return (
    <a href={status.latest.url} target="_blank" rel="noopener noreferrer" data-testid="update-status">
      <Badge variant="warning">{t("v{version} publiée, pas encore en ligne ici", { version: status.latest.version })}</Badge>
    </a>
  );
}

/** « dexlane v0.15.0 · abc1234 » (ou « dexlane.app v0.2.0 · cœur v0.15.0 · abc1234 ») : vers Réglages › Nouveautés. */
export function VersionLine({ status }: { status: VersionStatus | null }) {
  const version = status?.version ?? VERSION;
  const commit = status?.commit ?? COMMIT;
  if (!version) return null;
  const edition = status?.edition;
  return (
    <span>
      {edition?.version ? `${edition.name} v${edition.version} · ${t("cœur v{version}", { version })}` : `dexlane v${version}`}
      {commit && <span className="font-mono"> · {commit}</span>}
    </span>
  );
}

/** Bas de Réglages : la version, qui ouvre le journal des versions. */
export function VersionFooter() {
  const { status, admin } = useVersionStatus();
  if (!VERSION && !status?.version) return null;
  return (
    <div className="flex flex-wrap items-center justify-center gap-2 px-1 text-xs text-muted-foreground" data-testid="version-footer">
      <Link href="/settings/changelog" className="hover:text-foreground hover:underline" title={t("Nouveautés")}>
        <VersionLine status={status} />
      </Link>
      {admin && <UpdateBadge status={status} />}
    </div>
  );
}

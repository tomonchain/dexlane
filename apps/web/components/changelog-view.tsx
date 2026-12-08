"use client";

import { ExternalLink } from "lucide-react";
import { useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { BackLink, Page, PageHeader } from "@/components/ui/misc";
import { SegmentedTabs } from "@/components/ui/tabs";
import { UpdateBadge, useVersionStatus, VersionLine } from "@/components/version-status";
import { formatDay } from "@/lib/format";
import { t } from "@/lib/i18n";

export interface ChangelogLog {
  kind: "core" | "edition";
  name: string | null;
  version: string | null;
  /** Versions publiées, la plus récente d'abord ; `html` : rendu côté serveur depuis le Markdown du dépôt. */
  releases: { version: string; date: string | null; html: string; url: string | null }[];
}

/** Réglages › Nouveautés (#293) : un journal, ou deux en onglets (l'édition, puis le cœur). */
export function ChangelogView({ logs }: { logs: ChangelogLog[] }) {
  const [kind, setKind] = useState(logs[0]?.kind ?? "core");
  const { status, admin } = useVersionStatus();
  const log = logs.find((l) => l.kind === kind) ?? logs[0];
  const label = (l: ChangelogLog) => (l.kind === "edition" ? l.name ?? "" : logs.length > 1 ? t("Cœur open source") : "dexlane");
  return (
    <Page width="narrow" className="mx-auto w-full">
      <PageHeader
        back={<BackLink href="/settings">{t("Réglages")}</BackLink>}
        title={t("Nouveautés")}
        description={t("Ce qui change d'une version à l'autre.")}
        meta={<><VersionLine status={status} />{admin && <UpdateBadge status={status} />}</>}
        testId="changelog-title"
      />
      {logs.length > 1 && (
        <SegmentedTabs label={t("Journaux des versions")} value={kind} onChange={setKind} tabs={logs.map((l) => ({ value: l.kind, label: label(l) }))} />
      )}
      {log && log.releases.length === 0 && <p className="text-sm text-muted-foreground">{t("Aucune version publiée.")}</p>}
      {log?.releases.map((r) => (
        <Card key={r.version} data-testid="changelog-release">
          <CardContent className="grid gap-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-lg font-semibold tracking-tight">
                {label(log)} v{r.version}
                {r.date && <span className="ml-2 text-sm font-normal text-muted-foreground">{formatDay(r.date)}</span>}
              </h2>
              {r.url && (
                <a href={r.url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground hover:underline">
                  {t("Voir sur GitHub")} <ExternalLink className="size-3" aria-hidden />
                </a>
              )}
            </div>
            <div className="guide-prose text-[15px] leading-relaxed" dangerouslySetInnerHTML={{ __html: r.html }} />
          </CardContent>
        </Card>
      ))}
    </Page>
  );
}

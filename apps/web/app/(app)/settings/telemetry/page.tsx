"use client";

import { useEffect, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardTitle } from "@/components/ui/card";
import { BackLink, Loading, Page, PageHeader } from "@/components/ui/misc";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { t } from "@/lib/i18n";
import type { TelemetryInfo } from "@/lib/types";

/**
 * Réglages › Statistiques anonymes (#131), pour l'administrateur : si l'installation envoie son rapport quotidien, où,
 * quand pour la dernière fois, et son contenu exact.
 */
export default function TelemetryPage() {
  const [info, setInfo] = useState<TelemetryInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.telemetry().then(setInfo).catch((e: Error) => setError(e.message));
  }, []);

  return (
    <Page width="narrow" className="mx-auto w-full">
      <PageHeader
        back={<BackLink href="/settings">Réglages</BackLink>}
        title={t("Statistiques anonymes")}
        description={t("Une fois par jour, l'installation envoie à dexlane.app des chiffres anonymes : volumes et réglages utilisés, en nombre de comptes. Ils servent à savoir quoi améliorer. Jamais de nom, d'adresse, de carte précise ni de montant.")}
      />
      {error && <Alert variant="destructive">{error}</Alert>}
      {!info ? !error && <Loading /> : (
        <>
          <Card>
            <CardContent className="grid gap-3" data-testid="telemetry-status">
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle>{t("Envoi quotidien")}</CardTitle>
                {info.self
                  ? <Badge variant="outline">{t("Non envoyé : c'est le service lui-même")}</Badge>
                  : info.enabled
                    ? <Badge variant="success">{t("Actif")}</Badge>
                    : <Badge variant="outline">{t("Coupé")}</Badge>}
              </div>
              <CardDescription>
                {info.enabled
                  ? t("Pour le couper, poser DEXLANE_TELEMETRY=off dans l'environnement du serveur, puis redéployer.")
                  : t("Coupé par DEXLANE_TELEMETRY=off : rien n'est envoyé.")}
              </CardDescription>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[13px]">
                <dt className="text-muted-foreground">{t("Destination")}</dt>
                <dd className="truncate font-mono">{info.endpoint}</dd>
                <dt className="text-muted-foreground">{t("Identifiant de l'installation")}</dt>
                <dd className="truncate font-mono">{info.instanceId}</dd>
                <dt className="text-muted-foreground">{t("Dernier envoi")}</dt>
                <dd>{info.lastSentAt ? formatDateTime(info.lastSentAt) : t("jamais")}</dd>
                {info.lastStatus && info.lastStatus !== "sent" && info.lastTryAt && (
                  <>
                    <dt className="text-muted-foreground">{t("Dernier essai")}</dt>
                    <dd>{t("{date} : échec ({status})", { date: formatDateTime(info.lastTryAt), status: info.lastStatus })}</dd>
                  </>
                )}
              </dl>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="grid gap-2">
              <CardTitle>{t("Contenu du rapport")}</CardTitle>
              <CardDescription>{t("Le rapport tel qu'il partirait maintenant, mot pour mot.")}</CardDescription>
              <pre className="max-h-[60dvh] overflow-auto rounded-md border bg-muted/40 p-3 font-mono text-xs" data-testid="telemetry-report">
                {JSON.stringify(info.report, null, 2)}
              </pre>
            </CardContent>
          </Card>
        </>
      )}
    </Page>
  );
}

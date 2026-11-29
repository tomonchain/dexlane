"use client";

import { KeyRound, Save, Trash2 } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardTitle } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { BackLink, Loading, Page, PageHeader, Spinner } from "@/components/ui/misc";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { t } from "@/lib/i18n";
import type { InstanceSecret, InstanceSecrets } from "@/lib/types";

/** Une clé : d'où vient sa valeur, ses derniers caractères, et de quoi la remplacer ou la retirer. */
function SecretRow({ secret, onSaved }: { secret: InstanceSecret; onSaved: (s: InstanceSecrets) => void }) {
  const [value, setValue] = useState(secret.kind === "choice" ? (secret.preview ?? "") : "");
  const [busy, setBusy] = useState(false);
  async function run(action: () => Promise<InstanceSecrets>, done: string) {
    setBusy(true);
    try {
      onSaved(await action());
      if (secret.kind !== "choice") setValue("");
      toast.success(done);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (value.trim()) void run(() => api.saveInstanceSecret(secret.name, value.trim()), t("{label} enregistrée", { label: secret.label }));
  };
  const status = secret.unreadable
    ? <Badge variant="warning">{t("Illisible, à ressaisir")}</Badge>
    : secret.source === "app" ? <Badge variant="success">{t("Saisie ici")}</Badge>
      : secret.source === "environment" ? <Badge variant="outline">{t("Variable d'environnement")}</Badge>
        : <Badge variant="outline">{t("Non posée")}</Badge>;
  return (
    <li className="grid gap-2 py-3" data-testid={`secret-${secret.name}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">{secret.label}</span>
        {status}
        {secret.preview && secret.kind === "secret" && <span className="font-mono text-xs text-muted-foreground">{secret.preview}</span>}
      </div>
      {secret.help && <p className="text-xs text-muted-foreground">{secret.help}</p>}
      <form className="flex flex-wrap items-center gap-2" onSubmit={save}>
        {secret.kind === "choice" ? (
          <Select value={value} onChange={(e) => setValue(e.target.value)} aria-label={secret.label} className="h-9 w-auto md:h-9">
            {!value && <option value="">—</option>}
            {secret.choices!.map((c) => <option key={c} value={c}>{c}</option>)}
          </Select>
        ) : (
          <Input type={secret.kind === "secret" ? "password" : "text"} value={value} onChange={(e) => setValue(e.target.value)} autoComplete="off" spellCheck={false}
            placeholder={secret.kind === "secret" ? (secret.source ? t("Nouvelle valeur") : t("Coller la clé")) : (secret.preview ?? "")}
            aria-label={secret.label} className="h-9 min-w-0 flex-1 basis-36 font-mono text-sm md:h-9" />
        )}
        <Button type="submit" size="sm" disabled={busy || !value.trim()}>{busy ? <Spinner /> : <Save />} {t("Enregistrer")}</Button>
        {secret.source === "app" || secret.unreadable ? (
          <Button type="button" size="sm" variant="ghost" disabled={busy}
            onClick={() => void run(() => api.removeInstanceSecret(secret.name), t("{label} retirée", { label: secret.label }))}>
            <Trash2 /> {t("Retirer")}
          </Button>
        ) : null}
      </form>
      {secret.updatedAt && (
        <p className="text-xs text-muted-foreground">{t("Modifiée le {date} par {who}", { date: formatDateTime(secret.updatedAt), who: (secret.updatedBy ?? "—").replace(/^admin:/, "") })}</p>
      )}
    </li>
  );
}

/**
 * Réglages › Clés d'API (#137), pour l'administrateur : les clés des services branchés, saisies ici plutôt que dans
 * l'hébergeur. Chiffrées en base, jamais réaffichées, appliquées sans redéployer.
 */
export default function KeysPage() {
  const [data, setData] = useState<InstanceSecrets | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.instanceSecrets().then(setData).catch((e: Error) => setError(e.message));
  }, []);
  const groups = data ? [...new Set(data.secrets.map((s) => s.group))] : [];
  return (
    <Page width="narrow" className="mx-auto w-full">
      <PageHeader
        back={<BackLink href="/settings">Réglages</BackLink>}
        title={t("Clés d'API")}
        description={t("Les clés des services branchés. Une clé saisie ici remplace la variable d'environnement du même nom et s'applique en moins d'une minute, sans redéployer ; retirée, la variable reprend.")}
      />
      {error && <Alert variant="destructive">{error}</Alert>}
      {!data ? !error && <Loading /> : (
        <>
          <Alert variant="info">
            <KeyRound />
            <span>
              {t("Chiffrées en base, jamais réaffichées : seuls leurs derniers caractères le sont.")}{" "}
              {data.encryption === "dedicated"
                ? t("Clé de chiffrement : DEXLANE_SECRETS_KEY.")
                : t("Clé de chiffrement : dérivée du jeton d'installation. Changer ce jeton rend les clés illisibles ; poser DEXLANE_SECRETS_KEY l'évite.")}
            </span>
          </Alert>
          {groups.map((group) => (
            <Card key={group}>
              <CardContent className="grid gap-1">
                <CardTitle>{t(group)}</CardTitle>
                <CardDescription className="sr-only">{t(group)}</CardDescription>
                <ul className="divide-y">
                  {data.secrets.filter((s) => s.group === group).map((s) => <SecretRow key={s.name} secret={s} onSaved={setData} />)}
                </ul>
              </CardContent>
            </Card>
          ))}
        </>
      )}
    </Page>
  );
}

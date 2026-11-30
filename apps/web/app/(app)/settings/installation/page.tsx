"use client";

import { Megaphone, Trash2 } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardTitle } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { BackLink, Loading, Page, PageHeader, Spinner } from "@/components/ui/misc";
import { SwitchRow } from "@/components/ui/switch";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import type { InstanceSettings } from "@/lib/types";

/** « AAAA-MM-JJ » d'une date ISO, pour le champ de date ; fin de journée à l'enregistrement. */
const dayOf = (iso: string | null) => (iso ? iso.slice(0, 10) : "");
const endOfDay = (day: string) => (day ? new Date(`${day}T23:59:59`).toISOString() : null);

/**
 * Réglages › Installation (#132), pour l'administrateur : le bandeau d'annonce affiché à tous les utilisateurs,
 * l'accès anticipé aux fonctionnalités en test pour toute l'installation, et l'e-mail qui annonce une évolution des
 * conditions (#156).
 */
export default function InstallationPage() {
  const [settings, setSettings] = useState<InstanceSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [level, setLevel] = useState<"info" | "warning">("info");
  const [until, setUntil] = useState("");
  const [busy, setBusy] = useState(false);

  function apply(s: InstanceSettings) {
    setSettings(s);
    setMessage(s.notice?.message ?? "");
    setLevel(s.notice?.level ?? "info");
    setUntil(dayOf(s.notice?.until ?? null));
  }
  useEffect(() => {
    api.instanceSettings().then(apply).catch((e: Error) => setError(e.message));
  }, []);

  async function save(change: Parameters<typeof api.saveInstanceSettings>[0], done: string) {
    setBusy(true);
    try {
      apply(await api.saveInstanceSettings(change));
      toast.success(done);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const publish = (e: FormEvent) => {
    e.preventDefault();
    void save({ notice: { message: message.trim(), level, until: endOfDay(until) } }, t("Annonce publiée"));
  };

  return (
    <Page width="narrow" className="mx-auto w-full">
      <PageHeader
        back={<BackLink href="/settings">Réglages</BackLink>}
        title={t("Installation")}
        description={t("Réglages communs à tous les comptes de cette installation, appliqués sans redéployer.")}
      />
      {error && <Alert variant="destructive">{error}</Alert>}
      {!settings ? !error && <Loading /> : (
        <>
          <Card>
            <CardContent className="grid gap-3">
              <CardTitle>{t("Bandeau d'annonce")}</CardTitle>
              <CardDescription>{t("Un message en haut de l'application pour tous les utilisateurs connectés : maintenance, nouveauté. Chacun peut le fermer ; un nouveau message réapparaît.")}</CardDescription>
              <form className="grid gap-3" onSubmit={publish} data-testid="notice-form">
                <Field label={t("Message")}>
                  <Textarea value={message} onChange={(e) => setMessage(e.target.value)} maxLength={280} rows={3} required />
                </Field>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label={t("Niveau")}>
                    <Select value={level} onChange={(e) => setLevel(e.target.value as "info" | "warning")}>
                      <option value="info">{t("Information")}</option>
                      <option value="warning">{t("Alerte")}</option>
                    </Select>
                  </Field>
                  <Field label={t("Jusqu'au (inclus)")} hint={t("Vide : jusqu'à ce qu'on le retire.")}>
                    <Input type="date" value={until} onChange={(e) => setUntil(e.target.value)} />
                  </Field>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button type="submit" disabled={busy || message.trim() === ""}>{busy ? <Spinner /> : <Megaphone />} {t("Publier l'annonce")}</Button>
                  {settings.notice && (
                    <Button type="button" variant="outline" disabled={busy} onClick={() => void save({ notice: null }, t("Annonce retirée"))}>
                      <Trash2 /> {t("Retirer")}
                    </Button>
                  )}
                </div>
              </form>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="grid gap-2">
              <CardTitle>{t("Accès anticipé")}</CardTitle>
              <CardDescription>{t("Les fonctionnalités en test, d'ordinaire ouvertes compte par compte (avantage du niveau 3).")}</CardDescription>
              <SwitchRow
                label={t("Ouvert à tous les comptes")}
                description={t("Tous les comptes voient les fonctionnalités en test, tant que ce réglage est actif.")}
                checked={settings.earlyAccess.all}
                disabled={busy}
                onCheckedChange={(all) => void save({ earlyAccess: { ...settings.earlyAccess, all } }, all ? t("Accès anticipé ouvert à tous") : t("Accès anticipé refermé"))}
              />
              <SwitchRow
                label={t("Ouvert d'office aux nouveaux comptes")}
                description={t("Chaque compte créé reçoit l'accès anticipé ; il le garde ensuite.")}
                checked={settings.earlyAccess.newAccounts}
                disabled={busy}
                onCheckedChange={(newAccounts) => void save({ earlyAccess: { ...settings.earlyAccess, newAccounts } }, t("Réglage enregistré"))}
              />
            </CardContent>
          </Card>
          <TermsChange />
        </>
      )}
    </Page>
  );
}

/** Préavis minimal d'une évolution des conditions ou des prix (packages/email/src/config.ts, à valider par un juriste). */
const NOTICE_DAYS = 30;

/**
 * Évolution des conditions d'utilisation ou des prix (#156) : un e-mail à chaque utilisateur, avec ce qui change, la
 * date d'effet (au moins 30 jours plus tard) et le droit de résilier sans frais d'ici là.
 */
function TermsChange() {
  const earliest = new Date(Date.now() + NOTICE_DAYS * 86_400_000).toISOString().slice(0, 10);
  const [kind, setKind] = useState<"terms" | "prices">("terms");
  const [changes, setChanges] = useState("");
  const [effectiveDate, setEffectiveDate] = useState(earliest);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!window.confirm(t("Envoyer cet e-mail à tous les utilisateurs ? Il ne se rattrape pas."))) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.announceTermsChange({ kind, changes, effectiveDate });
      toast.success(t("E-mail mis en file pour {n} utilisateurs.", { n: r.recipients }));
      setChanges("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card data-testid="terms-change">
      <CardContent>
        <form className="grid gap-4" onSubmit={submit}>
          <div className="grid gap-1">
            <CardTitle>{t("Prévenir d'une évolution des conditions")}</CardTitle>
            <CardDescription>
              {t("Un e-mail à chaque utilisateur, qu'il ne peut pas désactiver : ce qui change, la date d'effet, et la phrase « Si tu n'es pas d'accord, tu peux résilier sans frais avant cette date. » La date d'effet est au moins {n} jours plus tard.", { n: NOTICE_DAYS })}
            </CardDescription>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t("Ce qui évolue")}>
              <Select value={kind} onChange={(e) => setKind(e.target.value as "terms" | "prices")}>
                <option value="terms">{t("Les conditions d'utilisation")}</option>
                <option value="prices">{t("Les tarifs")}</option>
              </Select>
            </Field>
            <Field label={t("Date d'effet")}>
              <Input type="date" min={earliest} value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} required />
            </Field>
          </div>
          <Field label={t("Ce qui change")} hint={t("En quelques lignes simples ; un retour à la ligne reste un retour à la ligne.")}>
            <Textarea value={changes} onChange={(e) => setChanges(e.target.value)} rows={4} maxLength={4000} required />
          </Field>
          {error && <Alert variant="destructive">{error}</Alert>}
          <Button type="submit" variant="outline" disabled={busy || changes.trim().length < 10 || !effectiveDate} className="justify-self-start">
            {busy ? <Spinner /> : <Megaphone />} {t("Envoyer à tous les utilisateurs")}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

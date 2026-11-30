"use client";

import { Lock, MailWarning } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardTitle } from "@/components/ui/card";
import { Loading, Spinner } from "@/components/ui/misc";
import { SwitchRow } from "@/components/ui/switch";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import type { EmailPreferences } from "@/lib/types";

/** Catégories désactivables : libellé et ce qu'elles envoient. Peu d'e-mails, tous utiles (#156). */
const OPTIONAL: { key: keyof EmailPreferences["categories"]; label: string; hint: string }[] = [
  { key: "operations", label: "Fonctionnement", hint: "Quota du mois presque atteint ou atteint, publications planifiées en échec, import terminé." },
  { key: "product", label: "Démarrage et récaps", hint: "Les deux relances de démarrage, le récap du mois et de l'année." },
  { key: "digest", label: "Commandes à préparer", hint: "Chaque matin à 8 h, la liste des commandes à préparer, s'il y en a." },
  { key: "marketing", label: "Nouveautés de Dexlane", hint: "Je veux recevoir les nouveautés de Dexlane (un e-mail par mois au maximum)." },
];

/** Catégories obligatoires : pas de désinscription, avec la raison. */
const MANDATORY: Record<EmailPreferences["mandatory"][number], { label: string; hint: string }> = {
  security: { label: "Compte et sécurité", hint: "Confirmation d'adresse, mot de passe, connexion depuis un nouvel appareil : pour protéger ton compte." },
  billing: { label: "Facturation", hint: "Paiements, forfait, résiliation et renouvellement : ton forfait en dépend." },
  legal: { label: "Conditions et données", hint: "Évolution des conditions ou des prix, suppression et export de tes données : la loi nous oblige à te prévenir." },
  ebay: { label: "Connexion eBay", hint: "Quand Dexlane perd l'accès à ton compte eBay, tes annonces ne sont plus synchronisées." },
};

/** Réglages › Notifications, section E-mails : un interrupteur par catégorie désactivable, la liste des obligatoires. */
export function EmailPreferencesSection() {
  const [prefs, setPrefs] = useState<EmailPreferences | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.emailPreferences().then(setPrefs, (e: Error) => setError(e.message));
  }, []);

  async function run(action: () => Promise<EmailPreferences>, done?: string) {
    setBusy(true);
    setError(null);
    try {
      setPrefs(await action());
      if (done) toast.success(done);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!prefs) return error ? <Alert variant="destructive">{error}</Alert> : <Loading />;
  const optional = OPTIONAL.filter((c) => prefs.categories[c.key] !== undefined);

  return (
    <Card data-testid="email-preferences">
      <CardContent className="grid gap-4">
        <div className="grid gap-1">
          <CardTitle>{t("E-mails")}</CardTitle>
          <CardDescription>
            {t("Peu d'e-mails, tous utiles, envoyés à {email}. Les succès, les niveaux et ta réserve de cartes restent dans l'application.", { email: prefs.address.email })}
          </CardDescription>
        </div>
        {prefs.address.invalid && (
          <Alert variant="destructive" data-testid="email-invalid">
            <div className="grid gap-2">
              <span>{t("Ton adresse ne reçoit plus nos e-mails : le dernier envoi a été refusé par ta messagerie. Corrige-la dans Compte, ou dis-nous qu'elle remarche.")}</span>
              <Button variant="outline" size="sm" className="justify-self-start" disabled={busy} onClick={() => void run(() => api.retryEmailAddress(), t("C'est noté : les e-mails reprennent."))}>
                {busy ? <Spinner /> : <MailWarning />} {t("Mon adresse remarche")}
              </Button>
            </div>
          </Alert>
        )}
        {prefs.delivery === "log" && (
          <Alert>{t("Aucun service d'e-mail n'est configuré sur cette installation : les e-mails sont écrits dans les journaux du serveur.")}</Alert>
        )}
        <div className="grid gap-1">
          {optional.map((c) => (
            <SwitchRow key={c.key} label={t(c.label)} description={t(c.hint)} checked={prefs.categories[c.key] === true} disabled={busy}
              onCheckedChange={(value) => void run(() => api.saveEmailPreferences({ [c.key]: value }))} />
          ))}
        </div>
        <div className="grid gap-2 border-t pt-4">
          <p className="text-sm font-medium">{t("Toujours envoyés")}</p>
          <ul className="grid gap-2">
            {prefs.mandatory.map((id) => (
              <li key={id} className="flex items-start gap-2 text-sm">
                <Lock className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span><span className="font-medium">{t(MANDATORY[id].label)}</span> <span className="text-muted-foreground">· {t(MANDATORY[id].hint)}</span></span>
              </li>
            ))}
          </ul>
        </div>
      </CardContent>
    </Card>
  );
}

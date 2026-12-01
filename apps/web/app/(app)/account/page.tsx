"use client";

import { CircleUserRound, Download, ImagePlus, LogOut, Mail, ShieldCheck, Trash2, Undo2 } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { AccountInsights } from "@/components/insights/account-section";
import { PasswordInput } from "@/components/password-input";
import { ThemeSwitch } from "@/components/theme";
import { UserAvatar, setMyAvatar, useMyAvatar } from "@/components/user-avatar";
import { prepareAvatar } from "@/lib/image";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardTitle } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
import { BackLink, Page, PageHeader, Spinner } from "@/components/ui/misc";
import { Modal } from "@/components/ui/modal";
import { ApiError, api } from "@/lib/api";
import { clearCache } from "@/lib/cache";
import type { AccountSummary, DataExport } from "@/lib/types";
import { authMessage } from "@/lib/auth-messages";
import { switchLocale } from "@/components/i18n-provider";
import { LOCALES, getLocale, intlLocale, t } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export default function AccountPage() {
  return (
    <Page width="narrow" className="mx-auto w-full">
      <PageHeader back={<BackLink href="/settings">{t("Réglages")}</BackLink>} title={t("Compte")} description={t("Progression, démarrage et récaps ; accès à l'application et préférences de cet appareil.")} />
      <ProfilePhoto />
      <AccountInsights />
      <ChangeEmail />
      <ChangePassword />

      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-4">
          <div className="grid gap-1">
            <CardTitle>{t("Langue de l'interface")}</CardTitle>
            <CardDescription>{t("Français ou anglais. Propre à cet appareil ; les annonces gardent leur propre modèle.")}</CardDescription>
          </div>
          <div role="radiogroup" aria-label={t("Langue de l'interface")} className="inline-flex rounded-lg border bg-muted/60 p-0.5" data-testid="locale-switch">
            {LOCALES.map((l) => (
              <button
                key={l.value}
                type="button"
                role="radio"
                aria-checked={getLocale() === l.value}
                lang={l.value}
                onClick={() => getLocale() !== l.value && switchLocale(l.value)}
                className={cn("h-8 rounded-md px-3 text-sm font-medium text-muted-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/30", getLocale() === l.value && "bg-card text-foreground shadow-xs")}
              >
                {l.label}
              </button>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-4">
          <div className="grid gap-1">
            <CardTitle>{t("Apparence")}</CardTitle>
            <CardDescription>{t("Thème clair, sombre, ou celui du système. Propre à cet appareil.")}</CardDescription>
          </div>
          <ThemeSwitch />
        </CardContent>
      </Card>

      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-4">
          <div className="grid gap-1">
            <CardTitle>{t("Session")}</CardTitle>
            <CardDescription>{t("Une session dure 30 jours sur cet appareil. Changer le mot de passe ferme toutes les autres.")}</CardDescription>
          </div>
          <Button variant="destructive" onClick={() => void api.logout().then(() => window.location.assign("/login"))}>
            <LogOut /> {t("Se déconnecter")}
          </Button>
        </CardContent>
      </Card>

      <YourData />
    </Page>
  );
}

/**
 * Photo de profil (#189) : propre à la personne, pas à la boutique. Recadrée au carré et réduite dans le navigateur avant
 * l'envoi ; elle remplace l'icône du compte dans le menu et s'affiche à côté de son nom pour l'équipe.
 */
function ProfilePhoto() {
  const avatar = useMyAvatar();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<"upload" | "remove" | null>(null);

  async function upload(file: File) {
    setBusy("upload");
    try {
      const { avatar: url } = await api.setAvatar(await prepareAvatar(file));
      setMyAvatar(url);
      toast.success(t("Photo de profil enregistrée."));
    } catch (e) {
      toast.error(avatarError(e));
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    setBusy("remove");
    try {
      await api.removeAvatar();
      setMyAvatar(null);
      toast.success(t("Photo de profil retirée."));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card data-testid="profile-photo">
      <CardContent className="flex flex-wrap items-center gap-4">
        <span className="flex size-16 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <UserAvatar src={avatar} className="size-16" fallback={<CircleUserRound className="size-8" aria-hidden />} />
        </span>
        <div className="grid min-w-48 flex-1 gap-1">
          <CardTitle>{t("Photo de profil")}</CardTitle>
          <CardDescription>{t("Elle remplace l'icône du compte dans le menu, et ton équipe la voit à côté de ton adresse. Recadrée au carré sur son centre.")}</CardDescription>
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            ref={inputRef}
            type="file"
            accept="image/png,image/webp,image/jpeg"
            hidden
            data-testid="avatar-input"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void upload(file);
            }}
          />
          <Button variant="outline" disabled={busy !== null} onClick={() => inputRef.current?.click()} data-testid="avatar-upload">
            {busy === "upload" ? <Spinner /> : <ImagePlus />} {avatar ? t("Changer la photo") : t("Ajouter une photo")}
          </Button>
          {avatar && (
            <Button variant="ghost" disabled={busy !== null} onClick={() => void remove()} data-testid="avatar-remove">
              {busy === "remove" ? <Spinner /> : <Trash2 />} {t("Retirer")}
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

/** Message d'un envoi refusé, dans la langue de l'interface. */
function avatarError(e: unknown): string {
  if (e instanceof ApiError && e.code === "AVATAR_TOO_LARGE") return t("Photo trop lourde. Choisis une image plus petite.");
  if (e instanceof ApiError && e.code === "UNSUPPORTED_MEDIA_TYPE") return t("Format d'image non pris en charge. Choisis un JPEG, un PNG ou un WebP.");
  if (e instanceof ApiError && e.code === "PHOTO_STORAGE_UNAVAILABLE") return t("Aucun stockage de photos n'est configuré sur ce serveur.");
  return (e as Error).message;
}

const formatDate = (iso: string) => new Intl.DateTimeFormat(intlLocale(), { day: "numeric", month: "long", year: "numeric" }).format(new Date(iso));

/**
 * Droits RGPD : récupérer ses données (portabilité) et les effacer. L'export se prépare en arrière-plan et s'annonce par
 * e-mail ; la suppression du compte a lieu après un délai de grâce, annulable (#156).
 */
function YourData() {
  const [account, setAccount] = useState<AccountSummary | null>(null);
  const [exports, setExports] = useState<DataExport[] | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = () => {
    void api.account().then(setAccount, () => {});
    void api.dataExports().then((r) => setExports(r.exports), () => setExports([]));
  };
  useEffect(load, []);
  const installation = account?.installation ?? false;
  const owner = account?.isOwner ?? true;
  const pending = exports?.some((e) => e.status === "pending") ?? false;
  const ready = exports?.filter((e) => e.status === "ready") ?? [];

  async function requestExport() {
    setBusy(true);
    try {
      await api.requestDataExport();
      toast.success(t("Export demandé : tu recevras un e-mail dès qu'il est prêt."));
      load();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function cancelDeletion() {
    setBusy(true);
    try {
      await api.cancelAccountDeletion();
      toast.success(t("Suppression annulée : ton compte reste ouvert."));
      load();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card data-testid="your-data" id="export">
      <CardContent className="grid gap-4">
        <div className="grid gap-1">
          <CardTitle>{t("Tes données")}</CardTitle>
          <CardDescription>
            {t("Récupère tout ce que Dexlane garde pour ton compte (stock, annonces, ventes, réglages, journaux), dans un fichier JSON. Les mots de passe et les jetons n'y figurent pas. L'export se prépare en quelques minutes ; un e-mail te prévient, et il reste téléchargeable 7 jours.")}
          </CardDescription>
        </div>
        {account?.deletionScheduledFor && (
          <Alert variant="destructive" data-testid="deletion-scheduled">
            <div className="grid gap-2">
              <span>{t("Ton compte sera supprimé le {date}. D'ici là, tu peux annuler.", { date: formatDate(account.deletionScheduledFor) })}</span>
              <Button variant="outline" size="sm" className="justify-self-start" disabled={busy} onClick={() => void cancelDeletion()} data-testid="cancel-deletion">
                {busy ? <Spinner /> : <Undo2 />} {t("Annuler la suppression")}
              </Button>
            </div>
          </Alert>
        )}
        {ready.length > 0 && (
          <ul className="grid gap-2" data-testid="exports">
            {ready.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm">
                <span>{t("Export du {date}", { date: formatDate(e.createdAt) })} <span className="text-muted-foreground">· {t("disponible jusqu'au {date}", { date: formatDate(e.expiresAt!) })}</span></span>
                <Button variant="outline" size="sm" asChild>
                  <a href={`/api/account/exports/${e.id}`} download data-testid="download-export"><Download /> {t("Télécharger")}</a>
                </Button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={busy || pending || !exports} onClick={() => void requestExport()} data-testid="export-data">
            {pending ? <Spinner /> : <Download />} {pending ? t("Export en préparation…") : t("Préparer un export")}
          </Button>
          <Button variant="destructive" disabled={!account || installation || !!account.deletionScheduledFor} onClick={() => setDeleting(true)} data-testid="delete-account">
            <Trash2 /> {owner ? t("Supprimer le compte") : t("Quitter et supprimer mon accès")}
          </Button>
        </div>
        {installation && <p className="text-sm text-muted-foreground">{t("Le compte d'installation, celui du serveur, ne se supprime pas depuis l'application.")}</p>}
      </CardContent>
      {deleting && account && <DeleteAccount owner={owner} members={account.members} onClose={() => setDeleting(false)} onScheduled={() => { setDeleting(false); load(); }} />}
    </Card>
  );
}

function DeleteAccount({ owner, members, onClose, onScheduled }: { owner: boolean; members: number; onClose: () => void; onScheduled: () => void }) {
  const [password, setPassword] = useState("");
  const [word, setWord] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await api.deleteAccount(password);
      if (result.deleted === "scheduled") {
        toast.success(t("Suppression prévue : un e-mail te le confirme."));
        onScheduled();
        return;
      }
      clearCache();
      window.location.assign("/");
    } catch (err) {
      setError(err instanceof ApiError && err.code === "WRONG_PASSWORD" ? t("Mot de passe incorrect.") : authMessage(err));
      setBusy(false);
    }
  }

  return (
    <Modal
      title={owner ? t("Supprimer le compte") : t("Quitter et supprimer mon accès")}
      description={
        owner
          ? members > 1
            ? t("Dans 7 jours, tout est effacé pour de bon : stock, annonces, ventes, photos, réglages, journaux, l'accès à ton compte eBay, ainsi que les accès des {n} membres de l'équipe. D'ici là, tu peux annuler. Tes annonces déjà en ligne sur les places de marché n'en sont pas retirées.", { n: members })
            : t("Dans 7 jours, tout est effacé pour de bon : stock, annonces, ventes, photos, réglages, journaux et l'accès à ton compte eBay. D'ici là, tu peux annuler. Tes annonces déjà en ligne sur les places de marché n'en sont pas retirées.")
          : t("Ton accès est supprimé et tes sessions fermées. Le compte de l'équipe et ses données restent.")
      }
      onClose={onClose}
    >
      <form className="grid gap-4" onSubmit={submit} data-testid="delete-account-form">
        {owner && <Alert variant="destructive">{t("Pense à exporter tes données d'abord : une fois faite, la suppression est définitive.")}</Alert>}
        <Field label={t("Mot de passe")}>
          <PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        </Field>
        <Field label={t("Tape SUPPRIMER pour confirmer")}>
          <Input value={word} onChange={(e) => setWord(e.target.value)} autoComplete="off" spellCheck={false} data-testid="delete-confirm" />
        </Field>
        {error && <Alert variant="destructive">{error}</Alert>}
        <Button type="submit" variant="destructive" disabled={busy || !password || word.trim() !== "SUPPRIMER"}>
          {busy ? <Spinner /> : <Trash2 />} {owner ? t("Supprimer le compte dans 7 jours") : t("Supprimer mon accès")}
        </Button>
      </form>
    </Modal>
  );
}

/**
 * Changer d'adresse (#156) : un lien de confirmation part à la nouvelle adresse (24 heures) ; l'ancienne est prévenue et
 * peut bloquer le changement (7 jours).
 */
function ChangeEmail() {
  const [account, setAccount] = useState<AccountSummary | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  useEffect(() => {
    void api.account().then(setAccount, () => {});
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await api.changeEmail(email, password);
      setPending(result.pending);
      setEmail("");
      setPassword("");
    } catch (err) {
      setError(err instanceof ApiError && err.code === "WRONG_PASSWORD" ? t("Mot de passe incorrect.") : authMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card data-testid="change-email">
      <CardContent>
        <form className="grid gap-4" onSubmit={submit}>
          <div className="flex items-start gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-primary" aria-hidden><Mail className="size-5" /></span>
            <div className="grid gap-1">
              <CardTitle>{t("Adresse e-mail")}</CardTitle>
              <CardDescription>
                {account?.email ? t("Ton adresse actuelle : {email}.", { email: account.email }) : null} {t("Pour en changer, confirme la nouvelle avec le lien qu'elle recevra. L'ancienne est prévenue.")}
              </CardDescription>
            </div>
          </div>
          {account?.emailInvalid && <Alert variant="destructive">{t("Cette adresse ne reçoit plus nos e-mails. Indique une adresse valide.")}</Alert>}
          {pending ? (
            <Alert data-testid="email-change-pending">{t("Un lien de confirmation est parti à {email}. L'adresse changera quand tu l'auras ouvert (valable 24 heures).", { email: pending })}</Alert>
          ) : (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={t("Nouvelle adresse")}>
                  <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
                </Field>
                <Field label={t("Mot de passe")}>
                  <PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
                </Field>
              </div>
              {error && <Alert variant="destructive">{error}</Alert>}
              <Button type="submit" disabled={busy || !email || !password} className="justify-self-start">
                {busy && <Spinner className="text-primary-foreground" />} {t("Changer d'adresse")}
              </Button>
            </>
          )}
        </form>
      </CardContent>
    </Card>
  );
}

function ChangePassword() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (next !== confirm) {
      setError(t("Les deux mots de passe ne correspondent pas."));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.changePassword(current, next);
      toast.success(t("Mot de passe modifié. Les autres appareils sont déconnectés."));
      setCurrent("");
      setNext("");
      setConfirm("");
    } catch (err) {
      setError(authMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardContent>
        <form className="grid gap-4" onSubmit={submit}>
          <div className="flex items-start gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-primary" aria-hidden><ShieldCheck className="size-5" /></span>
            <div className="grid gap-1">
              <CardTitle>{t("Mot de passe")}</CardTitle>
              <CardDescription>
                {t("Il protège l'accès à ton compte. En cas d'oubli, « Mot de passe oublié ? » sur l'écran de connexion t'envoie un lien par e-mail.")}
              </CardDescription>
            </div>
          </div>
          <Field label={t("Mot de passe actuel")}>
            <PasswordInput value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("Nouveau mot de passe")} hint={t("10 caractères minimum.")}>
              <PasswordInput value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" minLength={10} required />
            </Field>
            <Field label={t("Confirmer le nouveau")}>
              <PasswordInput value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" required />
            </Field>
          </div>
          {error && <Alert variant="destructive">{error}</Alert>}
          <Button type="submit" disabled={busy || !current || !next || !confirm} className="justify-self-start">
            {busy && <Spinner className="text-primary-foreground" />} {t("Changer le mot de passe")}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

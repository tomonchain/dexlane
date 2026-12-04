"use client";

import { ArrowRight, MailCheck } from "lucide-react";
import { textsFor as emailTexts } from "@dexlane/email/texts";
import Link from "next/link";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { PasswordInput } from "@/components/password-input";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/misc";
import { EDITION } from "@/config/edition";
import { clearCache } from "@/lib/cache";
import { getLocale, t } from "@/lib/i18n";
import { AUTH } from "./content";
import { AuthLayout } from "./layout";

/*
 * Formulaires d'inscription et de mot de passe. Ils parlent aux routes /auth/* du serveur web, qui
 * relaient à l'API ; le lien reçu par e-mail est lu dans l'adresse, côté navigateur. Leurs textes (content.ts) sont
 * écrits en français et traduits à l'affichage par t(), comme dans l'application (#217).
 */

class AuthError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

/** Appelle une route de BetterAuth, relayée sous /api/auth. */
async function post(path: string, body: Record<string, unknown>): Promise<void> {
  const res = await fetch(`/api/auth/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (res.ok) return;
  const data = (await res.json().catch(() => null)) as { code?: string; message?: string; error?: { code?: string; message?: string } } | null;
  const code = data?.code ?? data?.error?.code ?? (res.status === 429 ? "TOO_MANY_ATTEMPTS" : "ERROR");
  throw new AuthError(code, data?.message ?? data?.error?.message ?? `HTTP ${res.status}`);
}

const message = (e: unknown): string => {
  const code = e instanceof AuthError ? e.code : "";
  return t(AUTH.errors[code as keyof typeof AUTH.errors] ?? AUTH.errors.DEFAULT);
};

/** Entre dans le compte : les données gardées sur l'appareil pour un autre compte sont oubliées. */
const param = (name: string) => new URLSearchParams(window.location.search).get(name) ?? "";

/** Où revenir après l'inscription (le lien d'une invitation) : une adresse interne seulement, jamais d'ailleurs. */
function nextPath(): string {
  const next = param("next");
  return next.startsWith("/") && !next.startsWith("//") ? next : "";
}

/** Adresse de retour du lien de vérification : la page d'arrivée, puis l'invitation s'il y en a une. */
const verifyCallback = () => (nextPath() ? `/signup/verify?next=${encodeURIComponent(nextPath())}` : "/signup/verify");

function enter(next = "") {
  clearCache();
  window.location.assign(next || "/");
}

/** Un écran de compte : la moitié droite d'AuthLayout, avec son titre et son chapeau. */
function Card({ title, lead, children }: { title: string; lead?: ReactNode; children: ReactNode }) {
  return (
    <AuthLayout tagline={t(EDITION.tagline)}>
      <div className="grid gap-7">
        <header className="grid gap-2.5">
          <h1 className="text-[2rem] leading-[1.06] font-[450] tracking-[-0.035em] text-balance sm:text-[2.25rem]">{title}</h1>
          {lead && <p className="text-[15px] leading-relaxed text-muted-foreground">{lead}</p>}
        </header>
        {children}
      </div>
    </AuthLayout>
  );
}

const FORM = "grid gap-5";
/** Encadré des confirmations (e-mail envoyé). */
const NOTICE = "grid justify-items-start gap-4 rounded-2xl bg-muted p-5 ring-1 ring-border/60";
const LINK = "font-medium text-foreground underline underline-offset-4 outline-none hover:no-underline focus-visible:no-underline";

function Submit({ busy, children }: { busy: boolean; children: ReactNode }) {
  return (
    <Button type="submit" size="lg" disabled={busy}>
      {busy ? <Spinner className="text-primary-foreground" /> : null} {children} {!busy && <ArrowRight />}
    </Button>
  );
}

/** Inscription : adresse et mot de passe, puis « vérifie ta boîte mail ». */
export function SignupForm() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  // Lettre d'information (édition) : case non cochée par défaut ; son texte exact est gardé avec le consentement.
  const [marketing, setMarketing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [resent, setResent] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      // Le forfait choisi sur /tarifs et le code du flyer (/colis) accompagnent l'inscription.
      const [plan, signupCode] = [param("plan"), param("code")];
      await post("sign-up/email", {
        // La langue de l'écran devient celle du compte : l'e-mail de confirmation part déjà dans cette langue.
        name: email.trim().split("@")[0], email: email.trim(), password, callbackURL: verifyCallback(), locale: getLocale(),
        ...(plan ? { plan } : {}), ...(signupCode ? { signupCode } : {}),
        ...(EDITION.marketingEmails ? { marketingConsent: marketing } : {}),
      });
      setSent(true);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  if (sent) {
    return (
      <Card title={t(AUTH.signup.sentTitle)}>
        <div className={NOTICE} data-testid="signup-sent">
          <MailCheck className="size-8" aria-hidden />
          <p className="text-[15px] leading-relaxed">{t(AUTH.signup.sentText, { email: email.trim() })}</p>
          {resent
            ? <p className="text-sm text-muted-foreground" role="status">{t(AUTH.signup.resent)}</p>
            : (
              <Button
                variant="outline"
                onClick={() => void post("send-verification-email", { email: email.trim(), callbackURL: verifyCallback() }).catch(() => undefined).finally(() => setResent(true))}
              >
                {t(AUTH.signup.resend)}
              </Button>
            )}
        </div>
      </Card>
    );
  }

  return (
    <Card title={t(AUTH.signup.title)} lead={t(AUTH.signup.lead)}>
      <form onSubmit={submit} className={FORM}>
        <Field label={t(AUTH.email)}>
          <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" inputMode="email" required autoFocus />
        </Field>
        <Field label={t(AUTH.password)} hint={t(AUTH.passwordHint)}>
          <PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" minLength={10} required />
        </Field>
        {EDITION.marketingEmails && (
          <label className="flex items-start gap-2.5 text-sm leading-relaxed text-muted-foreground" data-testid="marketing-consent">
            <input type="checkbox" checked={marketing} onChange={(e) => setMarketing(e.target.checked)} className="mt-1 size-4 shrink-0 accent-[var(--brand)]" />
            <span>{emailTexts(getLocale()).marketingConsent}</span>
          </label>
        )}
        {error && <Alert variant="destructive">{error}</Alert>}
        <Submit busy={busy}>{t(AUTH.signup.submit)}</Submit>
        {EDITION.legal && (
          <p className="text-[13px] leading-relaxed text-muted-foreground">
            {t(AUTH.signup.terms.accept)} <Link href={EDITION.legal.terms} className={LINK}>{t(AUTH.signup.terms.terms)}</Link> {t(AUTH.signup.terms.and)}{" "}
            <Link href={EDITION.legal.privacy} className={LINK}>{t(AUTH.signup.terms.privacy)}</Link>.
          </p>
        )}
      </form>
      <p className="text-sm text-muted-foreground">{t(AUTH.signup.haveAccount)} <Link href="/login" className={LINK}>{t(AUTH.login)}</Link></p>
    </Card>
  );
}

/**
 * Inscriptions sur invitation (#116) : on entre dans une boutique parce que son équipe nous y invite. Le lien reçu par
 * e-mail mène à l'inscription, qui l'accepte.
 */
export function InviteOnly() {
  return (
    <Card title={t(AUTH.invite.title)} lead={t(AUTH.invite.lead)}>
      <div className={NOTICE} data-testid="invite-only">
        <MailCheck className="size-8" aria-hidden />
        <p className="text-[15px] leading-relaxed">{t(AUTH.invite.text)}</p>
      </div>
      <p className="text-sm text-muted-foreground">{t(AUTH.invite.haveAccount)} <Link href="/login" className={LINK}>{t(AUTH.login)}</Link></p>
    </Card>
  );
}

/**
 * Retour du lien de vérification : BetterAuth a confirmé l'adresse et ouvert la session avant de renvoyer ici, ou il
 * signale une erreur dans l'adresse (`?error=…`) si le lien n'est plus valable.
 */
export function VerifyEmail() {
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (param("error")) setError(t(AUTH.errors.LINK_EXPIRED));
    // Arrivé par une invitation : retour sur l'invitation, pour rejoindre l'équipe.
    else enter(nextPath());
  }, []);

  return (
    <Card title={error ? t(AUTH.verify.failedTitle) : t(AUTH.verify.title)}>
      {error ? (
        <div className={FORM}>
          <Alert variant="destructive">{error}</Alert>
          <p className="text-sm text-muted-foreground">
            <Link href="/signup" className={LINK}>{t(AUTH.verify.again)}</Link> · <Link href="/login" className={LINK}>{t(AUTH.login)}</Link>
          </p>
        </div>
      ) : (
        <p className="flex items-center gap-3 text-muted-foreground" role="status"><Spinner /> {t(AUTH.verify.pending)}</p>
      )}
    </Card>
  );
}

/** Mot de passe oublié : envoie un lien, sans dire si l'adresse est connue. */
export function ForgotPasswordForm() {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await post("request-password-reset", { email: email.trim(), redirectTo: "/reset-password" });
      setSent(true);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title={t(AUTH.forgot.title)} lead={sent ? undefined : t(AUTH.forgot.lead)}>
      {sent ? (
        <div className={NOTICE} data-testid="forgot-sent">
          <MailCheck className="size-8" aria-hidden />
          <p className="text-[15px] leading-relaxed">{t(AUTH.forgot.sent)}</p>
        </div>
      ) : (
        <form onSubmit={submit} className={FORM}>
          <Field label={t(AUTH.email)}>
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" inputMode="email" required autoFocus />
          </Field>
          {error && <Alert variant="destructive">{error}</Alert>}
          <Submit busy={busy}>{t(AUTH.forgot.submit)}</Submit>
        </form>
      )}
      <p className="text-sm text-muted-foreground"><Link href="/login" className={LINK}>{t(AUTH.backToLogin)}</Link></p>
    </Card>
  );
}

/** Nouveau mot de passe, depuis le lien reçu par e-mail. */
export function ResetPasswordForm() {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await post("reset-password", { token: param("token"), newPassword: password });
      // Le nouveau mot de passe ferme toutes les sessions : on se connecte avec lui.
      clearCache();
      window.location.assign("/login");
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  }

  return (
    <Card title={t(AUTH.reset.title)} lead={t(AUTH.reset.lead)}>
      <form onSubmit={submit} className={FORM}>
        <Field label={t(AUTH.reset.newPassword)} hint={t(AUTH.passwordHint)}>
          <PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" minLength={10} required autoFocus />
        </Field>
        {error && <Alert variant="destructive">{error}</Alert>}
        <Submit busy={busy}>{t(AUTH.reset.submit)}</Submit>
      </form>
      <p className="text-sm text-muted-foreground"><Link href="/forgot-password" className={LINK}>{t(AUTH.reset.again)}</Link></p>
    </Card>
  );
}

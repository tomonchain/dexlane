import type { Db } from "@dexlane/db";
import {
  enqueueEmail, processEmailQueue, sendEmailNow, type EmailSettings, type EmailTransport, type EnqueueInput, type EnqueueResult, type QueueReport,
} from "@dexlane/email";
import nodemailer from "nodemailer";

/*
 * Envoi des e-mails (#156). Les modèles, la file et les préférences sont dans @dexlane/email ; ici, le service qui les
 * remet : Resend, un serveur SMTP, ou à défaut les journaux du serveur (une installation sans service d'e-mail).
 */

/** Un e-mail tel que le remet le service d'envoi. */
export interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** En-têtes en plus (désinscription en un clic : List-Unsubscribe). */
  headers?: Record<string, string>;
  /** Un même envoi rejoué n'arrive qu'une fois (Resend garde la clé 24 heures). */
  idempotencyKey?: string;
  tags?: { name: string; value: string }[];
}
export interface Mailer {
  send(mail: Mail): Promise<void | { id: string | null }>;
}

/**
 * Resend (https://resend.com) : une clé d'API, une adresse d'expédition sur un domaine vérifié, une adresse de réponse.
 * Le suivi des ouvertures et des clics se coupe dans les réglages du domaine chez Resend.
 */
export function resendMailer(apiKey: string, from: string, replyTo: string | null): Mailer {
  return {
    async send(mail) {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json",
          ...(mail.idempotencyKey ? { "Idempotency-Key": mail.idempotencyKey } : {}),
        },
        body: JSON.stringify({
          from, to: [mail.to], subject: mail.subject, text: mail.text, html: mail.html,
          ...(replyTo ? { reply_to: replyTo } : {}),
          ...(mail.headers && Object.keys(mail.headers).length ? { headers: mail.headers } : {}),
          ...(mail.tags?.length ? { tags: mail.tags } : {}),
        }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) throw new Error(`Resend answered ${res.status}: ${(await res.text().catch(() => "")).slice(0, 300)}`);
      const body = (await res.json().catch(() => null)) as { id?: string } | null;
      return { id: body?.id ?? null };
    },
  };
}

/** Un serveur SMTP, désigné par une adresse : smtps://utilisateur:mot-de-passe@smtp.exemple.fr:465. */
export function smtpMailer(url: string, from: string, replyTo: string | null): Mailer {
  const transport = nodemailer.createTransport(url);
  return {
    async send(mail) {
      const info = await transport.sendMail({
        from, to: mail.to, subject: mail.subject, text: mail.text, html: mail.html, headers: mail.headers,
        ...(replyTo ? { replyTo } : {}),
      });
      return { id: info.messageId ?? null };
    },
  };
}

/**
 * Sans service d'e-mail : l'e-mail est écrit dans les journaux du serveur, liens compris. L'administrateur de
 * l'installation les y lit ; pour un mot de passe perdu, il a la commande `pnpm reset-password`.
 */
export function logMailer(log: (line: string) => void = console.info): Mailer {
  return {
    async send(mail) {
      log(`[mail] à ${mail.to} — ${mail.subject}\n${mail.text}`);
      return { id: null };
    },
  };
}

export type MailerKind = "resend" | "smtp" | "log" | "custom";

/** Le service d'après l'environnement (clés saisies dans l'application comprises) : Resend, SMTP, sinon les journaux. */
export function mailerFromEnv(env: Record<string, string | undefined> = process.env): { mailer: Mailer; kind: MailerKind } {
  const from = env.EMAIL_FROM?.trim();
  const replyTo = env.EMAIL_REPLY_TO?.trim() || null;
  if (env.RESEND_API_KEY?.trim() && from) return { mailer: resendMailer(env.RESEND_API_KEY.trim(), from, replyTo), kind: "resend" };
  if (env.SMTP_URL?.trim() && from) return { mailer: smtpMailer(env.SMTP_URL.trim(), from, replyTo), kind: "smtp" };
  return { mailer: logMailer(), kind: "log" };
}

/** Ce que les routes utilisent pour envoyer : la file, l'envoi immédiat, le passage de la file. */
export interface Emails {
  /** Met un e-mail en file (dans la transaction du compte, si `sql` est la base du compte). */
  enqueue(sql: Db, input: EnqueueInput): Promise<EnqueueResult>;
  /** Envoi immédiat d'un e-mail qui bloque un parcours. */
  sendNow(input: EnqueueInput): Promise<"sent" | "duplicate" | "suppressed">;
  /** Un passage de la file. */
  process(now?: Date): Promise<QueueReport>;
  settings(): EmailSettings;
  kind(): MailerKind;
}

export function createEmails(deps: { root: Db; mailer: () => { mailer: Mailer; kind: MailerKind }; settings: () => EmailSettings }): Emails {
  const transport = (): EmailTransport => {
    const { mailer, kind } = deps.mailer();
    return {
      name: kind,
      async send(mail) {
        const result = await mailer.send(mail);
        return { id: result?.id ?? null };
      },
    };
  };
  return {
    enqueue: (sql, input) => enqueueEmail(sql, input),
    sendNow: (input) => sendEmailNow({ root: deps.root, transport: transport(), settings: deps.settings() }, input),
    process: (now) => processEmailQueue({ root: deps.root, transport: transport(), settings: deps.settings(), ...(now ? { now: () => now } : {}) }),
    settings: deps.settings,
    kind: () => deps.mailer().kind,
  };
}

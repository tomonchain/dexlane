import type { Db } from "@dexlane/db";
import { CATEGORIES, OPTIONAL_CATEGORIES, categoryAvailable, type CategoryId } from "./categories";
import { getTemplate } from "./catalog";
import { emailConfig } from "./config";
import { categoryEnabled } from "./preferences";
import { emailLocale, renderTemplate, type Locale, type RenderedEmail } from "./template";
import { localTimeOn, nextInWindow, safeTimeZone, startOfLocalDay } from "./time";
import { unsubscribeToken } from "./tokens";

/*
 * File d'envoi (#156). Tout e-mail passe par `email_log` : il y est mis en file, puis la tâche de la file (chaque minute)
 * l'envoie, avec ses nouvelles tentatives. Seuls les e-mails qui bloquent un parcours (confirmation d'adresse, mot de
 * passe oublié, nouvelle adresse) partent tout de suite, par `sendEmailNow`, et restent tracés dans le même journal.
 *
 * Garde-fous, vérifiés au moment d'envoyer :
 * - une adresse en rebond définitif ne reçoit plus rien ;
 * - une catégorie désactivée n'envoie plus rien ; une catégorie obligatoire envoie toujours ;
 * - un e-mail non urgent attend la plage 8 h – 21 h, heure locale du destinataire ;
 * - au plus 2 e-mails non obligatoires par jour et par destinataire ; au-delà, reportés au lendemain.
 */

/** Un e-mail prêt à partir, pour le service d'envoi. */
export interface OutgoingEmail {
  to: string;
  subject: string;
  html: string;
  text: string;
  headers: Record<string, string>;
  /** Le même envoi, rejoué, n'arrive qu'une fois (identifiant de la ligne du journal). */
  idempotencyKey: string;
  /** Étiquettes pour le service d'envoi : modèle et catégorie. */
  tags: { name: string; value: string }[];
}

/** Resend, un serveur SMTP, ou les journaux du serveur. */
export interface EmailTransport {
  name: string;
  send(mail: OutgoingEmail): Promise<{ id: string | null }>;
}

export interface EmailSettings {
  /** Adresse publique du site (liens). */
  baseUrl: string;
  /** Secret du serveur : signe les liens de désinscription. */
  secret: string;
  /** Signature des e-mails produit ; par défaut « L'équipe Dexlane ». */
  productSignature?: string | null;
  /** Ligne de l'éditeur sous chaque e-mail. */
  publisher?: string | null;
}

export interface EnqueueInput {
  template: string;
  /** Clé de déduplication de l'événement (voir le catalogue) ; un même événement n'envoie qu'un e-mail par destinataire. */
  key: string;
  accountId: string | null;
  /** Un utilisateur (adresse relue à l'envoi) ou une adresse figée. */
  userId?: string | null;
  to?: string | null;
  vars: object;
  /** Liens à jeton : jamais gardés une fois l'e-mail parti. */
  secret?: Record<string, string>;
  /** Pas avant cette date (récapitulatif du matin). */
  sendAfter?: Date;
  /**
   * Langue de l'e-mail, pour une adresse figée (invitation, changement d'adresse) : celle de la personne qui le
   * déclenche. Un e-mail adressé à un utilisateur s'écrit dans la langue de son compte, relue à l'envoi. Une langue
   * de l'interface sans textes d'e-mails les reçoit en anglais (`emailLocale`).
   */
  locale?: string | null;
}

export type EnqueueResult = { status: "queued"; id: string } | { status: "duplicate" } | { status: "skipped"; reason: string };

const recipientOf = (input: { userId?: string | null; to?: string | null }) => {
  if (input.userId) return `user:${input.userId}`;
  if (input.to) return `address:${input.to.trim().toLowerCase()}`;
  throw new Error("an email needs a userId or an address");
};

/**
 * Met un e-mail en file. `sql` est la base du compte (dans sa transaction : l'e-mail part si, et seulement si,
 * l'événement est enregistré) ou toute la base. Une catégorie que l'utilisateur a désactivée n'est même pas mise en file.
 */
export async function enqueueEmail(sql: Db, input: EnqueueInput): Promise<EnqueueResult> {
  const template = getTemplate(input.template);
  if (!template) throw new Error(`unknown email template ${input.template}`);
  if (!categoryAvailable(template.category)) return { status: "skipped", reason: "category unavailable" };
  if (input.userId && !CATEGORIES[template.category].mandatory && !(await categoryEnabled(sql, input.userId, template.category, input.accountId ?? undefined))) {
    return { status: "skipped", reason: "preference" };
  }
  const priority = template.immediate && CATEGORIES[template.category].mandatory ? 0 : 1;
  const [row] = await sql<{ id: string }[]>`
    insert into email_log (account_id, user_id, to_address, recipient, template, category, dedup_key, payload, secret, priority, send_after, locale)
    values (${input.accountId}, ${input.userId ?? null}, ${input.to?.trim().toLowerCase() ?? null}, ${recipientOf(input)}, ${template.id}, ${template.category},
            ${input.key}, ${sql.json(input.vars as never)}, ${input.secret ? sql.json(input.secret) : null}, ${priority}, ${input.sendAfter ?? new Date()},
            ${emailLocale(input.locale)})
    on conflict (template, dedup_key, recipient) do nothing
    returning id`;
  return row ? { status: "queued", id: row.id } : { status: "duplicate" };
}

interface Recipient {
  address: string;
  timeZone: string;
  /** Langue de l'e-mail : celle posée à la mise en file, sinon celle de l'utilisateur, sinon le français. */
  locale: Locale;
}

async function resolveRecipient(root: Db, row: { accountId: string | null; userId: string | null; toAddress: string | null; locale?: string | null }): Promise<Recipient | null> {
  let address = row.toAddress;
  let locale = emailLocale(row.locale);
  if (row.userId) {
    const [user] = await root<{ email: string; locale: string | null }[]>`select email, locale from auth_users where id = ${row.userId}`;
    if (!user) return null;
    address = user.email;
    locale ??= emailLocale(user.locale);
  }
  if (!address) return null;
  let timeZone = "Europe/Paris";
  if (row.userId && row.accountId) {
    const [prefs] = await root<{ timezone: string | null }[]>`select timezone from user_preferences where account_id = ${row.accountId} and user_id = ${row.userId}`;
    timeZone = safeTimeZone(prefs?.timezone);
  }
  return { address: address.trim().toLowerCase(), timeZone, locale: locale ?? "fr" };
}

/** L'adresse ne reçoit-elle plus rien (rebond définitif) ? */
export async function isSuppressed(root: Db, address: string): Promise<boolean> {
  const [row] = await root`select 1 from email_suppressions where address = ${address.trim().toLowerCase()}`;
  return !!row;
}

function render(settings: EmailSettings, row: { template: string; category: string; accountId: string | null; userId: string | null; payload: unknown; secret: unknown }, recipient: Recipient): RenderedEmail {
  const template = getTemplate(row.template)!;
  const optional = !CATEGORIES[template.category].mandatory;
  // Le lien du pied de page mène à la page de désinscription ; l'en-tête List-Unsubscribe, à l'adresse « un clic ».
  const token = optional && row.userId && row.accountId
    ? unsubscribeToken(settings.secret, { accountId: row.accountId, userId: row.userId, category: template.category })
    : null;
  const base = settings.baseUrl.replace(/\/+$/, "");
  const vars = { ...(row.payload as object), ...((row.secret as object | null) ?? {}) };
  return renderTemplate(template, vars, {
    baseUrl: settings.baseUrl, timeZone: recipient.timeZone, locale: recipient.locale, productSignature: settings.productSignature, publisher: settings.publisher,
    ...(token ? { unsubscribeUrl: `${base}/email/unsubscribe?t=${token}`, oneClickUrl: `${base}/email/unsubscribe/one-click?t=${token}` } : {}),
  });
}

const outgoing = (id: string, to: string, rendered: RenderedEmail, row: { template: string; category: string }): OutgoingEmail => ({
  to, subject: rendered.subject, html: rendered.html, text: rendered.text, headers: rendered.headers, idempotencyKey: id,
  tags: [{ name: "template", value: row.template }, { name: "category", value: row.category }],
});

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 500);

export interface QueueDeps {
  /** Base sans cloisonnement : la file est commune à l'installation. */
  root: Db;
  transport: EmailTransport;
  settings: EmailSettings;
  now?: () => Date;
}

export interface QueueReport {
  sent: number;
  retried: number;
  failed: number;
  deferred: number;
  cancelled: number;
  suppressed: number;
}

interface ClaimedRow {
  id: string;
  accountId: string | null;
  userId: string | null;
  toAddress: string | null;
  recipient: string;
  template: string;
  category: CategoryId;
  payload: unknown;
  secret: unknown;
  attempts: number;
  locale: string | null;
}

/** Un passage de la file : envoie ce qui est dû, reporte ce qui doit attendre, réessaie plus tard ce qui a échoué. */
export async function processEmailQueue(deps: QueueDeps, limit: number = emailConfig.batchSize): Promise<QueueReport> {
  const { root } = deps;
  const now = deps.now?.() ?? new Date();
  const stale = new Date(now.getTime() - emailConfig.staleSendingMinutes * 60_000);
  const report: QueueReport = { sent: 0, retried: 0, failed: 0, deferred: 0, cancelled: 0, suppressed: 0 };
  // Les lignes dues sont prises d'un coup : un autre passage en parallèle prend les suivantes.
  const rows = await root<ClaimedRow[]>`
    with due as (
      select id from email_log
       where (status = 'queued' and send_after <= ${now}) or (status = 'sending' and updated_at < ${stale})
       order by priority, send_after
       limit ${limit}
       for update skip locked)
    update email_log e set status = 'sending', updated_at = ${now} from due where e.id = due.id
    returning e.id, e.account_id, e.user_id, e.to_address, e.recipient, e.template, e.category, e.payload, e.secret, e.attempts, e.locale`;

  const finish = (id: string, status: "sent" | "failed" | "cancelled" | "suppressed", fields: { providerId?: string | null; error?: string | null; attempts?: number } = {}) => root`
    update email_log set status = ${status}, provider_id = ${fields.providerId ?? null}, error = ${fields.error ?? null},
           sent_at = ${status === "sent" ? now : null}, attempts = coalesce(${fields.attempts ?? null}, attempts),
           secret = null, updated_at = ${now}
     where id = ${id}`;
  const later = (id: string, at: Date, fields: { error?: string | null; attempts?: number } = {}) => root`
    update email_log set status = 'queued', send_after = ${at}, error = ${fields.error ?? null},
           attempts = coalesce(${fields.attempts ?? null}, attempts), updated_at = ${now}
     where id = ${id}`;

  for (const row of rows) {
    const template = getTemplate(row.template);
    if (!template) {
      await finish(row.id, "failed", { error: "unknown template" });
      report.failed++;
      continue;
    }
    const recipient = await resolveRecipient(root, row);
    if (!recipient) {
      await finish(row.id, "cancelled", { error: "recipient gone" });
      report.cancelled++;
      continue;
    }
    if (await isSuppressed(root, recipient.address)) {
      await finish(row.id, "suppressed", { error: "address bounced" });
      report.suppressed++;
      continue;
    }
    const category = CATEGORIES[template.category];
    if (!category.mandatory && (!row.userId || !(await categoryEnabled(root, row.userId, template.category, row.accountId ?? undefined)))) {
      await finish(row.id, "cancelled", { error: "unsubscribed" });
      report.cancelled++;
      continue;
    }
    // Un e-mail non urgent attend la plage d'envoi locale.
    if (!template.immediate) {
      const next = nextInWindow(now, recipient.timeZone, emailConfig.sendWindow);
      if (next.getTime() > now.getTime()) {
        await later(row.id, next);
        report.deferred++;
        continue;
      }
    }
    // Au plus n e-mails non obligatoires par jour : les suivants partent le lendemain, en début de plage.
    if (!category.mandatory) {
      const [count] = await root<{ n: number }[]>`
        select count(*)::int as n from email_log
         where recipient = ${row.recipient} and status = 'sent' and sent_at >= ${startOfLocalDay(now, recipient.timeZone)}
           and category in ${root(OPTIONAL_CATEGORIES)}`;
      if (count!.n >= emailConfig.dailyOptionalLimit) {
        await later(row.id, localTimeOn(now, recipient.timeZone, emailConfig.sendWindow.start, 1));
        report.deferred++;
        continue;
      }
    }
    const attempts = row.attempts + 1;
    try {
      const rendered = render(deps.settings, row, recipient);
      const { id } = await deps.transport.send(outgoing(row.id, recipient.address, rendered, row));
      await finish(row.id, "sent", { providerId: id, attempts });
      report.sent++;
    } catch (e) {
      const delay = emailConfig.retryDelaysMinutes[attempts - 1];
      if (delay === undefined) {
        await finish(row.id, "failed", { error: errorText(e), attempts });
        report.failed++;
      } else {
        await later(row.id, new Date(now.getTime() + delay * 60_000), { error: errorText(e), attempts });
        report.retried++;
      }
    }
  }
  return report;
}

/**
 * Envoi immédiat d'un e-mail qui bloque un parcours (confirmation d'adresse, mot de passe oublié, nouvelle adresse) :
 * pas de file, mais le même journal, la même déduplication et le même contrôle des adresses invalides. Lève l'erreur du
 * service d'envoi, pour que l'écran la montre.
 */
export async function sendEmailNow(deps: Omit<QueueDeps, "root"> & { root: Db }, input: EnqueueInput): Promise<"sent" | "duplicate" | "suppressed"> {
  const { root } = deps;
  const template = getTemplate(input.template);
  if (!template) throw new Error(`unknown email template ${input.template}`);
  const now = deps.now?.() ?? new Date();
  const [row] = await root<{ id: string }[]>`
    insert into email_log (account_id, user_id, to_address, recipient, template, category, dedup_key, payload, priority, status, attempts, send_after, updated_at, locale)
    values (${input.accountId}, ${input.userId ?? null}, ${input.to?.trim().toLowerCase() ?? null}, ${recipientOf(input)}, ${template.id}, ${template.category},
            ${input.key}, ${root.json(input.vars as never)}, 0, 'sending', 1, ${now}, ${now}, ${emailLocale(input.locale)})
    on conflict (template, dedup_key, recipient) do nothing
    returning id`;
  if (!row) return "duplicate";
  const recipient = await resolveRecipient(root, { accountId: input.accountId, userId: input.userId ?? null, toAddress: input.to ?? null, locale: input.locale });
  if (!recipient) {
    await root`update email_log set status = 'cancelled', error = 'recipient gone', updated_at = ${now} where id = ${row.id}`;
    return "suppressed";
  }
  if (await isSuppressed(root, recipient.address)) {
    await root`update email_log set status = 'suppressed', error = 'address bounced', updated_at = ${now} where id = ${row.id}`;
    return "suppressed";
  }
  try {
    const rendered = render(deps.settings, { template: template.id, category: template.category, accountId: input.accountId, userId: input.userId ?? null, payload: input.vars, secret: input.secret ?? null }, recipient);
    const { id } = await deps.transport.send(outgoing(row.id, recipient.address, rendered, { template: template.id, category: template.category }));
    await root`update email_log set status = 'sent', provider_id = ${id}, sent_at = ${now}, updated_at = ${now} where id = ${row.id}`;
    return "sent";
  } catch (e) {
    await root`update email_log set status = 'failed', error = ${errorText(e)}, updated_at = ${now} where id = ${row.id}`;
    throw e;
  }
}

/** Le propriétaire d'un compte (son premier utilisateur) : le destinataire des e-mails du compte. */
export async function accountOwner(root: Db, accountId: string): Promise<{ id: string; email: string; createdAt: Date } | null> {
  const [owner] = await root<{ id: string; email: string; createdAt: Date }[]>`
    select id, email, "createdAt" as created_at from auth_users where "accountId" = ${accountId} order by "createdAt", id limit 1`;
  return owner ?? null;
}

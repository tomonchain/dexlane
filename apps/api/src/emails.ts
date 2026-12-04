import { createHash, createHmac, randomBytes } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import type { Hono } from "hono";
import { z } from "zod";
import { withAccount, type Db } from "@dexlane/db";
import {
  CATEGORIES, MANDATORY_CATEGORIES, accountOwner, addressStatus, categoryAvailable, clearSuppression, emailConfig, getEmailPreferences, handleProviderEvent,
  localDate, localTimeOn, localParts, maskEmail, safeTimeZone, setEmailPreferences, verifyUnsubscribeToken, verifyWebhookSignature, type CategoryId,
  type EbayDisconnectCause, type ProviderEvent,
} from "@dexlane/email";
import { quotaState } from "@dexlane/listings";
import { nextQuotaMonth } from "@dexlane/shared";
import type { Env } from "./env";
import { HttpError, parseJsonBody, secretEquals } from "./http";
import type { Emails } from "./mailer";

/*
 * Notifications par e-mail (#156) : la tâche de la file, ce qui se vérifie chaque jour pour chaque compte, les
 * préférences, la désinscription sans connexion, le webhook du service d'envoi, le changement d'adresse, les exports de
 * données et la suppression différée du compte.
 */

export interface EmailRoutesDeps {
  root: Db;
  /** Base cloisonnée au compte de la requête. */
  sql: Db;
  emails: Emails;
  baseUrl: () => string;
  /** Secret du serveur : vérifie les anciens liens de désinscription du récap. */
  token: string;
  /** Un compte eBay peut-il être connecté sur cette installation (clés eBay présentes) ? */
  ebayConfigured: () => boolean;
  /** Toutes les données d'un compte, en JSON (Compte › Vos données). */
  exportAccount: (accountId: string, sql: Db) => Promise<unknown>;
  /** Efface un compte, photos comprises. */
  eraseAccount: (accountId: string) => Promise<void>;
  /** Avant l'effacement, ce que l'édition doit clore (apiEdition.accountErasing, #127) ; une erreur le reporte. */
  beforeErase: (accountId: string) => Promise<void>;
  /** Vérifie le mot de passe d'un utilisateur. */
  verifyPassword: (userId: string, password: string) => Promise<boolean>;
  /** Ferme toutes les sessions d'un utilisateur, rend son mot de passe inutilisable et lui envoie un lien de réinitialisation. */
  lockAndReset: (userId: string, email: string) => Promise<void>;
  onError: (err: unknown) => void;
  /** L'heure de la tâche de la file. */
  now: () => Date;
}

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const DAY = 86_400_000;
const serverOnly = (c: { req: { header: (name: string) => string | undefined } }) => {
  if (c.req.header("X-Dexlane-Browser") === "1") throw new HttpError(403, "FORBIDDEN", "reserved to the server");
};

const preferencesBody = z.strictObject({ categories: z.record(z.string(), z.boolean()) });
const unsubscribeBody = z.union([
  z.strictObject({ t: z.string().min(10).max(1000) }),
  // Ancien lien du récap (#85) : compte, utilisateur, signature.
  z.strictObject({ a: z.guid(), u: z.string().min(1).max(100), s: z.string().min(1).max(100) }),
]);
const tokenBody = z.strictObject({ token: z.string().min(20).max(200) });
const emailChangeBody = z.strictObject({ email: z.email().max(254), password: z.string().min(1).max(200) });
const termsBody = z.strictObject({
  kind: z.enum(["terms", "prices"]),
  changes: z.string().trim().min(10).max(4000),
  effectiveDate: z.iso.date(),
});

/** Signature des anciens liens de désinscription du récap (insights.ts, #85). */
const legacyRecapSignature = (token: string, accountId: string, userId: string) =>
  createHmac("sha256", token).update(`recap-email:${accountId}:${userId}`).digest("base64url");

export function registerEmailRoutes(app: Hono<Env>, deps: EmailRoutesDeps): void {
  const { root, sql, emails } = deps;
  const sessionUser = (c: { var: Env["Variables"] }) => {
    if (!c.var.user) throw new HttpError(403, "FORBIDDEN", "this action needs a signed-in user");
    return c.var.user;
  };

  // ───────────────────────── Tâche de la file (chaque minute) ─────────────────────────

  /**
   * Un passage : exports à préparer, suppressions de compte arrivées à échéance, connexions eBay perdues, publications
   * en échec à signaler, puis la file elle-même. Appelé par /cron/emails, chaque minute.
   */
  app.post("/api/emails/process", async (c) => {
    serverOnly(c);
    const now = deps.now();
    const run = async <T>(name: string, fn: () => Promise<T>): Promise<T | { error: string }> => {
      try {
        return await fn();
      } catch (e) {
        deps.onError(e);
        return { error: name };
      }
    };
    const exports = await run("exports", () => prepareExports(now));
    const deletions = await run("deletions", () => eraseDueAccounts(now));
    const ebay = await run("ebay", () => notifyEbayDisconnections(now));
    const failures = await run("publications", () => notifyPublishFailures(now));
    const queue = await emails.process(now);
    return c.json({ exports, deletions, ebay, failures, queue });
  });

  async function prepareExports(now: Date): Promise<number> {
    await root`delete from data_exports where expires_at < ${now}`;
    const pending = await root<{ id: string; accountId: string; requestedBy: string }[]>`
      select id, account_id, requested_by from data_exports where status = 'pending' order by created_at limit 5`;
    for (const job of pending) {
      try {
        const data = await withAccount(root, job.accountId, (tx) => deps.exportAccount(job.accountId, tx));
        const content = gzipSync(Buffer.from(JSON.stringify(data, null, 2)));
        await root`
          update data_exports set status = 'ready', content = ${content}, size_bytes = ${content.length}, ready_at = ${now},
                 expires_at = ${new Date(now.getTime() + emailConfig.dataExportDays * DAY)}
           where id = ${job.id}`;
        await emails.enqueue(root, { template: "data_export_ready", key: job.id, accountId: job.accountId, userId: job.requestedBy, vars: { exportId: job.id } });
      } catch (e) {
        deps.onError(e);
        await root`update data_exports set status = 'failed' where id = ${job.id}`;
      }
    }
    return pending.length;
  }

  async function eraseDueAccounts(now: Date): Promise<number> {
    const due = await root<{ accountId: string }[]>`select account_id from account_deletions where scheduled_for <= ${now} order by scheduled_for limit 5`;
    let erased = 0;
    for (const { accountId } of due) {
      try {
        // D'abord ce que l'édition tient au dehors (un abonnement) : s'il ne se clôt pas, rien n'est effacé ni annoncé,
        // et l'effacement est retenté une heure plus tard (#127).
        await deps.beforeErase(accountId);
      } catch (e) {
        deps.onError(e);
        await root`update account_deletions set scheduled_for = ${new Date(now.getTime() + 3_600_000)} where account_id = ${accountId}`;
        continue;
      }
      // L'e-mail part avant que l'adresse ne soit effacée ; son échec n'empêche pas l'effacement demandé.
      const owner = await accountOwner(root, accountId);
      if (owner) {
        await emails.sendNow({ template: "account_deleted", key: accountId, accountId, userId: owner.id, vars: { at: now.toISOString() } }).catch(deps.onError);
      }
      await deps.eraseAccount(accountId);
      erased++;
    }
    return erased;
  }

  async function notifyEbayDisconnections(now: Date): Promise<number> {
    const broken = await root<{ accountId: string; brokenAt: Date; brokenCause: string | null }[]>`
      select account_id, broken_at, broken_cause from channel_accounts where channel = 'ebay' and broken_at is not null`;
    let queued = 0;
    for (const b of broken) {
      const owner = await accountOwner(root, b.accountId);
      if (!owner) continue;
      // L'étape la plus récente qui est due : tout de suite, puis J+3 ; ensuite plus rien.
      const steps = [0, ...emailConfig.ebayDisconnectedReminderDays];
      const step = steps.filter((d) => now.getTime() >= b.brokenAt.getTime() + d * DAY).at(-1)!;
      const cause = (["expired", "revoked", "refused"].includes(b.brokenCause ?? "") ? b.brokenCause : "refused") as EbayDisconnectCause;
      const result = await emails.enqueue(root, {
        template: "ebay_disconnected", key: `${b.accountId}:${b.brokenAt.toISOString().slice(0, 10)}:${step}`, accountId: b.accountId, userId: owner.id,
        vars: { since: b.brokenAt.toISOString(), cause },
      });
      if (result.status === "queued") queued++;
    }
    return queued;
  }

  async function notifyPublishFailures(now: Date): Promise<number> {
    const accounts = await root<{ accountId: string }[]>`
      select distinct account_id from scheduled_publications where status = 'FAILED' and failure_notified_at is null`;
    let queued = 0;
    for (const { accountId } of accounts) {
      // Au plus un récapitulatif toutes les 6 heures : les échecs suivants attendent le prochain.
      const [recent] = await root`
        select 1 from email_log where account_id = ${accountId} and template = 'publish_failures_digest'
           and created_at > ${new Date(now.getTime() - emailConfig.publishFailuresEveryHours * 3600_000)} limit 1`;
      if (recent) continue;
      const owner = await accountOwner(root, accountId);
      const failures = await root<{ id: string; errorCode: string | null; name: string; localNumber: string | null; setName: string | null }[]>`
        select sp.id, sp.error_code, coalesce(o.lot_title, cc.name) as name, cc.local_number, cs.name as set_name
          from scheduled_publications sp
          join offers o on o.id = sp.offer_id
          join card_variants v on v.id = o.variant_id
          join catalog_cards cc on cc.id = v.catalog_card_id
          left join catalog_sets cs on cs.id = cc.set_id and cs.language = cc.language
         where sp.account_id = ${accountId} and sp.status = 'FAILED' and sp.failure_notified_at is null
         order by sp.done_at, sp.id`;
      await root`update scheduled_publications set failure_notified_at = ${now} where id in ${root(failures.map((f) => f.id))}`;
      if (!owner || failures.length === 0) continue;
      const result = await emails.enqueue(root, {
        template: "publish_failures_digest", key: `${accountId}:${failures[0]!.id}`, accountId, userId: owner.id,
        vars: {
          total: failures.length,
          failures: failures.slice(0, emailConfig.publishFailuresListed).map((f) => ({
            name: [f.name, f.localNumber, f.setName].filter(Boolean).join(" · "), reason: f.errorCode ?? "other",
          })),
        },
      });
      if (result.status === "queued") queued++;
    }
    return queued;
  }

  // ───────────────────────── Chaque jour, pour chaque compte ─────────────────────────

  /**
   * Pour le compte désigné (tâche quotidienne) : connexion eBay qui expire, relances de démarrage, commandes à préparer.
   * Les récaps sont annoncés par /api/insights/daily, qui les génère.
   */
  app.post("/api/emails/daily", async (c) => {
    serverOnly(c);
    const accountId = c.var.accountId;
    const now = new Date();
    const owner = await accountOwner(root, accountId);
    if (!owner) return c.json({ queued: 0 });
    let queued = 0;
    const count = (r: { status: string }) => void (r.status === "queued" && queued++);

    // Connexion eBay qui expire : 30 jours, puis 7 jours avant.
    const [ebay] = await sql<{ refreshExpiresAt: Date | null; brokenAt: Date | null }[]>`
      select refresh_expires_at, broken_at from channel_accounts where channel = 'ebay'`;
    if (ebay?.refreshExpiresAt && !ebay.brokenAt && ebay.refreshExpiresAt.getTime() > now.getTime()) {
      const daysLeft = (ebay.refreshExpiresAt.getTime() - now.getTime()) / DAY;
      const step = [...emailConfig.ebayTokenReminderDays].sort((a, b) => a - b).find((d) => daysLeft <= d);
      if (step !== undefined) {
        count(await emails.enqueue(sql, {
          template: "ebay_token_expiring", key: `${accountId}:${ebay.refreshExpiresAt.toISOString().slice(0, 10)}:${step}`, accountId, userId: owner.id,
          vars: { expiresAt: ebay.refreshExpiresAt.toISOString() },
        }));
      }
    }

    // Relances de démarrage : deux, pas plus, et seulement pour un compte récent.
    const age = (now.getTime() - owner.createdAt.getTime()) / DAY;
    const { connectEbayDays, firstListingDays, windowDays } = emailConfig.onboarding;
    if (deps.ebayConfigured() && !ebay && age >= connectEbayDays && age < connectEbayDays + windowDays) {
      count(await emails.enqueue(sql, { template: "onboarding_connect_ebay", key: accountId, accountId, userId: owner.id, vars: {} }));
    }
    if (ebay && age >= firstListingDays && age < firstListingDays + windowDays) {
      const [published] = await sql<{ n: number }[]>`select count(*)::int as n from listings`;
      if (published!.n === 0) {
        const quota = await quotaState(sql, now);
        count(await emails.enqueue(sql, { template: "onboarding_first_listing", key: accountId, accountId, userId: owner.id, vars: { available: quota.remaining } }));
      }
    }

    // Commandes à préparer : à 8 h, heure locale de chacun, pour ceux qui l'ont demandé.
    const orders = await sql<{ number: string; cards: number }[]>`
      select o.external_id as number, coalesce(sum(l.qty), 0)::int as cards
        from orders o left join order_lines l on l.order_id = o.id
       where o.fulfillment_status = 'PENDING'
       group by o.id order by min(o.created_at) limit 50`;
    if (orders.length > 0) {
      const members = await root<{ id: string }[]>`select id from auth_users where "accountId" = ${accountId} and "emailVerified" order by "createdAt"`;
      for (const member of members) {
        const [prefs] = await sql<{ timezone: string | null }[]>`select timezone from user_preferences where user_id = ${member.id}`;
        const timeZone = safeTimeZone(prefs?.timezone);
        const at = localParts(now, timeZone).hour < emailConfig.ordersDigestHour ? localTimeOn(now, timeZone, emailConfig.ordersDigestHour) : now;
        count(await emails.enqueue(sql, {
          template: "orders_digest", key: `${accountId}:${localDate(now, timeZone)}`, accountId, userId: member.id, vars: { orders }, sendAfter: at,
        }));
      }
    }
    return c.json({ queued });
  });

  // ───────────────────────── Préférences ─────────────────────────

  const preferencesView = async (userId: string, accountId: string, email: string) => {
    const prefs = await getEmailPreferences(root, userId, accountId);
    return {
      categories: prefs.categories,
      mandatory: MANDATORY_CATEGORIES.filter(categoryAvailable),
      marketingConsent: prefs.marketingConsent,
      address: { email, ...(await addressStatus(root, email)) },
      delivery: emails.kind(),
    };
  };

  app.get("/api/email/preferences", async (c) => {
    const user = sessionUser(c);
    return c.json(await preferencesView(user.id, c.var.accountId, user.email));
  });

  app.put("/api/email/preferences", async (c) => {
    const user = sessionUser(c);
    const body = await parseJsonBody(c, preferencesBody);
    const change = Object.fromEntries(Object.entries(body.categories).filter(([id]) => id in CATEGORIES)) as Partial<Record<CategoryId, boolean>>;
    await setEmailPreferences(root, { accountId: c.var.accountId, userId: user.id, change, source: "settings", locale: user.locale });
    return c.json(await preferencesView(user.id, c.var.accountId, user.email));
  });

  /** L'utilisateur a réglé le problème de son adresse (boîte réactivée) : elle peut recevoir à nouveau. */
  app.post("/api/email/address/retry", async (c) => {
    const user = sessionUser(c);
    await clearSuppression(root, user.email);
    return c.json(await preferencesView(user.id, c.var.accountId, user.email));
  });

  // ───────────────────────── Désinscription sans connexion ─────────────────────────

  /**
   * Désinscription d'une catégorie depuis le lien d'un e-mail, ou en un clic par le client de messagerie
   * (List-Unsubscribe-Post). Le lien est signé ; il ne désabonne que sa catégorie, et jamais d'une catégorie obligatoire.
   */
  app.post("/api/public/email/unsubscribe", async (c) => {
    const body = await parseJsonBody(c, unsubscribeBody);
    let claim: { accountId: string; userId: string; category: CategoryId } | null;
    if ("t" in body) {
      claim = verifyUnsubscribeToken(emails.settings().secret, body.t);
    } else {
      claim = secretEquals(body.s, legacyRecapSignature(deps.token, body.a, body.u)) ? { accountId: body.a, userId: body.u, category: "product" } : null;
    }
    if (!claim || !CATEGORIES[claim.category] || CATEGORIES[claim.category].mandatory) {
      throw new HttpError(403, "INVALID_LINK", "this unsubscribe link is not valid");
    }
    const [user] = await root`select 1 from auth_users where id = ${claim.userId} and "accountId" = ${claim.accountId}`;
    if (user) await setEmailPreferences(root, { accountId: claim.accountId, userId: claim.userId, change: { [claim.category]: false }, source: "unsubscribe" });
    return c.json({ ok: true, category: claim.category });
  });

  // ───────────────────────── Retours du service d'envoi ─────────────────────────

  /** Webhook de Resend : rebonds et plaintes. Signature vérifiée avec RESEND_WEBHOOK_SECRET. */
  app.post("/api/public/email/webhook", async (c) => {
    const secret = process.env.RESEND_WEBHOOK_SECRET?.trim();
    if (!secret) throw new HttpError(503, "NOT_CONFIGURED", "RESEND_WEBHOOK_SECRET is not set");
    const body = await c.req.text();
    const valid = verifyWebhookSignature(secret, { id: c.req.header("svix-id") ?? null, timestamp: c.req.header("svix-timestamp") ?? null, signature: c.req.header("svix-signature") ?? null }, body);
    if (!valid) throw new HttpError(401, "BAD_SIGNATURE", "invalid webhook signature");
    let event: ProviderEvent;
    try {
      event = JSON.parse(body) as ProviderEvent;
    } catch {
      throw new HttpError(400, "VALIDATION_ERROR", "body must be JSON");
    }
    return c.json(await handleProviderEvent(root, event));
  });

  // ───────────────────────── Changement d'adresse ─────────────────────────

  /**
   * Demande de changement d'adresse (mot de passe exigé) : un lien de confirmation à la nouvelle adresse (24 heures),
   * un e-mail à l'ancienne avec de quoi bloquer le changement (7 jours).
   */
  app.post("/api/account/email", async (c) => {
    const user = sessionUser(c);
    const body = await parseJsonBody(c, emailChangeBody);
    const email = body.email.trim().toLowerCase();
    if (!(await deps.verifyPassword(user.id, body.password))) throw new HttpError(403, "WRONG_PASSWORD", "mot de passe incorrect");
    if (email === user.email.toLowerCase()) throw new HttpError(409, "SAME_EMAIL", "c'est déjà l'adresse du compte");
    // Comme à l'inscription, l'écran ne dit pas si une adresse est déjà prise : la confirmation échouera simplement.
    const confirm = randomBytes(24).toString("base64url");
    const block = randomBytes(24).toString("base64url");
    const now = Date.now();
    await root`update email_change_requests set cancelled_at = now() where user_id = ${user.id} and confirmed_at is null and blocked_at is null and cancelled_at is null`;
    const [request] = await root<{ id: string }[]>`
      insert into email_change_requests (account_id, user_id, old_email, new_email, confirm_token_hash, block_token_hash, confirm_expires_at, block_expires_at)
      values (${c.var.accountId}, ${user.id}, ${user.email.toLowerCase()}, ${email}, ${hashToken(confirm)}, ${hashToken(block)},
              ${new Date(now + emailConfig.links.emailChangeConfirm * 60_000)}, ${new Date(now + emailConfig.links.emailChangeBlock * 60_000)})
      returning id`;
    const base = deps.baseUrl();
    await emails.enqueue(root, {
      template: "email_change_old", key: request!.id, accountId: c.var.accountId, to: user.email, locale: user.locale,
      vars: { newEmailMasked: maskEmail(email) }, secret: { blockUrl: new URL(`/email/change/block?token=${block}`, base).toString() },
    });
    await emails.sendNow({
      template: "email_change_new", key: request!.id, accountId: c.var.accountId, to: email, locale: user.locale, vars: {},
      secret: { url: new URL(`/email/change/confirm?token=${confirm}`, base).toString() },
    });
    return c.json({ ok: true, pending: maskEmail(email) });
  });

  /** Lien reçu à la nouvelle adresse : l'adresse du compte change, déjà vérifiée. */
  app.post("/api/public/email/change/confirm", async (c) => {
    const { token } = await parseJsonBody(c, tokenBody);
    const [request] = await root<{ id: string; userId: string; newEmail: string; oldEmail: string }[]>`
      select id, user_id, new_email, old_email from email_change_requests
       where confirm_token_hash = ${hashToken(token)} and confirmed_at is null and blocked_at is null and cancelled_at is null and confirm_expires_at > now()`;
    if (!request) throw new HttpError(410, "LINK_EXPIRED", "ce lien a expiré ou a déjà servi");
    const [taken] = await root`select 1 from auth_users where lower(email) = ${request.newEmail} and id <> ${request.userId}`;
    if (taken) throw new HttpError(409, "EMAIL_TAKEN", "cette adresse est déjà utilisée par un autre compte");
    await root.begin(async (tx) => {
      await tx`update auth_users set email = ${request.newEmail}, "emailVerified" = true, "updatedAt" = now() where id = ${request.userId}`;
      await tx`update email_change_requests set confirmed_at = now() where id = ${request.id}`;
    });
    return c.json({ ok: true });
  });

  /**
   * « Ce n'est pas moi », depuis l'ancienne adresse : le changement est annulé (l'ancienne adresse revient s'il avait
   * déjà eu lieu), toutes les sessions sont fermées et un nouveau mot de passe est exigé.
   */
  app.post("/api/public/email/change/block", async (c) => {
    const { token } = await parseJsonBody(c, tokenBody);
    const [request] = await root<{ id: string; userId: string; oldEmail: string }[]>`
      select id, user_id, old_email from email_change_requests
       where block_token_hash = ${hashToken(token)} and blocked_at is null and block_expires_at > now()`;
    if (!request) throw new HttpError(410, "LINK_EXPIRED", "ce lien a expiré ou a déjà servi");
    await root.begin(async (tx) => {
      await tx`update email_change_requests set blocked_at = now() where id = ${request.id}`;
      await tx`update auth_users set email = ${request.oldEmail}, "emailVerified" = true, "updatedAt" = now() where id = ${request.userId}`;
    });
    await deps.lockAndReset(request.userId, request.oldEmail);
    return c.json({ ok: true });
  });

  // ───────────────────────── Exports de données ─────────────────────────

  /** Demande un export : préparé en arrière-plan, annoncé par e-mail, téléchargeable connecté pendant 7 jours. */
  app.post("/api/account/exports", async (c) => {
    const user = sessionUser(c);
    const [pending] = await sql<{ id: string }[]>`select id from data_exports where status = 'pending'`;
    if (pending) return c.json({ id: pending.id, status: "pending" }, 202);
    const [created] = await sql<{ id: string }[]>`insert into data_exports (requested_by) values (${user.id}) returning id`;
    return c.json({ id: created!.id, status: "pending" }, 202);
  });

  app.get("/api/account/exports", async (c) => c.json({
    exports: await sql`
      select id, status, size_bytes, created_at, ready_at, expires_at from data_exports
       where status <> 'failed' and (expires_at is null or expires_at > now()) order by created_at desc limit 5`,
  }));

  app.get("/api/account/exports/:id", async (c) => {
    sessionUser(c);
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) throw new HttpError(404, "NOT_FOUND", "no such export");
    const [row] = await sql<{ content: Buffer | null; createdAt: Date }[]>`
      select content, created_at from data_exports where id = ${id.data} and status = 'ready' and expires_at > now()`;
    if (!row?.content) throw new HttpError(404, "NOT_FOUND", "this export is not available");
    const day = row.createdAt.toISOString().slice(0, 10);
    return new Response(new Uint8Array(gunzipSync(row.content)), {
      headers: { "Content-Type": "application/json; charset=utf-8", "Content-Disposition": `attachment; filename="dexlane-donnees-${day}.json"` },
    });
  });

  // ───────────────────────── Évolution des conditions ─────────────────────────

  /**
   * L'administrateur annonce une évolution des conditions ou des prix : un e-mail à chaque utilisateur, au moins
   * `termsChangeNoticeDays` jours avant la date d'effet.
   */
  app.post("/api/admin/email/terms-change", async (c) => {
    const user = sessionUser(c);
    if (user.role !== "admin") throw new HttpError(403, "FORBIDDEN", "réservé à l'administrateur");
    const body = await parseJsonBody(c, termsBody);
    const effective = new Date(`${body.effectiveDate}T00:00:00Z`);
    const earliest = new Date(Date.now() + emailConfig.termsChangeNoticeDays * DAY);
    if (effective.getTime() < new Date(earliest.toISOString().slice(0, 10)).getTime()) {
      throw new HttpError(422, "NOTICE_TOO_SHORT", `la date d'effet doit être au moins ${emailConfig.termsChangeNoticeDays} jours plus tard`, { earliest: earliest.toISOString().slice(0, 10) });
    }
    const announcement = randomBytes(8).toString("hex");
    const users = await root<{ id: string; accountId: string }[]>`
      select id, "accountId" as account_id from auth_users where "accountId" is not null and "emailVerified" and coalesce(banned, false) = false`;
    for (const u of users) {
      await emails.enqueue(root, {
        template: "terms_or_price_change", key: announcement, accountId: u.accountId, userId: u.id,
        vars: { kind: body.kind, changes: body.changes, effectiveDate: effective.toISOString() },
      });
    }
    await root`
      insert into audit_events (account_id, actor, action, entity, entity_id, after)
      values (${c.var.accountId}, ${`admin:${user.email}`}, 'terms_change_announced', 'instance', ${announcement},
              ${root.json({ kind: body.kind, effectiveDate: body.effectiveDate, recipients: users.length })})`;
    return c.json({ id: announcement, recipients: users.length }, 201);
  });
}

/** Un navigateur, tel que le dit son agent utilisateur : « Firefox », « macOS ». Rien de plus précis. */
export function describeUserAgent(ua: string | null | undefined): { browser: string | null; system: string | null } {
  const s = ua ?? "";
  const browser = /Edg\//.test(s) ? "Edge" : /OPR\/|Opera/.test(s) ? "Opera" : /Firefox\//.test(s) ? "Firefox"
    : /Chrome\/|CriOS\//.test(s) ? "Chrome" : /Safari\//.test(s) ? "Safari" : null;
  const system = /iPhone|iPad|iPod/.test(s) ? "iOS" : /Android/.test(s) ? "Android" : /Mac OS X|Macintosh/.test(s) ? "macOS"
    : /Windows/.test(s) ? "Windows" : /CrOS/.test(s) ? "ChromeOS" : /Linux/.test(s) ? "Linux" : null;
  return { browser, system };
}

/** Le quota du mois vient de franchir 80 % ou 100 % : l'e-mail au propriétaire (une fois par mois et par seuil). */
export async function enqueueQuotaEmail(
  emails: Emails, root: Db, sql: Db, accountId: string,
  alert: { level: 80 | 100; state: { month: string; used: number; included: number | null; packCards: number; limit: number | null; limits: { pack: { cards: number; priceCents: number } | null } } },
): Promise<void> {
  const owner = await accountOwner(root, accountId);
  if (!owner || alert.state.limit === null) return;
  const renewsOn = nextQuotaMonth(alert.state.month);
  const month = alert.state.month.slice(0, 7);
  if (alert.level === 80) {
    // La réserve : ce qui reste des cartes des packs du mois.
    const included = alert.state.included ?? alert.state.limit;
    const reserve = Math.max(0, alert.state.packCards - Math.max(0, alert.state.used - included));
    await emails.enqueue(sql, {
      template: "quota_80", key: `${accountId}:${month}`, accountId, userId: owner.id,
      vars: { used: alert.state.used, quota: included, reserve, renewsOn },
    });
  } else {
    await emails.enqueue(sql, {
      template: "quota_reached", key: `${accountId}:${month}`, accountId, userId: owner.id,
      vars: { renewsOn, pack: alert.state.limits.pack ? { cards: alert.state.limits.pack.cards, priceCents: alert.state.limits.pack.priceCents } : null, upgradePlan: null },
    });
  }
}

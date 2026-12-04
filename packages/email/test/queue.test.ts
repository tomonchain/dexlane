import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { OWNER_ACCOUNT_ID, type Db } from "@dexlane/db";
import { useTestDb } from "@dexlane/db/testing";
import {
  addressStatus, enqueueEmail, getEmailPreferences, handleProviderEvent, openEditionCategories, processEmailQueue, sendEmailNow, setEmailPreferences, unsubscribeToken,
  verifyUnsubscribeToken, verifyWebhookSignature, type EmailTransport, type OutgoingEmail,
} from "../src";
import { createHmac } from "node:crypto";

const sql = useTestDb("email");
const settings = { baseUrl: "https://dexlane.example", secret: "secret-de-test-assez-long" };

function fakeTransport(opts: { fail?: number } = {}) {
  const sent: OutgoingEmail[] = [];
  let failures = opts.fail ?? 0;
  const transport: EmailTransport = {
    name: "test",
    async send(mail) {
      if (failures > 0) {
        failures--;
        throw new Error("service indisponible");
      }
      sent.push(mail);
      return { id: `re_${sent.length}` };
    },
  };
  return { transport, sent };
}

async function user(db: Db, opts: { email?: string; timezone?: string; locale?: string } = {}) {
  const [account] = await db<{ id: string }[]>`insert into accounts default values returning id`;
  const id = randomUUID();
  await db`insert into auth_users (id, name, email, "emailVerified", "accountId", locale) values (${id}, 'Vendeur', ${opts.email ?? `${id}@exemple.fr`}, true, ${account!.id}, ${opts.locale ?? null})`;
  if (opts.timezone) await db`insert into user_preferences (account_id, user_id, timezone) values (${account!.id}, ${id}, ${opts.timezone})`;
  return { accountId: account!.id, userId: id, email: opts.email ?? `${id}@exemple.fr` };
}

/** Un mardi à 10 h, heure de Paris. */
// Bien après l'heure réelle : un e-mail mis en file sans date est dû tout de suite, et la file, réglée sur ces heures,
// doit le trouver dû (#172). Seuls les écarts entre les heures comptent.
const MORNING = new Date("2036-12-01T09:00:00Z");
const run = (transport: EmailTransport, now = MORNING) => processEmailQueue({ root: sql, transport, settings, now: () => now });

describe("file d'envoi", () => {
  it("un même événement rejoué n'envoie qu'un e-mail", async () => {
    const u = await user(sql);
    const input = { template: "password_changed", key: "evt-1", accountId: u.accountId, userId: u.userId, vars: { at: MORNING.toISOString() } };
    expect((await enqueueEmail(sql, input)).status).toBe("queued");
    expect((await enqueueEmail(sql, input)).status).toBe("duplicate");
    const { transport, sent } = fakeTransport();
    await run(transport);
    await enqueueEmail(sql, input);
    await run(transport);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe(u.email);
    expect(sent[0]!.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    const [row] = await sql<{ status: string; providerId: string }[]>`select status, provider_id from email_log`;
    expect(row).toEqual({ status: "sent", providerId: "re_1" });
  });

  it("l'e-mail s'écrit dans la langue de l'utilisateur, relue à l'envoi ; une adresse figée prend celle de l'expéditeur (#217)", async () => {
    const u = await user(sql, { locale: "en" });
    const french = await user(sql);
    const unknown = await user(sql, { locale: "xx" });
    const at = MORNING.toISOString();
    await enqueueEmail(sql, { template: "password_changed", key: "en-1", accountId: u.accountId, userId: u.userId, vars: { at } });
    await enqueueEmail(sql, { template: "password_changed", key: "fr-1", accountId: french.accountId, userId: french.userId, vars: { at } });
    await enqueueEmail(sql, { template: "password_changed", key: "xx-1", accountId: unknown.accountId, userId: unknown.userId, vars: { at } });
    // Invitation : la personne invitée n'a pas encore de compte, l'e-mail part dans la langue de qui l'invite.
    await enqueueEmail(sql, { template: "team_invitation", key: "inv-1", accountId: u.accountId, to: "Invitee@Example.com", locale: "en", vars: { inviter: u.email }, secret: { url: "https://dexlane.example/join?token=x" } });
    // La langue change avant l'envoi : c'est la nouvelle qui vaut.
    await sql`update auth_users set locale = 'en' where id = ${french.userId}`;
    const { transport, sent } = fakeTransport();
    await run(transport);
    const subjectTo = (address: string) => sent.find((m) => m.to === address)?.subject;
    expect(subjectTo(u.email)).toBe("Your password was changed");
    expect(subjectTo(french.email)).toBe("Your password was changed");
    expect(subjectTo(unknown.email)).toBe("Ton mot de passe a été modifié");
    expect(subjectTo("invitee@example.com")).toBe("You are invited to Dexlane");
    expect(sent.find((m) => m.to === u.email)!.text).toContain("The Dexlane team");

    const now = fakeTransport();
    await sendEmailNow({ root: sql, transport: now.transport, settings }, { template: "verify_email", key: "v-1", accountId: u.accountId, userId: u.userId, vars: {}, secret: { url: "https://dexlane.example/verify?token=x" } });
    expect(now.sent[0]!.subject).toBe("Confirm your email address");
  });

  it("le consentement à la lettre d'information garde le texte lu, dans sa langue", async () => {
    const u = await user(sql, { locale: "en" });
    // La lettre d'information n'existe que si l'édition l'ouvre.
    openEditionCategories(["marketing"]);
    try {
      await setEmailPreferences(sql, { accountId: u.accountId, userId: u.userId, change: { marketing: true }, source: "settings", locale: "en" });
      await setEmailPreferences(sql, { accountId: u.accountId, userId: u.userId, change: { marketing: false }, source: "settings" });
    } finally {
      openEditionCategories([]);
    }
    const rows = await sql<{ text: string }[]>`select text from email_consents where user_id = ${u.userId} order by created_at`;
    expect(rows.map((r) => r.text)).toEqual(["I want to receive Dexlane news (one email a month at most).", "Je veux recevoir les nouveautés de Dexlane (un e-mail par mois au maximum)."]);
  });

  it("une catégorie désactivée n'envoie plus rien ; une catégorie obligatoire envoie toujours", async () => {
    const u = await user(sql);
    await setEmailPreferences(sql, { accountId: u.accountId, userId: u.userId, change: { operations: false, security: false } as never, source: "settings" });
    const prefs = await getEmailPreferences(sql, u.userId, u.accountId);
    expect(prefs.categories.operations).toBe(false);
    expect(prefs.categories.product).toBe(true);
    expect(prefs.categories.digest).toBe(false);

    const skipped = await enqueueEmail(sql, { template: "quota_80", key: "m1", accountId: u.accountId, userId: u.userId, vars: { used: 8, quota: 10, reserve: 0, renewsOn: "2036-12-01" } });
    expect(skipped).toEqual({ status: "skipped", reason: "preference" });
    await enqueueEmail(sql, { template: "password_changed", key: "e1", accountId: u.accountId, userId: u.userId, vars: { at: MORNING.toISOString() } });
    // Désactivée après la mise en file : vérifiée encore à l'envoi.
    await enqueueEmail(sql, { template: "monthly_recap", key: "r1", accountId: u.accountId, userId: u.userId, vars: { period: "2026-11", published: 1, sold: 1, timeSavedMinutes: 3 } });
    await setEmailPreferences(sql, { accountId: u.accountId, userId: u.userId, change: { product: false }, source: "settings" });
    const { transport, sent } = fakeTransport();
    const report = await run(transport);
    expect(sent.map((m) => m.tags[0]!.value)).toEqual(["password_changed"]);
    expect(report.cancelled).toBe(1);
  });

  it("le lien de désinscription ne désabonne que sa catégorie, et ne se falsifie pas", async () => {
    const u = await user(sql);
    await enqueueEmail(sql, { template: "monthly_recap", key: "r1", accountId: u.accountId, userId: u.userId, vars: { period: "2026-11", published: 1, sold: 1, timeSavedMinutes: 3 } });
    const { transport, sent } = fakeTransport();
    await run(transport);
    const link = /List-Unsubscribe/.test(Object.keys(sent[0]!.headers).join()) ? sent[0]!.headers["List-Unsubscribe"]! : "";
    const token = new URL(link.slice(1, -1)).searchParams.get("t")!;
    const claim = verifyUnsubscribeToken(settings.secret, token);
    expect(claim).toEqual({ accountId: u.accountId, userId: u.userId, category: "product" });
    expect(verifyUnsubscribeToken("autre-secret", token)).toBeNull();
    const forged = unsubscribeToken("autre-secret", { ...claim!, category: "operations" });
    expect(verifyUnsubscribeToken(settings.secret, forged)).toBeNull();
    await setEmailPreferences(sql, { accountId: claim!.accountId, userId: claim!.userId, change: { [claim!.category]: false }, source: "unsubscribe" });
    const prefs = await getEmailPreferences(sql, u.userId, u.accountId);
    expect(prefs.categories).toMatchObject({ product: false, operations: true });
  });

  it("au plus 2 e-mails non obligatoires par jour : le troisième part le lendemain à 8 h", async () => {
    const u = await user(sql);
    for (const key of ["a", "b", "c"]) {
      await enqueueEmail(sql, { template: "monthly_recap", key, accountId: u.accountId, userId: u.userId, vars: { period: "2026-11", published: 1, sold: 1, timeSavedMinutes: 3 } });
    }
    await enqueueEmail(sql, { template: "password_changed", key: "s", accountId: u.accountId, userId: u.userId, vars: { at: MORNING.toISOString() } });
    const { transport, sent } = fakeTransport();
    const report = await run(transport);
    expect(sent).toHaveLength(3);
    expect(report.deferred).toBe(1);
    const [later] = await sql<{ sendAfter: Date }[]>`select send_after from email_log where status = 'queued'`;
    // Le lendemain, 8 h à Paris (7 h UTC en hiver).
    expect(later!.sendAfter.toISOString()).toBe("2036-12-02T07:00:00.000Z");
    await run(transport, new Date("2036-12-02T07:01:00Z"));
    expect(sent).toHaveLength(4);
  });

  it("plages d'envoi : un e-mail non urgent attend 8 h locale ; la sécurité et la connexion eBay perdue partent tout de suite", async () => {
    const u = await user(sql, { timezone: "America/New_York" });
    const night = new Date("2036-12-01T09:00:00Z"); // 4 h à New York
    await enqueueEmail(sql, { template: "ebay_token_expiring", key: "t", accountId: u.accountId, userId: u.userId, vars: { expiresAt: "2036-12-30T00:00:00Z" } });
    await enqueueEmail(sql, { template: "ebay_disconnected", key: "d", accountId: u.accountId, userId: u.userId, vars: { since: night.toISOString(), cause: "expired" } });
    await enqueueEmail(sql, { template: "new_device_login", key: "n", accountId: u.accountId, userId: u.userId, vars: { at: night.toISOString(), browser: "Firefox", system: "Linux", country: "US" } });
    const { transport, sent } = fakeTransport();
    await run(transport, night);
    expect(sent.map((m) => m.tags[0]!.value).sort()).toEqual(["ebay_disconnected", "new_device_login"]);
    const [waiting] = await sql<{ sendAfter: Date }[]>`select send_after from email_log where status = 'queued'`;
    expect(waiting!.sendAfter.toISOString()).toBe("2036-12-01T13:00:00.000Z"); // 8 h à New York
    // Après 21 h : le lendemain matin, celui qui attendait déjà compris.
    await enqueueEmail(sql, { template: "ebay_token_expiring", key: "t2", accountId: u.accountId, userId: u.userId, vars: { expiresAt: "2036-12-30T00:00:00Z" } });
    await run(transport, new Date("2036-12-02T03:00:00Z")); // 22 h à New York
    const rows = await sql<{ dedupKey: string; sendAfter: Date }[]>`select dedup_key, send_after from email_log where status = 'queued' order by dedup_key`;
    expect(rows.map((r) => [r.dedupKey, r.sendAfter.toISOString()])).toEqual([["t", "2036-12-02T13:00:00.000Z"], ["t2", "2036-12-02T13:00:00.000Z"]]);
  });

  it("un échec d'envoi est réessayé plus tard, puis abandonné ; le lien à jeton n'est jamais gardé", async () => {
    const u = await user(sql);
    await enqueueEmail(sql, {
      template: "email_change_old", key: "c1", accountId: u.accountId, userId: u.userId,
      vars: { newEmailMasked: "a***e@e***e.fr" }, secret: { blockUrl: "https://dexlane.example/email/change/block?token=secret" },
    });
    const [stored] = await sql<{ payload: Record<string, unknown> }[]>`select payload from email_log`;
    expect(JSON.stringify(stored!.payload)).not.toContain("token=secret");

    const { transport, sent } = fakeTransport({ fail: 1 });
    expect((await run(transport)).retried).toBe(1);
    const [retry] = await sql<{ status: string; attempts: number; sendAfter: Date; error: string }[]>`select status, attempts, send_after, error from email_log`;
    expect(retry).toMatchObject({ status: "queued", attempts: 1, error: "service indisponible" });
    expect(retry!.sendAfter.getTime()).toBe(MORNING.getTime() + 60_000);
    await run(transport, new Date(MORNING.getTime() + 61_000));
    expect(sent[0]!.text).toContain("token=secret");
    const [done] = await sql<{ status: string; secret: unknown }[]>`select status, secret from email_log`;
    expect(done).toEqual({ status: "sent", secret: null });

    // Toujours en échec : abandonné après la dernière tentative.
    const failing = fakeTransport({ fail: 100 });
    await enqueueEmail(sql, { template: "password_changed", key: "c2", accountId: u.accountId, userId: u.userId, vars: { at: MORNING.toISOString() } });
    let now = MORNING;
    for (let i = 0; i < 8; i++) {
      await run(failing.transport, now);
      now = new Date(now.getTime() + 13 * 3600_000);
    }
    const [abandoned] = await sql<{ status: string; attempts: number }[]>`select status, attempts from email_log where dedup_key = 'c2'`;
    expect(abandoned).toEqual({ status: "failed", attempts: 6 });
  });

  it("envoi immédiat : journalisé, dédupliqué, sans le lien dans le journal", async () => {
    const u = await user(sql);
    const { transport, sent } = fakeTransport();
    const deps = { root: sql, transport, settings };
    const input = { template: "verify_email", key: `${u.accountId}:${u.email}:abc`, accountId: u.accountId, userId: u.userId, vars: {}, secret: { url: "https://dexlane.example/verify?token=xyz" } };
    expect(await sendEmailNow(deps, input)).toBe("sent");
    expect(await sendEmailNow(deps, input)).toBe("duplicate");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.html).toContain("token=xyz");
    const [row] = await sql<{ status: string; payload: unknown }[]>`select status, payload from email_log`;
    expect(row).toEqual({ status: "sent", payload: {} });
  });
});

describe("rebonds et plaintes", () => {
  it("rebond définitif : l'adresse est invalide et ne reçoit plus rien, même la sécurité", async () => {
    const u = await user(sql, { email: "perdu@exemple.fr" });
    await handleProviderEvent(sql, { type: "email.bounced", data: { email_id: "re_x", to: ["Perdu@Exemple.fr"], bounce: { type: "Permanent", subType: "General" } } });
    expect((await addressStatus(sql, "perdu@exemple.fr")).invalid).toBe(true);
    await enqueueEmail(sql, { template: "password_changed", key: "x", accountId: u.accountId, userId: u.userId, vars: { at: MORNING.toISOString() } });
    const { transport, sent } = fakeTransport();
    expect((await run(transport)).suppressed).toBe(1);
    expect(sent).toHaveLength(0);
    // Un rebond temporaire ne change rien.
    await handleProviderEvent(sql, { type: "email.bounced", data: { to: ["autre@exemple.fr"], bounce: { type: "Transient" } } });
    expect((await addressStatus(sql, "autre@exemple.fr")).invalid).toBe(false);
  });

  it("plainte pour spam : désabonnement de toutes les catégories désactivables, la sécurité continue", async () => {
    const u = await user(sql, { email: "fache@exemple.fr" });
    await setEmailPreferences(sql, { accountId: u.accountId, userId: u.userId, change: { digest: true }, source: "settings" });
    await handleProviderEvent(sql, { type: "email.complained", data: { to: ["fache@exemple.fr"] } });
    const prefs = await getEmailPreferences(sql, u.userId, u.accountId);
    expect(prefs.categories).toEqual({ operations: false, product: false, digest: false });
    await enqueueEmail(sql, { template: "password_changed", key: "x", accountId: u.accountId, userId: u.userId, vars: { at: MORNING.toISOString() } });
    const { transport, sent } = fakeTransport();
    await run(transport);
    expect(sent).toHaveLength(1);
  });

  it("signature du webhook (format Svix)", () => {
    const secret = `whsec_${Buffer.from("cle-du-webhook").toString("base64")}`;
    const body = JSON.stringify({ type: "email.bounced" });
    const now = new Date("2036-12-01T09:00:00Z");
    const timestamp = String(Math.floor(now.getTime() / 1000));
    const sign = (k: string) => createHmac("sha256", Buffer.from(k)).update(`msg_1.${timestamp}.${body}`).digest("base64");
    const headers = { id: "msg_1", timestamp, signature: `v1,${sign("autre")} v1,${sign("cle-du-webhook")}` };
    expect(verifyWebhookSignature(secret, headers, body, now)).toBe(true);
    expect(verifyWebhookSignature(secret, headers, `${body} `, now)).toBe(false);
    expect(verifyWebhookSignature(secret, { ...headers, signature: `v1,${sign("autre")}` }, body, now)).toBe(false);
    expect(verifyWebhookSignature(secret, headers, body, new Date(now.getTime() + 10 * 60_000))).toBe(false);
  });

  it("un e-mail du compte d'installation sans utilisateur reste possible (adresse figée)", async () => {
    await enqueueEmail(sql, { template: "team_invitation", key: "inv-1", accountId: OWNER_ACCOUNT_ID, to: "Invite@Exemple.fr", vars: { inviter: "Boutique" }, secret: { url: "https://dexlane.example/join?token=t" } });
    const { transport, sent } = fakeTransport();
    await run(transport);
    expect(sent[0]!.to).toBe("invite@exemple.fr");
  });
});

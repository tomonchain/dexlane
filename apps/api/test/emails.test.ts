import { createHmac } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { localParts, localTimeOn } from "@dexlane/email";
import { testDatabaseUrl, useTestDb } from "@dexlane/db/testing";
import { createApp } from "../src/app";
import { apiEdition } from "../src/edition";
import type { Mail } from "../src/mailer";

/*
 * Notifications par e-mail (#156), de bout en bout : sécurité du compte, désinscription sans connexion, retours du
 * service d'envoi, exports, suppression différée, connexion eBay perdue, commandes à préparer.
 */

const sql = useTestDb("api");
const TOKEN = "test-token-0123456789abcdef";
const BASE = "https://dexlane.test";
const WEBHOOK_SECRET = `whsec_${Buffer.from("cle-du-webhook-de-test").toString("base64")}`;
const mails: Mail[] = [];
const errors: unknown[] = [];
/** La tâche de la file passe demain à 10 h, heure de Paris (dans la plage d'envoi), sauf quand un test fixe l'heure. */
let clock: Date | null = null;
const app = createApp({
  sql, token: TOKEN, recognizer: () => { throw new Error("no scan here"); }, databaseUrl: testDatabaseUrl("api"), baseUrl: BASE,
  mailer: { send: async (mail) => void mails.push(mail) }, onError: (e) => errors.push(e),
  now: () => clock ?? localTimeOn(new Date(), "Europe/Paris", 10, 1),
});

beforeEach(() => {
  mails.length = 0;
  errors.length = 0;
  clock = null;
  process.env.RESEND_WEBHOOK_SECRET = WEBHOOK_SECRET;
});
afterAll(() => void delete process.env.RESEND_WEBHOOK_SECRET);

let seq = 0;
async function req(method: string, path: string, opts: { body?: unknown; cookie?: string; account?: string; headers?: Record<string, string>; raw?: string } = {}) {
  const headers: Record<string, string> = { Authorization: `Bearer ${TOKEN}`, Origin: BASE, ...opts.headers };
  if (opts.cookie !== undefined) Object.assign(headers, { Cookie: opts.cookie, "X-Dexlane-Browser": "1" });
  if (opts.account) headers["X-Dexlane-Account"] = opts.account;
  if (method === "POST" && !path.startsWith("/api/auth/")) headers["Idempotency-Key"] = `mail-key-${++seq}`;
  if (opts.body !== undefined || opts.raw !== undefined) headers["Content-Type"] = "application/json";
  const res = await app.request(path, { method, headers, body: opts.raw ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body)), redirect: "manual" });
  const setCookies = res.headers.getSetCookie().map((c) => c.split(";")[0]!);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: res.status, cookie: setCookies.join("; "), setCookies, location: res.headers.get("location"), json: (await res.json().catch(() => null)) as any };
}
const linkIn = (mail: Mail) => {
  const url = new URL(mail.text.match(/https:\/\/\S+/)![0]);
  return url.pathname + url.search;
};
const subjects = () => mails.map((m) => m.subject);
const processQueue = async () => (await req("POST", "/api/emails/process")).json;

async function register(email: string, password = "un-bon-mot-de-passe") {
  expect((await req("POST", "/api/auth/sign-up/email", { body: { name: email.split("@")[0], email, password, callbackURL: "/signup/verify" } })).status).toBe(200);
  const verified = await req("GET", linkIn(mails.at(-1)!));
  const account = await req("GET", "/api/account", { cookie: verified.cookie });
  mails.length = 0;
  return { cookie: verified.cookie, accountId: account.json.accountId as string, email };
}

const signIn = (email: string, password: string, headers: Record<string, string> = {}) =>
  req("POST", "/api/auth/sign-in/email", { body: { email, password }, headers });

describe("security e-mails", () => {
  it("sends the confirmation link right away, with the catalogue text", async () => {
    await req("POST", "/api/auth/sign-up/email", { body: { name: "Lou", email: "lou@example.com", password: "un-bon-mot-de-passe", callbackURL: "/signup/verify" } });
    expect(mails).toHaveLength(1);
    expect(mails[0]!.subject).toBe("Confirme ton adresse e-mail");
    expect(mails[0]!.text).toContain("Bienvenue sur Dexlane ! Confirme ton adresse pour activer ton compte. Ce lien est valable 24 heures.");
    expect(mails[0]!.headers).toEqual({});
    // Le lien n'est pas gardé dans le journal.
    const [log] = await sql<{ template: string; status: string; payload: unknown }[]>`select template, status, payload from email_log`;
    expect(log).toEqual({ template: "verify_email", status: "sent", payload: {} });
  });

  it("answers the same on screen for a known and an unknown address when resetting a password", async () => {
    await register("connue@example.com");
    const known = await req("POST", "/api/auth/request-password-reset", { body: { email: "connue@example.com", redirectTo: "/reset-password" } });
    const unknown = await req("POST", "/api/auth/request-password-reset", { body: { email: "inconnue@example.com", redirectTo: "/reset-password" } });
    expect([known.status, known.json]).toEqual([unknown.status, unknown.json]);
    expect(subjects()).toEqual(["Réinitialise ton mot de passe"]);
    expect(mails[0]!.text).toContain("Ce lien est valable 30 minutes et ne fonctionne qu'une fois.");
    const [verification] = await sql<{ minutes: number }[]>`
      select round(extract(epoch from "expiresAt" - now()) / 60)::int as minutes from auth_verifications where identifier like 'reset-password:%'`;
    expect(verification!.minutes).toBe(30);
  });

  it("tells the user their password changed, after a change and after a reset", async () => {
    const u = await register("mdp@example.com");
    expect((await req("POST", "/api/auth/change-password", { body: { currentPassword: "un-bon-mot-de-passe", newPassword: "un-autre-mot-de-passe" }, cookie: u.cookie })).status).toBe(200);
    await req("POST", "/api/auth/request-password-reset", { body: { email: "mdp@example.com", redirectTo: "/reset-password" } });
    const token = new URL((await req("GET", linkIn(mails.at(-1)!))).location!, BASE).searchParams.get("token")!;
    expect((await req("POST", "/api/auth/reset-password", { body: { token, newPassword: "encore-un-mot-de-passe" } })).status).toBe(200);
    mails.length = 0;
    expect((await processQueue()).queue).toMatchObject({ sent: 2 });
    expect(subjects()).toEqual(["Ton mot de passe a été modifié", "Ton mot de passe a été modifié"]);
    expect(mails[0]!.text).toMatch(/modifié le \d+(er)? \S+ \d{4} à \d+ h \d{2}\./);
  });

  it("warns of a sign-in from a new browser, never on the first one, with the country and no IP address", async () => {
    await register("appareil@example.com");
    const first = await signIn("appareil@example.com", "un-bon-mot-de-passe", { "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15" });
    const device = first.setCookies.find((c) => c.startsWith("dexlane.device="))!;
    expect(device).toBeTruthy();
    // Le même navigateur : rien.
    await signIn("appareil@example.com", "un-bon-mot-de-passe", { cookie: device });
    // Un autre : prévenu.
    await signIn("appareil@example.com", "un-bon-mot-de-passe", {
      "user-agent": "Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0", "x-vercel-ip-country": "DE", "x-forwarded-for": "203.0.113.9",
    });
    await processQueue();
    expect(subjects()).toEqual(["Nouvelle connexion à ton compte"]);
    expect(mails[0]!.text).toMatch(/depuis Firefox sur Linux, Allemagne\./);
    expect(mails[0]!.text).not.toContain("203.0.113.9");
  });

  it("changes the address only once confirmed from the new one, and lets the old one block it", async () => {
    const u = await register("ancienne@example.com");
    expect((await req("POST", "/api/account/email", { body: { email: "nouvelle@example.com", password: "faux" }, cookie: u.cookie })).json.error.code).toBe("WRONG_PASSWORD");
    expect((await req("POST", "/api/account/email", { body: { email: "nouvelle@example.com", password: "un-bon-mot-de-passe" }, cookie: u.cookie })).json).toEqual({ ok: true, pending: "n***e@e***e.com" });
    // La nouvelle adresse reçoit son lien tout de suite ; l'ancienne est prévenue par la file.
    expect(mails.map((m) => [m.to, m.subject])).toEqual([["nouvelle@example.com", "Confirme ta nouvelle adresse e-mail"]]);
    await processQueue();
    expect(mails[1]).toMatchObject({ to: "ancienne@example.com", subject: "L'adresse e-mail de ton compte a été modifiée" });
    expect(mails[1]!.text).toContain("va passer à n***e@e***e.com");
    const confirm = new URL(linkIn(mails[0]!), BASE).searchParams.get("token")!;
    const block = new URL(linkIn(mails[1]!), BASE).searchParams.get("token")!;
    expect(linkIn(mails[1]!)).toMatch(/^\/email\/change\/block\?token=/);

    expect((await req("POST", "/api/public/email/change/confirm", { body: { token: confirm } })).json).toEqual({ ok: true });
    expect((await req("GET", "/api/account", { cookie: u.cookie })).json.email).toBe("nouvelle@example.com");
    expect((await req("POST", "/api/public/email/change/confirm", { body: { token: confirm } })).status).toBe(410);

    // « Ce n'est pas moi » : l'ancienne adresse revient, les sessions sont fermées, un nouveau mot de passe est exigé.
    mails.length = 0;
    expect((await req("POST", "/api/public/email/change/block", { body: { token: block } })).json).toEqual({ ok: true });
    expect((await req("GET", "/api/account", { cookie: u.cookie })).status).toBe(401);
    expect((await signIn("ancienne@example.com", "un-bon-mot-de-passe")).status).toBe(401);
    expect(mails.map((m) => [m.to, m.subject])).toEqual([["ancienne@example.com", "Réinitialise ton mot de passe"]]);
  });

  it("requires a request reference to open a support session, which is read-only and tells the user", async () => {
    expect((await req("POST", "/api/setup/owner", { body: { email: "admin@example.com", password: "secret-du-serveur" } })).status).toBe(200);
    const admin = await signIn("admin@example.com", "secret-du-serveur");
    const seller = await register("client@example.com");
    const [target] = await sql<{ id: string }[]>`select id from auth_users where email = 'client@example.com'`;
    const refused = await req("POST", "/api/auth/admin/impersonate-user", { body: { userId: target!.id }, cookie: admin.cookie });
    expect([refused.status, refused.json.error.code]).toEqual([422, "SUPPORT_REFERENCE_REQUIRED"]);
    const opened = await req("POST", "/api/auth/admin/impersonate-user", { body: { userId: target!.id, reference: "n° 4F2A91" }, cookie: admin.cookie });
    expect(opened.status).toBe(200);
    // La session du support : la dernière valeur posée de chaque cookie.
    const jar = new Map(opened.setCookies.map((c) => c.split("=") as [string, string]).filter(([, v]) => v));
    const support = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
    // Lecture seule : on regarde, on ne modifie rien.
    expect((await req("GET", "/api/account", { cookie: support })).json.email).toBe("client@example.com");
    const write = await req("POST", "/api/locations", { body: { code: "INTRUS" }, cookie: support });
    expect([write.status, write.json.error.code]).toEqual([403, "READ_ONLY_SESSION"]);
    expect((await req("POST", "/api/auth/change-password", { body: { currentPassword: "x", newPassword: "y-y-y-y-y-y-y" }, cookie: support })).status).toBe(403);
    await processQueue();
    expect(mails.map((m) => [m.to, m.subject])).toEqual([["client@example.com", "Le support a consulté ton compte"]]);
    expect(mails[0]!.text).toMatch(/admin de l'équipe Dexlane a consulté ton compte en lecture seule pour traiter ta demande n° 4F2A91\./);
    expect(seller.accountId).toBeTruthy();
  });
});

describe("preferences and unsubscribing", () => {
  it("lists optional and mandatory categories, and unsubscribes from one category only, without a session", async () => {
    const u = await register("prefs@example.com");
    const prefs = await req("GET", "/api/email/preferences", { cookie: u.cookie });
    expect(prefs.json).toMatchObject({
      categories: { operations: true, product: true, digest: false }, mandatory: ["security", "legal", "ebay"],
      address: { email: "prefs@example.com", invalid: false }, marketingConsent: null,
    });
    // Une catégorie obligatoire ne se désactive pas.
    const saved = await req("PUT", "/api/email/preferences", { body: { categories: { digest: true, security: false } }, cookie: u.cookie });
    expect(saved.json.categories).toEqual({ operations: true, product: true, digest: true });
    expect(saved.json.mandatory).toContain("security");

    // Un e-mail « Démarrage et récaps » porte son lien de désinscription, qui marche sans session.
    const [user] = await sql<{ id: string }[]>`select id from auth_users where email = 'prefs@example.com'`;
    await sql`insert into email_log (account_id, user_id, recipient, template, category, dedup_key, payload)
              values (${u.accountId}, ${user!.id}, ${`user:${user!.id}`}, 'onboarding_connect_ebay', 'product', 'k', '{}')`;
    await processQueue();
    const unsubscribe = new URL(mails[0]!.headers!["List-Unsubscribe"]!.slice(1, -1));
    expect(unsubscribe.pathname).toBe("/email/unsubscribe/one-click");
    expect(mails[0]!.text).toContain(`Se désabonner de ce type d'e-mails : ${BASE}/email/unsubscribe?t=${unsubscribe.searchParams.get("t")}`);
    const t = unsubscribe.searchParams.get("t")!;
    expect((await req("POST", "/api/public/email/unsubscribe", { body: { t: `${t}x` } })).status).toBe(403);
    expect((await req("POST", "/api/public/email/unsubscribe", { body: { t } })).json).toEqual({ ok: true, category: "product" });
    expect((await req("GET", "/api/email/preferences", { cookie: u.cookie })).json.categories).toEqual({ operations: true, product: false, digest: true });
  });
});

describe("delivery feedback", () => {
  const sign = (body: string, at = new Date()) => {
    const timestamp = String(Math.floor(at.getTime() / 1000));
    const key = Buffer.from(WEBHOOK_SECRET.slice("whsec_".length), "base64");
    return { "svix-id": "msg_1", "svix-timestamp": timestamp, "svix-signature": `v1,${createHmac("sha256", key).update(`msg_1.${timestamp}.${body}`).digest("base64")}` };
  };

  it("marks a hard-bounced address invalid (banner), stops sending, and lets the user say it is fixed", async () => {
    const u = await register("rebond@example.com");
    const body = JSON.stringify({ type: "email.bounced", data: { email_id: "re_1", to: ["rebond@example.com"], bounce: { type: "Permanent", subType: "General", message: "mailbox does not exist" } } });
    expect((await req("POST", "/api/public/email/webhook", { raw: body, headers: sign(`${body} `) })).status).toBe(401);
    expect((await req("POST", "/api/public/email/webhook", { raw: body, headers: sign(body) })).json).toEqual({ handled: true });
    expect((await req("GET", "/api/account", { cookie: u.cookie })).json.emailInvalid).toBe(true);
    await req("POST", "/api/auth/request-password-reset", { body: { email: "rebond@example.com", redirectTo: "/reset-password" } });
    expect(mails).toHaveLength(0);
    expect((await req("POST", "/api/email/address/retry", { body: {}, cookie: u.cookie })).json.address.invalid).toBe(false);
    expect((await req("GET", "/api/account", { cookie: u.cookie })).json.emailInvalid).toBe(false);
  });

  it("unsubscribes from every optional category after a spam complaint", async () => {
    const u = await register("plainte@example.com");
    const body = JSON.stringify({ type: "email.complained", data: { to: ["plainte@example.com"] } });
    expect((await req("POST", "/api/public/email/webhook", { raw: body, headers: sign(body) })).json).toEqual({ handled: true });
    expect((await req("GET", "/api/email/preferences", { cookie: u.cookie })).json.categories).toEqual({ operations: false, product: false, digest: false });
  });
});

describe("account data", () => {
  it("prepares a data export in the background, announces it, and serves it to the signed-in user only", async () => {
    const u = await register("export@example.com");
    const requested = await req("POST", "/api/account/exports", { body: {}, cookie: u.cookie });
    expect(requested.status).toBe(202);
    expect((await processQueue()).exports).toBe(1);
    expect(subjects()).toEqual(["Ton export de données est prêt"]);
    expect(mails[0]!.text).toContain(`${BASE}/account#export`);
    expect(mails[0]!.text).not.toContain(requested.json.id);
    const list = await req("GET", "/api/account/exports", { cookie: u.cookie });
    expect(list.json.exports).toMatchObject([{ id: requested.json.id, status: "ready" }]);
    const file = await app.request(`/api/account/exports/${requested.json.id}`, { headers: { Authorization: `Bearer ${TOKEN}`, Cookie: u.cookie, "X-Dexlane-Browser": "1" } });
    expect(file.headers.get("content-disposition")).toMatch(/^attachment; filename="dexlane-donnees-/);
    expect(((await file.json()) as { users: { email: string }[] }).users[0]!.email).toBe("export@example.com");
    // Un autre compte ne le voit pas.
    const other = await register("autre@example.com");
    expect((await req("GET", `/api/account/exports/${requested.json.id}`, { cookie: other.cookie })).status).toBe(404);
  });

  it("confirms a deletion request by e-mail, with the date and a way to cancel", async () => {
    const u = await register("depart@example.com");
    const scheduled = await req("POST", "/api/account/delete", { body: { password: "un-bon-mot-de-passe", confirm: "SUPPRIMER" }, cookie: u.cookie });
    await processQueue();
    expect(subjects()).toEqual(["Demande de suppression de ton compte"]);
    expect(mails[0]!.text).toContain("Ton compte Dexlane sera supprimé le ");
    expect(mails[0]!.text).toContain(`Annuler la suppression : ${BASE}/account`);
    expect(scheduled.json.deleted).toBe("scheduled");
  });

  it("lets the edition close what it holds outside before erasing an account, and postpones the erasure if it cannot (#127)", async () => {
    const u = await register("ferme@example.com");
    await req("POST", "/api/account/delete", { body: { password: "un-bon-mot-de-passe", confirm: "SUPPRIMER" }, cookie: u.cookie });
    await sql`update account_deletions set scheduled_for = now() - interval '1 minute' where account_id = ${u.accountId}`;
    const original = apiEdition.accountErasing;
    const seen: string[] = [];
    try {
      // L'édition n'arrive pas à clore l'abonnement : rien n'est effacé ni annoncé, et c'est retenté plus tard.
      apiEdition.accountErasing = async ({ accountId }) => {
        seen.push(accountId);
        throw new Error("Stripe ne répond pas");
      };
      clock = new Date();
      expect((await processQueue()).deletions).toBe(0);
      expect(seen).toEqual([u.accountId]);
      expect(await sql`select 1 from accounts where id = ${u.accountId}`).toHaveLength(1);
      expect(subjects()).not.toContain("Ton compte a été supprimé");
      const [later] = await sql<{ scheduledFor: Date }[]>`select scheduled_for from account_deletions where account_id = ${u.accountId}`;
      expect(later!.scheduledFor.getTime()).toBeGreaterThan(Date.now() + 50 * 60_000);

      // Une heure plus tard, l'édition y arrive : le compte est effacé, ses données encore lisibles au moment de l'appel.
      apiEdition.accountErasing = async ({ root, accountId }) => {
        expect(await root`select 1 from accounts where id = ${accountId}`).toHaveLength(1);
        seen.push(accountId);
      };
      clock = new Date(Date.now() + 2 * 3_600_000);
      expect((await processQueue()).deletions).toBe(1);
      expect(seen).toEqual([u.accountId, u.accountId]);
      expect(await sql`select 1 from accounts where id = ${u.accountId}`).toHaveLength(0);
    } finally {
      apiEdition.accountErasing = original;
    }
  });

  it("announces a change of terms to every user, never less than 30 days ahead", async () => {
    expect((await req("POST", "/api/setup/owner", { body: { email: "admin@example.com", password: "secret-du-serveur" } })).status).toBe(200);
    const admin = await signIn("admin@example.com", "secret-du-serveur");
    await register("vendeur@example.com");
    const soon = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
    const tooSoon = await req("POST", "/api/admin/email/terms-change", { body: { kind: "terms", changes: "Les photos sont gardées 24 mois.", effectiveDate: soon }, cookie: admin.cookie });
    expect([tooSoon.status, tooSoon.json.error.code]).toEqual([422, "NOTICE_TOO_SHORT"]);
    const later = new Date(Date.now() + 40 * 86_400_000).toISOString().slice(0, 10);
    expect((await req("POST", "/api/admin/email/terms-change", { body: { kind: "terms", changes: "Les photos sont gardées 24 mois.", effectiveDate: later }, cookie: admin.cookie })).json).toMatchObject({ recipients: 2 });
    await processQueue();
    expect(mails.map((m) => m.subject)).toEqual(["Évolution de nos conditions d'utilisation", "Évolution de nos conditions d'utilisation"]);
    expect(mails[0]!.text).toContain("Ce qui change : Les photos sont gardées 24 mois.");
    expect(mails[0]!.text).toContain("Si tu n'es pas d'accord, tu peux résilier sans frais avant cette date.");
  });
});

describe("eBay and orders", () => {
  it("warns at once when the eBay connection is lost, once more 3 days later, then stops", async () => {
    const u = await register("ebay@example.com");
    const brokenAt = new Date(Date.now() - 3600_000);
    await sql`
      insert into channel_accounts (account_id, channel, environment, username, refresh_token, refresh_expires_at, broken_at, broken_cause)
      values (${u.accountId}, 'ebay', 'sandbox', 'vendeur-1', 'r', now() + interval '200 days', ${brokenAt}, 'revoked')`;
    await processQueue();
    await processQueue();
    expect(subjects()).toEqual(["Dexlane n'a plus accès à ton compte eBay"]);
    expect(mails[0]!.text).toContain("(l'accès a été retiré depuis eBay)");
    expect(mails[0]!.text).toContain("Attention : une carte vendue ailleurs ne sera plus retirée d'eBay automatiquement.");
    clock = new Date(brokenAt.getTime() + 3.1 * 86_400_000);
    await processQueue();
    clock = new Date(brokenAt.getTime() + 9 * 86_400_000);
    await processQueue();
    expect(mails).toHaveLength(2);
    // Reconnecté : plus rien.
    expect(errors).toEqual([]);
  });

  it("groups failed background publications into one e-mail, at most every 6 hours", async () => {
    const u = await register("echecs@example.com");
    const [card] = await sql<{ id: string }[]>`insert into catalog_cards (set_id, local_number, name, language) values ('sv01', '25', 'Pikachu', 'fr') returning id`;
    const [variant] = await sql<{ id: string }[]>`insert into card_variants (catalog_card_id, finish) values (${card!.id}, 'holo') returning id`;
    const fail = async (n: number, code: string) => {
      const [offer] = await sql<{ id: string }[]>`
        insert into offers (account_id, offer_sku, variant_id, condition, is_unique) values (${u.accountId}, ${`OF-F${n}`}, ${variant!.id}, 'NM', true) returning id`;
      await sql`insert into scheduled_publications (account_id, offer_id, channel, planned_on, status, error_code, done_at)
                values (${u.accountId}, ${offer!.id}, 'ebay', current_date, 'FAILED', ${code}, now())`;
    };
    await fail(1, "MISSING_PHOTO");
    await fail(2, "QUOTA_EXCEEDED");
    expect((await processQueue()).failures).toBe(1);
    expect(subjects()).toEqual(["2 annonces n'ont pas pu être publiées"]);
    expect(mails[0]!.text).toContain("- Pikachu · 25 : il manque une photo");
    expect(mails[0]!.text).toContain("le quota du mois est atteint");
    // Un nouvel échec dans les 6 heures attend le prochain récapitulatif (heures comptées sur l'horloge de la file).
    const queueTime = localTimeOn(new Date(), "Europe/Paris", 10, 1);
    await sql`update email_log set created_at = ${new Date(queueTime.getTime() - 3600_000)} where template = 'publish_failures_digest'`;
    await fail(3, "EBAY_REJECTED");
    expect((await processQueue()).failures).toBe(0);
    await sql`update email_log set created_at = ${new Date(queueTime.getTime() - 7 * 3600_000)} where template = 'publish_failures_digest'`;
    expect((await processQueue()).failures).toBe(1);
    expect(subjects().at(-1)).toBe("1 annonce n'a pas pu être publiée");
  });

  it("reminds the seller before the eBay connection expires: 30 days, then 7 days before", async () => {
    const u = await register("expire@example.com");
    await sql`
      insert into channel_accounts (account_id, channel, environment, username, refresh_token, refresh_expires_at)
      values (${u.accountId}, 'ebay', 'sandbox', 'vendeur-2', 'r', now() + interval '20 days')`;
    expect((await req("POST", "/api/emails/daily", { account: u.accountId })).json).toEqual({ queued: 1 });
    expect((await req("POST", "/api/emails/daily", { account: u.accountId })).json).toEqual({ queued: 0 });
    await sql`update channel_accounts set refresh_expires_at = now() + interval '5 days' where account_id = ${u.accountId}`;
    expect((await req("POST", "/api/emails/daily", { account: u.accountId })).json).toEqual({ queued: 1 });
    await processQueue();
    expect(subjects().every((s) => /^Ta connexion eBay expire le /.test(s))).toBe(true);
  });

  it("sends the orders to prepare at 8 am local time, only to those who asked for it, without buyer details", async () => {
    const u = await register("commandes@example.com");
    await sql`
      insert into orders (account_id, channel, external_id, payment_status, gross_cents, currency, ordered_at, shipping_address)
      values (${u.accountId}, 'ebay', '12-34567-89012', 'PAID', 1000, 'EUR', now(), ${sql.json({ name: "Jean Acheteur", line1: "1 rue Secrète" })})`;
    expect((await req("POST", "/api/emails/daily", { account: u.accountId })).json).toEqual({ queued: 0 });
    await req("PUT", "/api/email/preferences", { body: { categories: { digest: true } }, cookie: u.cookie });
    expect((await req("POST", "/api/emails/daily", { account: u.accountId })).json).toEqual({ queued: 1 });
    const [row] = await sql<{ sendAfter: Date }[]>`select send_after from email_log where template = 'orders_digest'`;
    // Avant 8 h (heure de Paris), l'envoi attend 8 h ; après, il part tout de suite.
    const { hour, minute } = localParts(row!.sendAfter, "Europe/Paris");
    expect((hour === 8 && minute === 0) || row!.sendAfter.getTime() <= Date.now()).toBe(true);
    await processQueue();
    expect(subjects()).toEqual(["1 commande à préparer"]);
    expect(mails[0]!.text).toContain("Commande 12-34567-89012");
    expect(mails[0]!.text).not.toMatch(/Jean|Secrète/);
  });
});

describe("language of the user (#217)", () => {
  const password = "un-bon-mot-de-passe";

  it("writes every e-mail of an account opened in English in English, from sign-up on, and follows a later change", async () => {
    await req("POST", "/api/auth/sign-up/email", { body: { name: "sam", email: "sam@example.com", password, callbackURL: "/signup/verify", locale: "en" } });
    expect(subjects()).toEqual(["Confirm your email address"]);
    expect(mails[0]!.text).toContain("Welcome to Dexlane! Confirm your address to activate your account.");
    expect(mails[0]!.html).toContain('<html lang="en">');
    const { cookie } = await req("GET", linkIn(mails[0]!));
    expect((await req("GET", "/api/account", { cookie })).json.locale).toBe("en");

    mails.length = 0;
    await req("POST", "/api/auth/request-password-reset", { body: { email: "sam@example.com", redirectTo: "/reset-password" } });
    expect((await req("POST", "/api/account/email", { body: { email: "sam.new@example.com", password }, cookie })).status).toBe(200);
    await processQueue();
    expect(subjects().sort()).toEqual(["Confirm your new email address", "Reset your password", "The email address of your account was changed"]);

    // La langue se change dans Compte : les e-mails suivants la prennent.
    expect((await req("PUT", "/api/account/locale", { body: { locale: "fr" }, cookie })).json).toEqual({ locale: "fr", timezone: "Europe/Paris", country: "FR", currency: "EUR" });
    expect((await req("GET", "/api/account", { cookie })).json.locale).toBe("fr");
    mails.length = 0;
    await req("POST", "/api/auth/request-password-reset", { body: { email: "sam@example.com", redirectTo: "/reset-password" } });
    expect(subjects()).toEqual(["Réinitialise ton mot de passe"]);
  });

  it("takes the language of the device only for a user who has none yet; afterwards the stored one wins", async () => {
    const u = await register("ancien@example.com");
    expect((await req("GET", "/api/account", { cookie: u.cookie })).json.locale).toBeNull();
    // Sans langue connue, les e-mails restent en français.
    await req("POST", "/api/auth/request-password-reset", { body: { email: u.email, redirectTo: "/reset-password" } });
    expect(subjects()).toEqual(["Réinitialise ton mot de passe"]);

    expect((await req("PUT", "/api/account/locale", { body: { device: "en" }, cookie: u.cookie })).json).toEqual({ locale: "en", timezone: "Europe/Paris", country: "FR", currency: "EUR" });
    // Un autre appareil, en français : il se range à la langue du compte.
    expect((await req("PUT", "/api/account/locale", { body: { device: "fr" }, cookie: u.cookie })).json).toEqual({ locale: "en", timezone: "Europe/Paris", country: "FR", currency: "EUR" });
    expect((await req("GET", "/api/account", { cookie: u.cookie })).json.locale).toBe("en");
    // L'appareil apprend aussi le pays et la devise du compte (#219).
    await sql`update accounts set country = 'US', currency = 'USD' where id = ${u.accountId}`;
    expect((await req("PUT", "/api/account/locale", { body: { device: "fr" }, cookie: u.cookie })).json).toEqual({ locale: "en", timezone: "Europe/Paris", country: "US", currency: "USD" });
    expect((await req("PUT", "/api/account/locale", { body: { locale: "xx" }, cookie: u.cookie })).status).toBeGreaterThanOrEqual(400);
    // Une autre langue de l'interface (#225) : gardée sur le compte, et celle des e-mails.
    expect((await req("PUT", "/api/account/locale", { body: { locale: "de" }, cookie: u.cookie })).json.locale).toBe("de");
    expect((await req("GET", "/api/account", { cookie: u.cookie })).json.locale).toBe("de");
    mails.length = 0;
    await req("POST", "/api/auth/request-password-reset", { body: { email: u.email, redirectTo: "/reset-password" } });
    expect(subjects()).toEqual(["Setze dein Passwort zurück"]);
    expect((await req("PUT", "/api/account/locale", { body: { locale: "fr" } })).status).toBe(403);
  });

  it("takes the time zone of the device for a user who has none yet; a chosen one stays (#218)", async () => {
    const u = await register("ny@example.com");
    const sync = async (deviceTimezone: string) => (await req("PUT", "/api/account/locale", { body: { device: "en", deviceTimezone }, cookie: u.cookie })).json.timezone;
    // Sans fuseau connu, l'heure de Paris ; un nom inconnu ou un décalage n'est pas gardé.
    expect((await req("GET", "/api/account", { cookie: u.cookie })).json.timezone).toBe("Europe/Paris");
    expect(await sync("Mars/Olympus_Mons")).toBe("Europe/Paris");
    expect(await sync("+05:00")).toBe("Europe/Paris");
    // Un autre réglage enregistré d'abord ne fige pas le fuseau.
    expect((await req("PUT", "/api/insights/preferences", { body: { onboardingHidden: true }, cookie: u.cookie })).status).toBe(200);
    expect(await sync("America/New_York")).toBe("America/New_York");
    // Un autre appareil, ailleurs : le fuseau du compte ne bouge pas.
    expect(await sync("Asia/Tokyo")).toBe("America/New_York");
    // Choisi dans Compte : il vaut pour le compte, et un appareil ne le change plus.
    expect((await req("PUT", "/api/insights/preferences", { body: { timezone: "Asia/Tokyo" }, cookie: u.cookie })).json.timezone).toBe("Asia/Tokyo");
    expect((await req("PUT", "/api/insights/preferences", { body: { timezone: "+05:00" }, cookie: u.cookie })).json.error.code).toBe("INVALID_TIMEZONE");
    expect(await sync("Europe/Paris")).toBe("Asia/Tokyo");
    expect((await req("GET", "/api/account", { cookie: u.cookie })).json).toMatchObject({ timezone: "Asia/Tokyo", isOwner: true });
  });

  it("does not keep a language the application does not speak", async () => {
    await req("POST", "/api/auth/sign-up/email", { body: { name: "kim", email: "kim@example.com", password, callbackURL: "/signup/verify", locale: "tlh" } });
    expect(subjects()).toEqual(["Confirme ton adresse e-mail"]);
    const [row] = await sql<{ locale: string | null }[]>`select locale from auth_users where email = 'kim@example.com'`;
    expect(row!.locale).toBeNull();
  });
});


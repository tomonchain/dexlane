import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OWNER_ACCOUNT_ID } from "@dexlane/db";
import { useTestDb } from "@dexlane/db/testing";
import { ebayPublicKeys, toPem } from "@dexlane/listings";
import { createApp } from "../src/app";
import { refreshSecrets } from "../src/secrets";

/* Notifications de suppression de compte d'eBay (#120). */

const sql = useTestDb("api");
const TOKEN = "test-token-0123456789abcdef";
const VERIFICATION = "verification-token-0123456789-abcdefghijklmnop";
const ENDPOINT = "https://dexlane.test/ebay/account-deletion";
const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const PUBLIC_PEM = publicKey.export({ type: "spki", format: "pem" }).toString();
const keyRequests: string[] = [];
const app = createApp({
  sql, token: TOKEN, recognizer: () => { throw new Error("no scan here"); }, baseUrl: "https://dexlane.test", onError: () => undefined,
  ebayPublicKey: async (kid) => {
    keyRequests.push(kid);
    if (kid !== "kid-1") throw new Error("unknown key");
    return PUBLIC_PEM.replace(/\n/g, "");
  },
});

beforeAll(() => void (process.env.EBAY_DELETION_TOKEN = VERIFICATION));
afterAll(() => void delete process.env.EBAY_DELETION_TOKEN);

const headers = { Authorization: `Bearer ${TOKEN}` };
/** La signature qu'eBay met dans X-EBAY-SIGNATURE : ECDSA SHA-1 du corps, en JSON base64. */
const signed = (body: string, key = privateKey) =>
  Buffer.from(JSON.stringify({ alg: "ecdsa", kid: "kid-1", signature: sign("sha1", Buffer.from(body), { key, dsaEncoding: "der" }).toString("base64"), digest: "SHA1" })).toString("base64");
const deletion = (username: string) => JSON.stringify({
  metadata: { topic: "MARKETPLACE_ACCOUNT_DELETION", schemaVersion: "1.0", deprecated: false },
  notification: { notificationId: "n-1", eventDate: "2026-11-29T10:00:00.000Z", publishDate: "2026-11-29T10:00:00.000Z", publishAttemptCount: 1,
    data: { username, userId: "u-1", eiasToken: "e-1" } },
});
const post = (body: string, signature: string) =>
  app.request("/api/public/ebay/account-deletion", { method: "POST", headers: { ...headers, "Content-Type": "application/json", "X-EBAY-SIGNATURE": signature }, body });

describe("eBay account deletion notifications", () => {
  it("uses eBay keys entered in the application after start-up (#154)", async () => {
    const bare = createApp({ sql, token: TOKEN, recognizer: () => { throw new Error("no scan here"); }, baseUrl: "https://dexlane.test", onError: () => undefined });
    const body = deletion("personne");
    const send = () => bare.request("/api/public/ebay/account-deletion", { method: "POST", headers: { ...headers, "Content-Type": "application/json", "X-EBAY-SIGNATURE": signed(body) }, body });
    // Sans identifiants eBay : la route n'est pas branchée.
    expect((await send()).status).toBe(503);

    // Les clés saisies dans Réglages › Clés d'API suffisent, sans redémarrer ; l'App ID et le Cert ID, sans RuName (#157).
    for (const [name, value] of [["EBAY_CLIENT_ID", "app-id"], ["EBAY_CLIENT_SECRET", "cert-id"]] as const) {
      const res = await bare.request(`/api/instance/secrets/${name}`, { method: "PUT", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ value }) });
      expect(res.status).toBe(200);
    }
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request) =>
      String(input).includes("/oauth2/token") ? Response.json({ access_token: "app-token", expires_in: 7200 }) : Response.json({ key: PUBLIC_PEM.replace(/\n/g, "") })) as typeof fetch;
    try {
      expect((await send()).status).toBe(204);
    } finally {
      globalThis.fetch = realFetch;
      await sql`delete from instance_secrets`;
      await refreshSecrets(sql, true);
    }
  });

  it("answers eBay's challenge with SHA-256(code + verification token + endpoint)", async () => {
    const res = await app.request("/api/public/ebay/account-deletion?challenge_code=abc123", { headers });
    expect(await res.json()).toEqual({ challengeResponse: createHash("sha256").update(`abc123${VERIFICATION}${ENDPOINT}`).digest("hex") });
    expect((await app.request("/api/public/ebay/account-deletion", { headers })).status).toBe(400);
  });

  it("erases a deleted buyer's name and address in every account, and the seller connection of that eBay account", async () => {
    const [other] = await sql<{ id: string }[]>`insert into accounts default values returning id`;
    await sql`insert into orders (channel, external_id, payment_status, gross_cents, currency, ordered_at, shipping_address, account_id) values
      ('ebay', 'E-1', 'PAID', 1000, 'EUR', now(), ${sql.json({ name: "Jean Dupont", lines: ["1 rue A"], buyer: "jean_d" })}, ${OWNER_ACCOUNT_ID}),
      ('ebay', 'E-2', 'PAID', 1000, 'EUR', now(), ${sql.json({ name: "Jean Dupont", lines: ["1 rue A"], buyer: "jean_d" })}, ${other!.id}),
      ('ebay', 'E-3', 'PAID', 1000, 'EUR', now(), ${sql.json({ name: "jean_d" })}, ${other!.id}),
      ('ebay', 'E-4', 'PAID', 1000, 'EUR', now(), ${sql.json({ name: "Marie", buyer: "marie_m" })}, ${OWNER_ACCOUNT_ID}),
      ('direct', 'V-1', 'PAID', 1000, 'EUR', now(), ${sql.json({ name: "jean_d" })}, ${OWNER_ACCOUNT_ID})`;
    await sql`insert into channel_accounts (channel, environment, username, refresh_token, account_id) values ('ebay', 'production', 'jean_d', 'r', ${other!.id})`;

    const body = deletion("jean_d");
    const res = await post(body, signed(body));
    expect(res.status).toBe(204);
    const rows = await sql<{ externalId: string; shippingAddress: unknown }[]>`select external_id, shipping_address from orders order by external_id`;
    expect(Object.fromEntries(rows.map((r) => [r.externalId, r.shippingAddress]))).toEqual({
      "E-1": null, "E-2": null, "E-3": null, "E-4": { name: "Marie", buyer: "marie_m" }, "V-1": { name: "jean_d" },
    });
    expect(await sql`select 1 from channel_accounts where username = 'jean_d'`).toHaveLength(0);
  });

  it("refuses a notification whose signature is not eBay's, and touches nothing", async () => {
    await sql`insert into orders (channel, external_id, payment_status, gross_cents, currency, ordered_at, shipping_address) values
      ('ebay', 'E-9', 'PAID', 1000, 'EUR', now(), ${sql.json({ name: "Paul", buyer: "paul_p" })})`;
    const body = deletion("paul_p");
    const forger = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey;
    expect((await post(body, signed(body, forger))).status).toBe(412);
    expect((await post(body, "pas-une-signature")).status).toBe(412);
    expect((await post(deletion("autre"), signed(body))).status).toBe(412);
    expect((await sql<{ shippingAddress: unknown }[]>`select shipping_address from orders where external_id = 'E-9'`)[0]!.shippingAddress).toEqual({ name: "Paul", buyer: "paul_p" });
  });

  it("formats eBay's one-line keys as PEM, and asks eBay once per key with an application token", async () => {
    expect(toPem(PUBLIC_PEM.replace(/\n/g, ""))).toBe(PUBLIC_PEM);
    const calls: string[] = [];
    const fetcher = (async (url: string) => {
      calls.push(new URL(url).pathname);
      const body = url.includes("/oauth2/token") ? { access_token: "app-token", expires_in: 7200 } : { key: PUBLIC_PEM, algorithm: "ECDSA", digest: "SHA1" };
      return new Response(JSON.stringify(body), { status: 200 });
    }) as unknown as typeof fetch;
    const keys = ebayPublicKeys({ environment: "production", clientId: "id", clientSecret: "secret" }, fetcher);
    expect(await keys("kid-1")).toBe(PUBLIC_PEM);
    expect(await keys("kid-1")).toBe(PUBLIC_PEM);
    expect(calls).toEqual(["/identity/v1/oauth2/token", "/commerce/notification/v1/public_key/kid-1"]);
  });
});

import { describe, expect, it } from "vitest";
import { OWNER_ACCOUNT_ID } from "@dexlane/db";
import { useTestDb } from "@dexlane/db/testing";
import { createApp } from "../src/app";
import { telemetryConfigFromEnv, type TelemetryConfig } from "../src/telemetry";
import rootPackage from "../../../package.json";

/* Télémétrie anonyme de l'installation (#131). */

const sql = useTestDb("api");
const TOKEN = "test-token-0123456789abcdef";

function setup(config: TelemetryConfig, reply: () => Response | Promise<Response> = () => new Response("{}", { status: 202 })) {
  const posts: { url: string; body: Record<string, unknown> }[] = [];
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    posts.push({ url: String(input), body: JSON.parse(String(init?.body)) as Record<string, unknown> });
    return reply();
  }) as typeof fetch;
  const app = createApp({
    sql, token: TOKEN, recognizer: () => { throw new Error("no scan here"); }, onError: () => undefined,
    baseUrl: "https://shop.example", telemetry: { config, fetcher },
  });
  const req = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, {
      method, headers: { Authorization: `Bearer ${TOKEN}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.status, json: (await res.json().catch(() => null)) as any };
  };
  return { req, posts };
}

const ON: TelemetryConfig = { enabled: true, endpoint: "https://collector.example/api/telemetry" };

describe("telemetry", () => {
  it("is on by default and turned off by DEXLANE_TELEMETRY=off", () => {
    expect(telemetryConfigFromEnv({})).toEqual({ enabled: true, endpoint: "https://dexlane.app/api/telemetry" });
    expect(telemetryConfigFromEnv({ DEXLANE_TELEMETRY: "off" }).enabled).toBe(false);
    expect(telemetryConfigFromEnv({ DEXLANE_TELEMETRY_URL: "https://stats.example/in" }).endpoint).toBe("https://stats.example/in");
  });

  it("reports volumes and settings in use as account counts, with no personal data", async () => {
    const { req } = setup(ON);
    // Des données personnelles dans la boutique : elles ne doivent jamais sortir.
    await req("PUT", "/api/app-settings", { seller: { name: "Boutique Secrète", address: "12 rue Privée, Lyon", legal: "SIRET 123" }, intakeMode: "CAMERA" });
    await sql`insert into auth_users (id, name, email, "emailVerified", role, "accountId") values ('u1', 'Alice Martin', 'alice@example.com', true, 'admin', ${OWNER_ACCOUNT_ID})`;
    const settings = (await req("GET", "/api/pricing/settings")).json;
    expect((await req("PUT", "/api/pricing/settings", { ...settings, strategy: "MARGIN" })).status).toBe(200);

    const first = await req("GET", "/api/instance/telemetry");
    expect(first.status).toBe(200);
    expect(first.json).toMatchObject({ enabled: true, self: false, endpoint: ON.endpoint, lastSentAt: null });
    const report = first.json.report;
    expect(report).toMatchObject({
      schema: 1, edition: "self-hosted", instanceId: first.json.instanceId, version: rootPackage.version, instance: { signup: "open", plans: false }, // les tests ouvrent les inscriptions (vitest.config.ts)
      volumes: { accounts: 1, users: 1, cardsInStock: 0, listed: {} },
      settings: { pricingStrategy: { MARGIN: 1 }, intakeMode: { CAMERA: 1 }, slipPaper: { ROLL_80: 1 }, notifications: { sales: 1 } },
      features: { lots: 0, teams: 0 },
    });
    // Le même identifiant d'un appel à l'autre.
    expect((await req("GET", "/api/instance/telemetry")).json.instanceId).toBe(first.json.instanceId);
    const text = JSON.stringify(report);
    for (const secret of ["Boutique Secrète", "Privée", "SIRET", "Alice", "alice@example.com", OWNER_ACCOUNT_ID]) expect(text).not.toContain(secret);
  });

  it("sends once a day, never to itself, and records a failure without failing", async () => {
    const ok = setup(ON);
    expect((await ok.req("POST", "/api/system/telemetry/send")).json).toEqual({ outcome: "sent" });
    expect(ok.posts).toHaveLength(1);
    expect(ok.posts[0]).toMatchObject({ url: ON.endpoint, body: { schema: 1, edition: "self-hosted" } });
    // Déjà envoyé aujourd'hui.
    expect((await ok.req("POST", "/api/system/telemetry/send")).json).toEqual({ outcome: "recent" });
    expect(ok.posts).toHaveLength(1);
    expect((await ok.req("GET", "/api/instance/telemetry")).json.lastStatus).toBe("sent");

    // Le lendemain, le collecteur est en panne : noté, pas levé, et le dernier envoi réussi est gardé.
    await sql`update telemetry_state set last_sent_at = now() - interval '1 day'`;
    const down = setup(ON, () => new Response("down", { status: 503 }));
    expect((await down.req("POST", "/api/system/telemetry/send")).json).toEqual({ outcome: "failed", status: "HTTP 503" });
    const info = (await down.req("GET", "/api/instance/telemetry")).json;
    expect(info).toMatchObject({ lastStatus: "HTTP 503" });
    expect(info.lastSentAt).not.toBeNull();

    const off = setup({ ...ON, enabled: false });
    expect((await off.req("POST", "/api/system/telemetry/send")).json).toEqual({ outcome: "disabled" });
    const self = setup({ enabled: true, endpoint: "https://shop.example/api/telemetry" });
    expect((await self.req("POST", "/api/system/telemetry/send")).json).toEqual({ outcome: "self" });
    expect([...off.posts, ...self.posts]).toEqual([]);
  });
});

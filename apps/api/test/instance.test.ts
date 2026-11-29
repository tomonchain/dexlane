import { describe, expect, it } from "vitest";
import { useTestDb } from "@dexlane/db/testing";
import { UNLIMITED_SOURCE } from "@dexlane/listings";
import { createApp } from "../src/app";
import { apiEdition } from "../src/edition";
import { activeNotice } from "../src/instance";
import { initializeAccount } from "../src/new-account";

/* Réglages de l'installation (#132) : bandeau d'annonce, accès anticipé pour tous ou les nouveaux comptes. */

const sql = useTestDb("api");
const TOKEN = "test-token-0123456789abcdef";
const app = createApp({ sql, token: TOKEN, recognizer: () => { throw new Error("no scan here"); }, onError: () => undefined, dealSource: null });
const req = async (method: string, path: string, body?: unknown, account?: string) => {
  const res = await app.request(path, {
    method,
    headers: { Authorization: `Bearer ${TOKEN}`, ...(account ? { "X-Dexlane-Account": account } : {}), ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: res.status, json: (await res.json().catch(() => null)) as any };
};

describe("installation settings", () => {
  it("publishes a notice to everyone until its end date, with an id that changes with its content", async () => {
    expect((await req("GET", "/api/instance/notice")).json).toEqual({ notice: null });
    const saved = await req("PUT", "/api/instance/settings", { notice: { message: "Maintenance ce soir à 22 h", level: "warning", until: null } });
    expect(saved.json).toMatchObject({ notice: { message: "Maintenance ce soir à 22 h", level: "warning" }, earlyAccess: { all: false, newAccounts: false }, updatedBy: "owner" });

    const [other] = await sql<{ id: string }[]>`insert into accounts default values returning id`;
    const seen = (await req("GET", "/api/instance/notice", undefined, other!.id)).json.notice;
    expect(seen).toMatchObject({ message: "Maintenance ce soir à 22 h", level: "warning" });

    const changed = activeNotice({ notice: { message: "Maintenance demain", level: "warning", until: null }, earlyAccess: { all: false, newAccounts: false } });
    expect(changed!.id).not.toBe(seen.id);
    // Passée sa date de fin, il ne s'affiche plus.
    await req("PUT", "/api/instance/settings", { notice: { message: "Fini", level: "info", until: new Date(Date.now() - 60_000).toISOString() } });
    expect((await req("GET", "/api/instance/notice")).json).toEqual({ notice: null });

    expect((await req("PUT", "/api/instance/settings", { notice: { message: "", level: "info", until: null } })).status).toBe(400);
    expect((await req("PUT", "/api/instance/settings", { notice: null })).json.notice).toBeNull();
  });

  it("opens early access to every account, or to each new account", async () => {
    const [other] = await sql<{ id: string }[]>`insert into accounts default values returning id`;
    expect((await req("GET", "/api/buying/ebay", undefined, other!.id)).json.error.code).toBe("BETA_ONLY");

    await req("PUT", "/api/instance/settings", { earlyAccess: { all: true, newAccounts: false } });
    expect((await req("GET", "/api/buying/ebay", undefined, other!.id)).status).toBe(200);
    expect((await req("GET", "/api/account", undefined, other!.id)).json.beta).toBe(true);

    // Refermé pour tous ; ouvert aux nouveaux comptes : un compte créé maintenant l'a, et le garde.
    await req("PUT", "/api/instance/settings", { earlyAccess: { all: false, newAccounts: true } });
    expect((await req("GET", "/api/buying/ebay", undefined, other!.id)).status).toBe(403);
    const [fresh] = await sql<{ id: string }[]>`insert into accounts default values returning id`;
    await initializeAccount(sql, fresh!.id);
    expect((await req("GET", "/api/buying/ebay", undefined, fresh!.id)).status).toBe(200);
    // Le reste des réglages n'a pas bougé.
    expect((await req("GET", "/api/instance/settings")).json).toMatchObject({ notice: null, earlyAccess: { all: false, newAccounts: true } });
  });
});

describe("limits without an edition (#140)", () => {
  // L'édition hébergée a ses forfaits : ce test ne vaut que pour le cœur seul.
  it.skipIf(apiEdition.entitlements !== UNLIMITED_SOURCE)("leaves every account unlimited, with every feature, and no plan routes", async () => {
    const [other] = await sql<{ id: string }[]>`insert into accounts default values returning id`;
    const summary = (await req("GET", "/api/account", undefined, other!.id)).json;
    expect(summary).toMatchObject({
      installation: false, upgrades: {},
      limits: { plan: null, cardsPerMonth: null, scansPerMonth: null, features: ["ebay", "bulk", "sync", "suggestions", "team", "support"], pack: null },
      quota: { limit: null, remaining: null }, scans: { limit: null },
    });
    expect((await req("PUT", "/api/account/plan", { plan: "pro" }, other!.id)).status).toBe(404);
    expect((await req("POST", "/api/account/packs", { packs: 1 }, other!.id)).status).toBe(404);
  });
});

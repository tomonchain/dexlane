import { describe, expect, it } from "vitest";
import { useTestDb } from "@dexlane/db/testing";
import { createApp } from "../src/app";
import { dailyDue, markDailyRun } from "../src/health";

/* Surveillance (#54) : passages des tâches planifiées, /api/public/health et /api/public/health/tasks. */

const sql = useTestDb("api");
const TOKEN = "test-token-0123456789abcdef";
const app = createApp({ sql, token: TOKEN, recognizer: () => { throw new Error("no scan here"); }, onError: () => undefined });
const req = async (method: string, path: string, body?: unknown, extra: Record<string, string> = {}) => {
  const res = await app.request(path, {
    method, headers: { Authorization: `Bearer ${TOKEN}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...extra },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: res.status, json: (await res.json().catch(() => null)) as any };
};
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000);

describe("monitoring", () => {
  it("says the service and its database answer", async () => {
    expect(await req("GET", "/api/public/health")).toEqual({ status: 200, json: { status: "ok", database: "ok" } });
  });

  it("does not count tasks that never ran (an installation may have no scheduled tasks)", async () => {
    const res = await req("GET", "/api/public/health/tasks");
    expect(res).toMatchObject({ status: 200, json: { status: "ok", tasks: { daily: { state: "unknown" }, catalog: { state: "unknown" } } } });
  });

  it("records each run, and reports a failing or late task with a 503", async () => {
    expect((await req("POST", "/api/system/cron-runs", { task: "daily", ok: true, startedAt: new Date().toISOString(), detail: { accounts: 3 } })).status).toBe(201);
    expect((await req("POST", "/api/system/cron-runs", { task: "catalog", ok: true, startedAt: new Date().toISOString() })).status).toBe(201);
    expect((await req("GET", "/api/public/health/tasks")).json).toMatchObject({ status: "ok", tasks: { daily: { state: "ok", lastOk: true }, catalog: { state: "ok" } } });

    // Le catalogue échoue : en échec tout de suite.
    await req("POST", "/api/system/cron-runs", { task: "catalog", ok: false, startedAt: new Date().toISOString() });
    expect(await req("GET", "/api/public/health/tasks")).toMatchObject({ status: 503, json: { status: "degraded", tasks: { catalog: { state: "failing" } } } });

    // La tâche quotidienne n'a pas réussi depuis plus de 26 heures : en retard.
    await sql`update cron_runs set finished_at = ${hoursAgo(30)} where task = 'daily'`;
    await sql`insert into cron_runs (task, started_at, finished_at, ok) values ('catalog', now(), now(), true)`;
    expect(await req("GET", "/api/public/health/tasks")).toMatchObject({ status: 503, json: { tasks: { daily: { state: "late" }, catalog: { state: "ok" } } } });
  });

  it("only takes runs from the server, for known tasks", async () => {
    expect((await req("POST", "/api/system/cron-runs", { task: "autre", ok: true, startedAt: new Date().toISOString() })).status).toBe(400);
    expect((await req("POST", "/api/system/cron-runs", { task: "daily", ok: true, startedAt: new Date().toISOString() }, { "X-Dexlane-Browser": "1" })).status).toBeGreaterThanOrEqual(401);
  });

  /* La tâche quotidienne au matin de chaque compte (#234). */
  const PARIS = "00000000-0000-0000-0000-000000000001";
  const LA = "00000000-0000-0000-0000-0000000000a1";
  const TOKYO = "00000000-0000-0000-0000-0000000000a2";
  const ALL = [PARIS, LA, TOKYO];
  const shops = async () => {
    await sql`insert into accounts (id) values (${LA}), (${TOKYO})`;
    await sql`insert into auth_users (id, name, email, "emailVerified", "accountId") values
      ('paris', 'Paris', 'paris@example.test', true, ${PARIS}), ('la', 'LA', 'la@example.test', true, ${LA}), ('tokyo', 'Tokyo', 'tokyo@example.test', true, ${TOKYO})`;
    // Paris n'a pas réglé de fuseau : l'heure de Paris. Un fuseau inconnu de Postgres ne casse rien : l'heure de Paris aussi.
    await sql`insert into user_preferences (account_id, user_id, timezone) values (${LA}, 'la', 'America/Los_Angeles'), (${TOKYO}, 'tokyo', 'Asia/Tokyo')`;
  };
  const ran = (at: string, system = false) =>
    sql`insert into cron_runs (task, started_at, finished_at, ok, detail) values ('daily', ${at}, ${at}, true, ${sql.json({ system })})`;

  it("runs the daily pass for each account in its own morning when called every hour", async () => {
    await shops();
    // Appelée chaque heure (un passage il y a moins de 90 minutes) : à 04:17 UTC le 5, il est 05:17 à Paris, 13:17 à
    // Tokyo et 20:17 la veille à Los Angeles. Tous les trois sont à traiter : aucun ne l'a été ce jour-là, chez lui.
    await ran("2026-12-05T03:17:30Z");
    const at = new Date("2026-12-05T04:17:00Z");
    expect(await dailyDue(sql, ALL, at)).toEqual({ accountIds: ALL, system: true, hourly: true });
    for (const id of ALL) await markDailyRun(sql, id, at);
    expect((await sql<{ day: string }[]>`select daily_run_on::text as day from accounts where id in ${sql(ALL)} order by id`).map((r) => r.day))
      .toEqual(["2026-12-05", "2026-12-04", "2026-12-05"]);
    await ran("2026-12-05T04:18:00Z", true);

    // Une heure plus tard : personne, et les étapes de l'installation sont faites pour la journée.
    expect(await dailyDue(sql, ALL, new Date("2026-12-05T05:17:00Z"))).toEqual({ accountIds: [], system: false, hourly: true });
    // Minuit passé à Los Angeles (08:17 UTC) : sa journée n'a pas commencé. À 05:17 chez lui (13:17 UTC), c'est son tour.
    await ran("2026-12-05T07:17:30Z");
    expect((await dailyDue(sql, ALL, new Date("2026-12-05T08:17:00Z"))).accountIds).toEqual([]);
    await ran("2026-12-05T12:17:30Z");
    expect((await dailyDue(sql, ALL, new Date("2026-12-05T13:17:00Z"))).accountIds).toEqual([LA]);
    await markDailyRun(sql, LA, new Date("2026-12-05T13:17:00Z"));
    // Tokyo : 05:17 le 6 chez lui à 20:17 UTC le 5 ; Paris attend 04:17 UTC le 6, avec les étapes de l'installation.
    await ran("2026-12-05T19:17:30Z");
    expect(await dailyDue(sql, ALL, new Date("2026-12-05T20:17:00Z"))).toMatchObject({ accountIds: [TOKYO], system: false });
    await markDailyRun(sql, TOKYO, new Date("2026-12-05T20:17:00Z"));
    await ran("2026-12-06T03:17:30Z");
    expect(await dailyDue(sql, ALL, new Date("2026-12-06T04:17:00Z"))).toMatchObject({ accountIds: [PARIS], system: true });
  });

  it("keeps treating every account when the task is only called once a day, or after a long gap", async () => {
    await shops();
    // Jamais passée : tout le monde, étapes de l'installation comprises.
    const first = new Date("2026-12-05T04:17:00Z");
    expect(await dailyDue(sql, ALL, first)).toEqual({ accountIds: ALL, system: true, hourly: false });
    for (const id of ALL) await markDailyRun(sql, id, first);
    await ran("2026-12-05T04:18:00Z", true);
    // Le lendemain à la même heure, sans passage entre-temps : tout le monde encore, même Los Angeles où il est 20:17.
    expect(await dailyDue(sql, ALL, new Date("2026-12-06T04:17:00Z"))).toEqual({ accountIds: ALL, system: true, hourly: false });
    // Un compte qui n'est plus actif n'est pas traité ; sans compte, rien.
    expect((await dailyDue(sql, [PARIS], new Date("2026-12-06T04:17:00Z"))).accountIds).toEqual([PARIS]);
    expect((await dailyDue(sql, [], new Date("2026-12-06T04:17:00Z"))).accountIds).toEqual([]);
  });

  it("lists the accounts due and marks them done through the API, for the server only", async () => {
    await shops();
    await sql`update user_preferences set timezone = 'Mars/Olympus' where user_id = 'tokyo'`; // inconnu : l'heure de Paris
    const due = (await req("GET", "/api/accounts/daily")).json as { accountIds: string[]; system: boolean; hourly: boolean };
    expect({ ...due, accountIds: [...due.accountIds].sort() }).toEqual({ accountIds: ALL, system: true, hourly: false });
    expect((await req("GET", "/api/accounts/daily", undefined, { "X-Dexlane-Browser": "1" })).status).toBeGreaterThanOrEqual(401);
    const startedAt = new Date().toISOString();
    expect((await req("POST", "/api/accounts/daily/done", { startedAt }, { "X-Dexlane-Account": TOKYO })).status).toBe(200);
    expect((await req("POST", "/api/accounts/daily/done", {}, { "X-Dexlane-Account": TOKYO })).status).toBe(400);
    const [tokyo] = await sql<{ day: string; paris: string }[]>`select daily_run_on::text as day, (${startedAt}::timestamptz at time zone 'Europe/Paris')::date::text as paris from accounts where id = ${TOKYO}`;
    expect(tokyo!.day).toBe(tokyo!.paris);
    expect([...(await req("GET", "/api/accounts/daily")).json.accountIds].sort()).toEqual([PARIS, LA]);
  });
});

import { describe, expect, it } from "vitest";
import { useTestDb } from "@dexlane/db/testing";
import { createApp } from "../src/app";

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
});

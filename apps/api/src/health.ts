import type { Hono } from "hono";
import { z } from "zod";
import type { Db } from "@dexlane/db";
import type { Env } from "./env";
import { HttpError, parseJsonBody } from "./http";

/*
 * Surveillance (#54) : les tâches planifiées notent leur passage, et deux adresses publiques disent à un service de
 * surveillance si le service répond (/health) et si les tâches passent (/health/tasks).
 */

/** Les tâches planifiées, et le délai au-delà duquel leur dernier passage réussi est « en retard ». */
export const CRON_TASKS: Record<string, { label: string; maxAgeHours: number }> = {
  daily: { label: "tâche quotidienne (/cron/daily)", maxAgeHours: 26 },
  catalog: { label: "catalogue (/cron/catalog, chaque heure)", maxAgeHours: 3 },
  emails: { label: "file des e-mails (/cron/emails, chaque minute)", maxAgeHours: 1 },
};

export type TaskState = "ok" | "late" | "failing" | "unknown";
export interface TaskHealth { state: TaskState; lastRunAt: Date | null; lastOkAt: Date | null; lastOk: boolean | null }

const runBody = z.strictObject({
  task: z.enum(Object.keys(CRON_TASKS) as [string, ...string[]]),
  ok: z.boolean(),
  startedAt: z.iso.datetime(),
  detail: z.record(z.string(), z.unknown()).optional(),
});

/** L'état d'une tâche : jamais passée (inconnue : une installation peut ne pas avoir de tâches planifiées), en échec, en retard. */
export async function taskHealth(root: Db, now = new Date()): Promise<Record<string, TaskHealth>> {
  const rows = await root<{ task: string; lastRunAt: Date; lastOk: boolean; lastOkAt: Date | null }[]>`
    select task, max(finished_at) as last_run_at,
           (array_agg(ok order by finished_at desc))[1] as last_ok,
           max(finished_at) filter (where ok) as last_ok_at
      from cron_runs group by task`;
  const byTask = new Map(rows.map((r) => [r.task, r]));
  return Object.fromEntries(Object.entries(CRON_TASKS).map(([task, rule]) => {
    const row = byTask.get(task);
    if (!row) return [task, { state: "unknown", lastRunAt: null, lastOkAt: null, lastOk: null }];
    const late = !row.lastOkAt || now.getTime() - row.lastOkAt.getTime() > rule.maxAgeHours * 3_600_000;
    const state: TaskState = !row.lastOk ? "failing" : late ? "late" : "ok";
    return [task, { state, lastRunAt: row.lastRunAt, lastOkAt: row.lastOkAt, lastOk: row.lastOk }];
  }));
}

export function registerHealthRoutes(app: Hono<Env>, deps: { root: Db }): void {
  const { root } = deps;

  /** Une tâche planifiée note son passage (serveur seulement). Les passages de plus de 60 jours sont oubliés. */
  app.post("/api/system/cron-runs", async (c) => {
    if (c.req.header("X-Dexlane-Browser") === "1") throw new HttpError(403, "FORBIDDEN", "reserved to the server");
    const body = await parseJsonBody(c, runBody);
    await root`insert into cron_runs (task, started_at, ok, detail) values (${body.task}, ${body.startedAt}, ${body.ok}, ${body.detail ? root.json(body.detail as never) : null})`;
    await root`delete from cron_runs where finished_at < now() - interval '60 days'`;
    return c.json({ ok: true }, 201);
  });

  /** Le service répond : la base aussi. 503 sinon. */
  app.get("/api/public/health", async (c) => {
    try {
      await root`select 1`;
      return c.json({ status: "ok", database: "ok" });
    } catch {
      return c.json({ status: "down", database: "unreachable" }, 503);
    }
  });

  /** Les tâches planifiées passent : 503 si l'une est en échec ou en retard (une tâche jamais passée ne compte pas). */
  app.get("/api/public/health/tasks", async (c) => {
    const tasks = await taskHealth(root);
    const degraded = Object.values(tasks).some((t) => t.state === "failing" || t.state === "late");
    return c.json({ status: degraded ? "degraded" : "ok", tasks }, degraded ? 503 : 200);
  });
}

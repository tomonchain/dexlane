import type { Hono } from "hono";
import { z } from "zod";
import type { Db } from "@dexlane/db";
import type { Env } from "./env";
import { HttpError, parseJsonBody } from "./http";
import { refreshSecrets, unreadableSecrets } from "./secrets";

/*
 * Surveillance (#54) : les tâches planifiées notent leur passage, et deux adresses publiques disent à un service de
 * surveillance si le service répond (/health) et si les tâches passent (/health/tasks).
 */

/** Les tâches planifiées, et le délai au-delà duquel leur dernier passage réussi est « en retard ». */
export const CRON_TASKS: Record<string, { label: string; maxAgeHours: number }> = {
  daily: { label: "tâche quotidienne (/cron/daily)", maxAgeHours: 26 },
  catalog: { label: "catalogue (/cron/catalog, chaque heure)", maxAgeHours: 3 },
  orders: { label: "commandes des canaux (/cron/orders, chaque heure)", maxAgeHours: 3 },
  emails: { label: "file des e-mails (/cron/emails, chaque minute)", maxAgeHours: 1 },
};

/** L'heure, dans le fuseau du compte, à partir de laquelle sa journée commence pour la tâche quotidienne (#234). */
export const DAILY_HOUR = 5;
/** Deux passages de la tâche quotidienne à moins de ce délai : elle est appelée chaque heure, pas une fois par jour. */
const HOURLY_GAP_MINUTES = 90;
/** L'heure (UTC) des étapes communes à l'installation (taux de change, conservation, rapport anonyme). */
const SYSTEM_HOUR_UTC = 4;

export interface DailyDue {
  /** Les comptes à traiter maintenant, du plus ancien au plus récent. */
  accountIds: string[];
  /** Les étapes communes à l'installation sont à faire à ce passage. */
  system: boolean;
  /** La tâche est appelée chaque heure ; sinon (une fois par jour, ou après une longue coupure) elle rattrape tout. */
  hourly: boolean;
}

/**
 * Qui la tâche quotidienne doit-elle traiter maintenant (#234) ? Appelée chaque heure, elle prend les comptes dont la
 * journée a commencé (`DAILY_HOUR`, dans leur fuseau) et qu'elle n'a pas encore traités ce jour-là : une mise en ligne
 * planifiée part ainsi le matin du vendeur, où qu'il soit. Une installation qui ne l'appelle qu'une fois par jour garde
 * son rythme : sans passage dans les 90 dernières minutes, tout compte pas encore traité ce jour-là (le sien) est pris,
 * quelle que soit l'heure chez lui.
 */
export async function dailyDue(root: Db, activeIds: string[], now = new Date()): Promise<DailyDue> {
  const [last] = await root<{ hourly: boolean; systemDone: boolean }[]>`
    select coalesce(bool_or(finished_at > ${now}::timestamptz - make_interval(mins => ${HOURLY_GAP_MINUTES})), false) as hourly,
           coalesce(bool_or((detail->>'system')::boolean and started_at >= date_trunc('day', ${now}::timestamptz at time zone 'UTC') at time zone 'UTC'), false) as system_done
      from cron_runs where task = 'daily' and finished_at <= ${now}`;
  const hourly = last!.hourly;
  const system = !last!.systemDone && (!hourly || now.getUTCHours() >= SYSTEM_HOUR_UTC);
  if (activeIds.length === 0) return { accountIds: [], system, hourly };
  const rows = await root<{ id: string }[]>`
    with zoned as (
      select a.id, a.daily_run_on, ${now}::timestamptz at time zone ${accountZone(root)} as local
        from accounts a where a.id in ${root(activeIds)}
    )
    select id from zoned
     where daily_run_on is distinct from local::date and (${!hourly} or extract(hour from local) >= ${DAILY_HOUR})`;
  const due = new Set(rows.map((r) => r.id));
  return { accountIds: activeIds.filter((id) => due.has(id)), system, hourly };
}

/** La tâche quotidienne est passée pour ce compte : le jour qu'il était chez lui quand le passage a commencé. */
export async function markDailyRun(root: Db, accountId: string, startedAt = new Date()): Promise<void> {
  await root`update accounts a set daily_run_on = (${startedAt}::timestamptz at time zone ${accountZone(root)})::date where a.id = ${accountId}`;
}

/**
 * Le fuseau du compte `a` d'une requête faite hors de tout compte : celui de son propriétaire, comme
 * `account_timezone()` ; l'heure de Paris s'il n'en a pas, ou si Postgres ne le connaît pas.
 */
const accountZone = (root: Db) => root`
  coalesce((select p.timezone from user_preferences p
             where p.account_id = a.id
               and p.user_id = (select u.id from auth_users u where u."accountId" = a.id::text order by u."createdAt", u.id limit 1)
               and p.timezone in (select name from pg_timezone_names)), 'Europe/Paris')`;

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

const doneBody = z.strictObject({ startedAt: z.iso.datetime() });

export function registerHealthRoutes(app: Hono<Env>, deps: { root: Db; activeAccountIds: () => Promise<string[]> }): void {
  const { root } = deps;

  /** Une tâche planifiée note son passage (serveur seulement). Les passages de plus de 60 jours sont oubliés. */
  app.post("/api/system/cron-runs", async (c) => {
    if (c.req.header("X-Dexlane-Browser") === "1") throw new HttpError(403, "FORBIDDEN", "reserved to the server");
    const body = await parseJsonBody(c, runBody);
    await root`insert into cron_runs (task, started_at, ok, detail) values (${body.task}, ${body.startedAt}, ${body.ok}, ${body.detail ? root.json(body.detail as never) : null})`;
    await root`delete from cron_runs where finished_at < now() - interval '60 days'`;
    return c.json({ ok: true }, 201);
  });

  /**
   * Les comptes que la tâche quotidienne doit traiter à ce passage, et si les étapes communes à l'installation sont à
   * faire (#234). Serveur seulement.
   */
  app.get("/api/accounts/daily", async (c) => {
    if (c.req.header("X-Dexlane-Browser") === "1") throw new HttpError(403, "FORBIDDEN", "reserved to the server");
    return c.json(await dailyDue(root, await deps.activeAccountIds()));
  });

  /** La tâche quotidienne a fini pour le compte désigné : il ne sera pas repris avant sa prochaine journée. */
  app.post("/api/accounts/daily/done", async (c) => {
    if (c.req.header("X-Dexlane-Browser") === "1") throw new HttpError(403, "FORBIDDEN", "reserved to the server");
    const { startedAt } = await parseJsonBody(c, doneBody);
    await markDailyRun(root, c.var.accountId, new Date(startedAt));
    return c.json({ ok: true });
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
    // Des clés saisies dans l'application qui ne se lisent plus (#275) : leur nombre, jamais leurs noms (route publique).
    await refreshSecrets(root);
    const unreadable = unreadableSecrets().length;
    const degraded = Object.values(tasks).some((t) => t.state === "failing" || t.state === "late") || unreadable > 0;
    return c.json({ status: degraded ? "degraded" : "ok", tasks, secrets: { state: unreadable > 0 ? "unreadable" : "ok", unreadable } }, degraded ? 503 : 200);
  });
}

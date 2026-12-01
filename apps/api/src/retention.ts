import type { Hono } from "hono";
import type { Db } from "@dexlane/db";
import type { Env } from "./env";
import { HttpError } from "./http";

/*
 * Conservation des données (#127) : ce qui a passé son échéance ne reste pas en base. Une fois par jour, pour toute
 * l'installation : les sessions expirées (adresse IP et navigateur compris) et les liens de vérification ou de
 * réinitialisation échus. La politique de confidentialité s'y engage.
 */

export interface RetentionReport {
  sessions: number;
  verifications: number;
}

export async function purgeExpired(root: Db, now = new Date()): Promise<RetentionReport> {
  const sessions = await root`delete from auth_sessions where "expiresAt" < ${now}`;
  const verifications = await root`delete from auth_verifications where "expiresAt" < ${now}`;
  return { sessions: sessions.count, verifications: verifications.count };
}

/** Appelée par la tâche quotidienne (/cron/daily), pour l'installation entière : jamais par un navigateur. */
export function registerRetentionRoutes(app: Hono<Env>, deps: { root: Db }): void {
  app.post("/api/system/retention", async (c) => {
    if (c.req.header("X-Dexlane-Browser") === "1") throw new HttpError(403, "SERVER_ONLY", "server only");
    return c.json(await purgeExpired(deps.root));
  });
}

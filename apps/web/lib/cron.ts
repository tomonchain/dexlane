import "server-only";
import { callApi } from "@/lib/backend";

/**
 * Une tâche planifiée note son passage, réussi ou non, pour la surveillance (/health/tasks, #54). Une erreur ici ne fait
 * pas échouer la tâche elle-même.
 */
export async function recordCronRun(task: "daily" | "catalog" | "orders" | "emails", startedAt: Date, ok: boolean, detail?: Record<string, unknown>): Promise<void> {
  try {
    await callApi("/api/system/cron-runs", { method: "POST", body: JSON.stringify({ task, ok, startedAt: startedAt.toISOString(), ...(detail ? { detail } : {}) }) });
  } catch (e) {
    console.error(e);
  }
}

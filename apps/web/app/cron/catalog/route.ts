import { timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { callApi } from "@/lib/backend";
import { recordCronRun } from "@/lib/cron";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Tâche horaire (Vercel Cron, voir vercel.json) : importe les séries françaises qui manquent encore au catalogue, les plus
 * récentes d'abord, pendant quatre minutes. Une série prend jusqu'à une minute : en un à deux jours, tout le catalogue est
 * là ; ensuite, chaque passage constate qu'il ne reste rien et s'arrête aussitôt. Protégée par `CRON_SECRET`.
 */
export async function GET(req: NextRequest): Promise<Response> {
  const secret = process.env.CRON_SECRET ?? "";
  const presented = Buffer.from(req.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  if (!secret || presented.length !== expected.length || !timingSafeEqual(presented, expected)) {
    return Response.json({ error: { code: "UNAUTHORIZED", message: "cron secret required" } }, { status: 401 });
  }
  const startedAt = new Date();
  try {
    const res = await callApi("/api/catalog/import/next", { method: "POST", body: JSON.stringify({ language: "fr", budgetSeconds: 240 }) });
    await recordCronRun("catalog", startedAt, res.ok, { status: res.status });
    return Response.json(await res.json().catch(() => null), { status: res.status });
  } catch (e) {
    console.error(e);
    await recordCronRun("catalog", startedAt, false, { error: "API unreachable" });
    return Response.json({ error: { code: "API_UNREACHABLE", message: "the dexlane API is not reachable" } }, { status: 502 });
  }
}

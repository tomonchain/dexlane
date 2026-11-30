import { timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { callApi } from "@/lib/backend";
import { recordCronRun } from "@/lib/cron";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * File des e-mails (Vercel Cron, chaque minute, voir vercel.json ; #156) : envoie ce qui est dû, avec les nouvelles
 * tentatives, les plages d'envoi et le plafond quotidien ; prépare les exports de données demandés, efface les comptes
 * arrivés au bout de leur délai de grâce, prévient d'une connexion eBay perdue et des publications planifiées en échec.
 * Sur une installation hors de Vercel, à appeler chaque minute avec `Authorization: Bearer $CRON_SECRET`.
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
    const res = await callApi("/api/emails/process", { method: "POST" });
    const body = (await res.json().catch(() => null)) as { queue?: Record<string, number> } | null;
    await recordCronRun("emails", startedAt, res.ok, { status: res.status, ...(body?.queue ?? {}) });
    return Response.json(body, { status: res.status });
  } catch (e) {
    console.error(e);
    await recordCronRun("emails", startedAt, false, { error: "API unreachable" });
    return Response.json({ error: { code: "API_UNREACHABLE", message: "the dexlane API is not reachable" } }, { status: 502 });
  }
}

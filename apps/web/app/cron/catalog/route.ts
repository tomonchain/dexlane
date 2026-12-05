import { timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { taskHasTimeFor } from "@dexlane/shared";
import { callApi } from "@/lib/backend";
import { recordCronRun } from "@/lib/cron";

export const dynamic = "force-dynamic";
// La même durée que TASK_MAX_MS (@dexlane/shared), écrite en clair : Next lit cette valeur sans exécuter le module.
export const maxDuration = 300;

/** Un relevé de bonnes affaires prend jusqu'à 50 secondes. */
const SCAN_MS = 50_000;

/**
 * Tâche horaire (Vercel Cron, voir vercel.json) : importe les séries qui manquent encore au catalogue dans la langue des
 * cartes du pays de la boutique (le français en France, l'anglais aux États-Unis, #223), les plus récentes d'abord,
 * pendant un peu plus de trois minutes. Une série prend jusqu'à une minute : en un à deux jours, tout le catalogue est
 * là ; ensuite, chaque passage constate qu'il ne reste rien et s'arrête aussitôt. Puis, pour les comptes en accès
 * anticipé, relève les annonces eBay des cartes suivies (scanner de bonnes affaires, #128). Protégée par `CRON_SECRET`.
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
    const res = await callApi("/api/catalog/import/next", { method: "POST", body: JSON.stringify({ budgetSeconds: 190 }) });
    const ebayDeals = await scanEbayDeals(startedAt);
    await recordCronRun("catalog", startedAt, res.ok, { status: res.status, ebayDeals });
    return Response.json({ ...((await res.json().catch(() => null)) as object | null), ebayDeals }, { status: res.status });
  } catch (e) {
    console.error(e);
    await recordCronRun("catalog", startedAt, false, { error: "API unreachable" });
    return Response.json({ error: { code: "API_UNREACHABLE", message: "the dexlane API is not reachable" } }, { status: 502 });
  }
}

/**
 * Scanner de bonnes affaires eBay (en test) : chaque compte en accès anticipé, tant qu'il reste du temps (un relevé prend
 * jusqu'à 50 secondes). Un échec n'arrête pas la tâche : il est compté.
 */
async function scanEbayDeals(startedAt: Date): Promise<{ accounts: number; failed: number }> {
  let accountIds: string[] = [];
  try {
    const res = await callApi("/api/accounts/active?beta=true");
    accountIds = ((await res.json()) as { accountIds: string[] }).accountIds;
  } catch (e) {
    console.error(e);
    return { accounts: 0, failed: 1 };
  }
  let accounts = 0;
  let failed = 0;
  for (const accountId of accountIds) {
    if (!taskHasTimeFor(Date.now() - startedAt.getTime(), SCAN_MS)) break;
    try {
      const res = await callApi("/api/buying/ebay/scan", { method: "POST", accountId });
      accounts++;
      // Sans clés eBay (503), il n'y a rien à relever : ce n'est pas un échec de la tâche. eBay qui ne répond plus ou
      // refuse les clés arrête le relevé du compte : c'en est un.
      const body = (await res.json().catch(() => null)) as { stopped?: string | null } | null;
      if ((!res.ok && res.status !== 503) || body?.stopped) failed++;
      // Les clés sont refusées pour tous les comptes : inutile d'essayer les suivants.
      if (body?.stopped === "EBAY_BAD_CREDENTIALS") break;
    } catch (e) {
      console.error(e);
      failed++;
    }
  }
  return { accounts, failed };
}

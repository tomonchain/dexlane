import { timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { taskHasTimeFor } from "@dexlane/shared";
import { callApi } from "@/lib/backend";
import { recordCronRun } from "@/lib/cron";

export const dynamic = "force-dynamic";
// La même durée que TASK_MAX_MS (@dexlane/shared), écrite en clair : Next lit cette valeur sans exécuter le module.
export const maxDuration = 300;

/** Une synchronisation de compte prend au plus une minute (appels aux canaux compris). */
const ACCOUNT_MS = 60_000;

/**
 * Tâche horaire (Vercel Cron, voir vercel.json) : les commandes des canaux réels entrent dans Dexlane dans l'heure, au
 * lieu d'attendre la tâche quotidienne (#287). Pour chaque compte qui a un canal en mode réel et au moins une annonce en
 * cours : commandes nouvelles (stock réservé, envoi à préparer), frais, remboursements et annulations des commandes
 * déjà importées, puis quantités annoncées. Les prix restent à la tâche quotidienne. Un compte qui n'a plus le temps
 * d'être traité attend le passage suivant. Protégée par `CRON_SECRET`.
 */
export async function GET(req: NextRequest): Promise<Response> {
  const secret = process.env.CRON_SECRET ?? "";
  const presented = Buffer.from(req.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  if (!secret || presented.length !== expected.length || !timingSafeEqual(presented, expected)) {
    return Response.json({ error: { code: "UNAUTHORIZED", message: "cron secret required" } }, { status: 401 });
  }
  const startedAt = new Date();
  let accountIds: string[];
  try {
    const res = await callApi("/api/accounts/active?channels=live");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    accountIds = ((await res.json()) as { accountIds: string[] }).accountIds;
  } catch (e) {
    console.error(e);
    await recordCronRun("orders", startedAt, false, { error: "could not list accounts" });
    return Response.json({ error: { code: "API_UNREACHABLE", message: "could not list accounts" } }, { status: 502 });
  }

  let accounts = 0;
  let orders = 0;
  let failed = 0;
  let channelErrors = 0;
  let deferred = 0;
  for (const [index, accountId] of accountIds.entries()) {
    if (!taskHasTimeFor(Date.now() - startedAt.getTime(), ACCOUNT_MS)) {
      deferred = accountIds.length - index;
      break;
    }
    accounts++;
    try {
      const res = await callApi("/api/channels/orders/sync", { method: "POST", accountId });
      const body = (await res.json().catch(() => null)) as { orders?: number; errors?: number } | null;
      orders += body?.orders ?? 0;
      // Comme dans la tâche quotidienne, une commande ou une annonce refusée par le canal (connexion eBay expirée, par
      // exemple) ne fait pas échouer la tâche : elle reste visible dans l'application et sera retentée. Seul un appel
      // qui n'aboutit pas compte comme un échec.
      channelErrors += body?.errors ?? 0;
      if (!res.ok) failed++;
    } catch (e) {
      console.error(e);
      failed++;
    }
  }
  const ok = failed === 0;
  // Le passage, pour la surveillance : combien de comptes et de commandes, sans autre détail.
  await recordCronRun("orders", startedAt, ok, { accounts, orders, channelErrors, failedAccounts: failed, deferredAccounts: deferred });
  return Response.json({ accounts, orders, channelErrors, failed, deferred }, { status: ok ? 200 : 502 });
}

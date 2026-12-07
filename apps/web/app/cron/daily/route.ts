import { timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { dailyPriceDeadline } from "@dexlane/shared";
import { callApi } from "@/lib/backend";
import { recordCronRun } from "@/lib/cron";

export const dynamic = "force-dynamic";
// La même durée que TASK_MAX_MS (@dexlane/shared), écrite en clair : Next lit cette valeur sans exécuter le module.
export const maxDuration = 300;

/** Une étape plus longue que cela est écrite dans les journaux : si la tâche est arrêtée en route, on sait où (#271). */
const SLOW_STEP_MS = 30_000;

/**
 * Tâche quotidienne (Vercel Cron, voir vercel.json), appelée chaque heure : elle traite les comptes dont la journée
 * vient de commencer (5 h dans leur fuseau, #234) et qu'elle n'a pas encore traités ce jour-là ; appelée une seule fois
 * par jour, elle les traite tous. D'abord, une fois par jour pour l'installation, les taux de change du jour
 * (#220). Puis, pour chaque compte à traiter : relève les cotations des cartes en stock,
 * publie les annonces planifiées pour aujourd'hui, synchronise les canaux de vente, relit le profil du vendeur sur eBay
 * (#283), suit les colis en route et rappelle
 * les avis à demander, recalcule la progression (ventes confirmées, niveau, succès) et génère les récaps dus, met en file
 * les e-mails du jour, puis envoie le résumé du matin sur les téléphones abonnés. Enfin, une fois pour l'installation, le rapport anonyme du jour (#131,
 * coupé par `DEXLANE_TELEMETRY=off`). Vercel présente `CRON_SECRET` en jeton porteur ; sans lui, rien ne s'exécute.
 *
 * La fonction est arrêtée net à `maxDuration` : le relevé des cotes, l'étape la plus longue, reçoit un délai tiré du
 * temps qui reste (`dailyPriceDeadline`), et un compte qui n'aurait plus le temps d'aller au bout attend le passage
 * suivant (#271).
 */
export async function GET(req: NextRequest): Promise<Response> {
  const secret = process.env.CRON_SECRET ?? "";
  const presented = Buffer.from(req.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  if (!secret || presented.length !== expected.length || !timingSafeEqual(presented, expected)) {
    return Response.json({ error: { code: "UNAUTHORIZED", message: "cron secret required" } }, { status: 401 });
  }
  const startedAt = new Date();
  const run = async (path: string, accountId?: string, body?: unknown) => {
    const began = Date.now();
    try {
      const res = await callApi(path, { method: "POST", accountId, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { status: res.status, body: (await res.json().catch(() => null)) as unknown };
    } catch (e) {
      console.error(e);
      return { status: 502, body: null };
    } finally {
      const took = Date.now() - began;
      if (took > SLOW_STEP_MS) console.warn(`[cron/daily] ${path.split("?")[0]} : ${Math.round(took / 1000)} s`);
    }
  };
  // Chaque compte actif a ses cartes, son planning, ses canaux et ses abonnements : la tâche tourne pour chacun, au
  // matin de son fuseau. L'API dit lesquels sont à traiter à ce passage.
  let accountIds: string[];
  let system: boolean;
  try {
    const res = await callApi("/api/accounts/daily");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    ({ accountIds, system } = (await res.json()) as { accountIds: string[]; system: boolean });
  } catch (e) {
    console.error(e);
    await recordCronRun("daily", startedAt, false, { error: "could not list accounts" });
    return Response.json({ error: { code: "API_UNREACHABLE", message: "could not list accounts" } }, { status: 502 });
  }
  // Les taux de change d'abord : les prix des comptes hors de la devise de leur source en dépendent. Un échec laisse
  // les derniers taux connus en place et ne fait pas échouer la tâche.
  const rates = system ? await run("/api/system/rates/refresh") : null;
  const accounts = [];
  let deferred = 0;
  for (const [index, accountId] of accountIds.entries()) {
    // Plus assez de temps pour un compte entier : lui et les suivants attendent le passage suivant.
    const priceDeadline = dailyPriceDeadline(Date.now() - startedAt.getTime());
    if (priceDeadline === null) {
      deferred = accountIds.length - index;
      break;
    }
    const prices = await run(`/api/prices/refresh?deadlineMs=${priceDeadline}`, accountId);
    const publications = await run("/api/publications/run", accountId);
    const channels = await run("/api/channels/sync", accountId);
    // Le profil du vendeur sur eBay (#283) : évaluations, boutique. Son échec ne fait pas échouer la tâche.
    const ebayProfile = await run("/api/channels/ebay/profile/refresh", accountId);
    // Où en sont les colis, puis les avis à demander pour les ventes livrées depuis 24 h.
    const tracking = await run("/api/shipments/tracking/refresh", accountId);
    const reviews = await run("/api/sales/reviews/remind", accountId);
    // Journal rattrapé, ventes confirmées, niveau et succès recalculés ; le 1er du mois, le récap du mois écoulé.
    const progression = await run("/api/insights/daily", accountId);
    // Ce que l'édition ajoute (facturation de l'édition hébergée, #118) ; rien pour une installation.
    const edition = await run("/api/edition/daily", accountId);
    // E-mails du jour (#156) : connexion eBay qui expire, relances de démarrage, commandes à préparer à 8 h. La file
    // (/cron/emails, chaque minute) les envoie.
    const emails = await run("/api/emails/daily", accountId);
    // En dernier : le résumé envoyé sur le téléphone compte ce que les étapes précédentes viennent de faire.
    const notifications = await run("/api/notifications/digest", accountId);
    // Le compte est traité pour aujourd'hui, étapes en erreur comprises : il ne revient pas au passage suivant.
    await run("/api/accounts/daily/done", accountId, { startedAt: startedAt.toISOString() });
    accounts.push({ accountId, prices, publications, channels, ebayProfile: { status: ebayProfile.status }, tracking, reviews, progression, edition, emails, notifications });
  }
  // Sessions et liens échus, pour toute l'installation (#127).
  const retention = system ? await run("/api/system/retention") : null;
  // Le rapport anonyme de l'installation : son échec ne fait pas échouer la tâche.
  const telemetry = system ? await run("/api/system/telemetry/send") : null;
  const ok = (!retention || retention.status === 200) && accounts.every((a) => [a.prices, a.publications, a.channels, a.tracking, a.reviews, a.progression, a.edition, a.emails, a.notifications].every((r) => r.status === 200));
  // Le passage, pour la surveillance : combien de comptes, et lesquels ont eu une étape en erreur (sans autre détail).
  const failed = accounts.filter((a) => [a.prices, a.publications, a.channels, a.tracking, a.reviews, a.progression, a.edition, a.emails, a.notifications].some((r) => r.status !== 200));
  // `system` : les étapes communes ont été faites à ce passage ; l'API s'en sert pour ne les refaire que le lendemain.
  const detail = system && retention && telemetry && rates
    ? { telemetry: (telemetry.body as { outcome?: string } | null)?.outcome ?? `HTTP ${telemetry.status}`, retention: retention.body, rates: rates.status === 200 ? rates.body : `HTTP ${rates.status}` }
    : {};
  await recordCronRun("daily", startedAt, ok, { accounts: accounts.length, failedAccounts: failed.length, deferredAccounts: deferred, system, ...detail });
  return Response.json({ accounts, deferred, system, retention: retention?.body ?? null, telemetry: telemetry?.body ?? null, rates: rates?.body ?? null }, { status: ok ? 200 : 502 });
}

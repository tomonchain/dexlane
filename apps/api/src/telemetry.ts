import type { Hono } from "hono";
import type { Db } from "@dexlane/db";
import { DEFAULT_LISTING_SETTINGS } from "@dexlane/listings";
import { DEFAULT_ALERT_SETTINGS, DEFAULT_SETTINGS } from "@dexlane/pricing";
import type { Env } from "./env";
import { HttpError } from "./http";

/*
 * Télémétrie anonyme de l'installation (#131). Une fois par jour, la tâche quotidienne envoie un rapport : identifiant
 * d'installation tiré au hasard, version, volumes et réglages utilisés, en nombres de comptes. Jamais de nom, d'adresse,
 * de carte précise ni de montant. Active par défaut ; `DEXLANE_TELEMETRY=off` la coupe. L'administrateur voit dans
 * Réglages ce qui part, mot pour mot.
 */

export const DEFAULT_TELEMETRY_URL = "https://dexlane.app/api/telemetry";
/** Un rapport par jour au plus : la tâche quotidienne peut repasser sans renvoyer. */
const RESEND_AFTER_HOURS = 20;

export interface TelemetryConfig {
  enabled: boolean;
  endpoint: string;
}

/** D'après l'environnement : active sauf `DEXLANE_TELEMETRY=off` ; adresse de réception `DEXLANE_TELEMETRY_URL`. */
export function telemetryConfigFromEnv(env: Record<string, string | undefined> = process.env): TelemetryConfig {
  const flag = env.DEXLANE_TELEMETRY?.trim().toLowerCase();
  return {
    enabled: !(flag === "off" || flag === "0" || flag === "false" || flag === "no"),
    endpoint: env.DEXLANE_TELEMETRY_URL?.trim() || DEFAULT_TELEMETRY_URL,
  };
}

/** Nombre de comptes par valeur d'un réglage. */
export type Distribution = Record<string, number>;

export interface TelemetryReport {
  schema: 1;
  instanceId: string;
  edition: "self-hosted" | "cloud";
  version: string | null;
  generatedAt: string;
  instance: { signup: "open" | "invite"; plans: boolean };
  volumes: {
    accounts: number;
    users: number;
    /** Comptes avec une activité enregistrée sur 7 jours. */
    activeAccounts7d: number;
    /** Exemplaires en stock (hors archives) et cartes distinctes (offres) qui en ont. */
    cardsInStock: number;
    offersInStock: number;
    /** Annonces en ligne par canal (hors simulation). */
    listed: Distribution;
    simulatedListings: number;
    catalogSets: number;
    catalogSetsByLanguage: Distribution;
    catalogCards: number;
    scansThisMonth: number;
    watchedCards: number;
  };
  /** Réglages : nombre de comptes par valeur (un compte sans réglage enregistré compte pour la valeur par défaut). */
  settings: {
    pricingStrategy: Distribution;
    conditionPercentCustom: number;
    priceAlertsCustom: number;
    intakeMode: Distribution;
    slipPaper: Distribution;
    channelModes: Record<string, Distribution>;
    ebayMarketplace: Distribution;
    autoCompose: Distribution;
    titleTemplateCustom: number;
    promoPhoto: number;
    /** Comptes qui ont laissé chaque notification active. */
    notifications: Distribution;
    onboardingDone: number;
    levels: Distribution;
    earlyAccess: number;
  };
  /** Comptes qui se servent de chaque fonctionnalité. */
  features: {
    lots: number;
    scheduledPublications: number;
    autopilot: number;
    watchlist: number;
    supplies: number;
    agents: number;
    teams: number;
    directSales: number;
  };
}

/** Complète une répartition : les comptes sans ligne prennent la valeur par défaut. */
function withDefault(rows: { value: string | null; n: number }[], accounts: number, fallback: string): Distribution {
  const out: Distribution = {};
  for (const r of rows) out[r.value ?? fallback] = (out[r.value ?? fallback] ?? 0) + r.n;
  const missing = accounts - rows.reduce((s, r) => s + r.n, 0);
  if (missing > 0) out[fallback] = (out[fallback] ?? 0) + missing;
  return out;
}

const toDistribution = (rows: { value: string | null; n: number }[]): Distribution =>
  Object.fromEntries(rows.filter((r) => r.n > 0).map((r) => [r.value ?? "none", r.n]));

/** L'identifiant de l'installation, tiré au hasard à la première demande. */
export async function instanceId(root: Db): Promise<string> {
  await root`insert into telemetry_state (singleton) values (true) on conflict do nothing`;
  const [row] = await root<{ instanceId: string }[]>`select instance_id from telemetry_state`;
  return row!.instanceId;
}

/**
 * Le rapport de l'installation, calculé sur toute la base (tous les comptes). Exporté pour l'édition hébergée, qui en
 * tire ses propres chiffres avec la même définition.
 */
export async function buildTelemetryReport(root: Db, opts: { edition?: TelemetryReport["edition"]; version?: string | null; signup: "open" | "invite"; plans: boolean; now?: Date }): Promise<TelemetryReport> {
  const now = opts.now ?? new Date();
  const count = async (query: Promise<{ n: number }[]>) => (await query)[0]?.n ?? 0;
  const dist = (query: Promise<{ value: string | null; n: number }[]>) => query;
  const [
    id, accounts, users, active7d, stock, listed, simulated, sets, setsByLanguage, catalogCards, scans, watched,
    strategy, conditionCustom, alertsCustom, intake, slip, channelModes, marketplace, autoCompose, titleCustom, promo,
    notifications, onboarding, levels, beta,
    lots, scheduled, autopilot, watchlist, supplies, agents, teams, direct,
  ] = await Promise.all([
    instanceId(root),
    count(root`select count(*)::int as n from accounts`),
    count(root`select count(*)::int as n from auth_users`),
    count(root`select count(distinct account_id)::int as n from account_events where occurred_at > ${now}::timestamptz - interval '7 days'`),
    root<{ cards: number; offers: number }[]>`
      select coalesce(sum(on_hand), 0)::int as cards, count(distinct offer_id) filter (where on_hand > 0)::int as offers
        from stock_items where lifecycle <> 'ARCHIVED'`,
    dist(root`select channel as value, count(*)::int as n from listings where status = 'ACTIVE' and not simulated group by 1 order by 1`),
    count(root`select count(*)::int as n from listings where status = 'ACTIVE' and simulated`),
    count(root`select count(*)::int as n from catalog_sets where synced_at is not null`),
    dist(root`select language as value, count(*)::int as n from catalog_sets where synced_at is not null group by 1 order by 1`),
    count(root`select count(*)::int as n from catalog_cards`),
    count(root`select count(*)::int as n from scan_usage where created_at >= date_trunc('month', ${now}::timestamptz)`),
    count(root`select count(*)::int as n from watched_cards`),
    dist(root`select settings->>'strategy' as value, count(*)::int as n from pricing_settings group by 1`),
    count(root`select count(*)::int as n from pricing_settings
                where settings ? 'conditionPercent' and settings->'conditionPercent' <> ${root.json(DEFAULT_SETTINGS.conditionPercent as never)}::jsonb`),
    count(root`select count(*)::int as n from price_alert_settings where settings <> ${root.json(DEFAULT_ALERT_SETTINGS as never)}::jsonb`),
    dist(root`select settings->>'intakeMode' as value, count(*)::int as n from app_settings group by 1`),
    dist(root`select settings->>'slipPaper' as value, count(*)::int as n from app_settings group by 1`),
    root<{ channel: string; mode: string; n: number }[]>`select channel, mode, count(*)::int as n from channel_settings group by 1, 2 order by 1, 2`,
    dist(root`select config->'settings'->>'marketplaceId' as value, count(*)::int as n from channel_settings
               where channel = 'ebay' and config->'settings'->>'marketplaceId' is not null group by 1`),
    dist(root`select coalesce(settings->>'autoCompose', ${String(DEFAULT_LISTING_SETTINGS.autoCompose)}) as value, count(*)::int as n from listing_settings group by 1`),
    count(root`select count(*)::int as n from listing_settings
                where settings->>'titleTemplate' is not null and settings->>'titleTemplate' <> ${DEFAULT_LISTING_SETTINGS.titleTemplate}`),
    count(root`select count(*)::int as n from listing_settings where settings->>'promoPhotoId' is not null`),
    root<{ pref: string; off: number }[]>`
      select key as pref, count(*) filter (where value = 'false'::jsonb)::int as off
        from app_settings, jsonb_each(coalesce(settings->'notifications', '{}'::jsonb)) group by 1`,
    count(root`select count(*)::int as n from app_settings where (settings->>'onboardingDone')::boolean`),
    dist(root`select level::text as value, count(*)::int as n from account_progress group by 1 order by 1`),
    count(root`select count(*)::int as n from account_progress where beta`),
    count(root`select count(distinct account_id)::int as n from offers where kind = 'LOT'`),
    count(root`select count(distinct account_id)::int as n from scheduled_publications`),
    count(root`select count(distinct account_id)::int as n from scan_batches where autopilot`),
    count(root`select count(distinct account_id)::int as n from watched_cards`),
    count(root`select count(distinct account_id)::int as n from supplies`),
    count(root`select count(distinct account_id)::int as n from agent_tokens`),
    count(root`select count(*)::int as n from (select "accountId" from auth_users where "accountId" is not null group by 1 having count(*) > 1) t`),
    count(root`select count(distinct account_id)::int as n from orders where channel = 'direct'`),
  ]);

  const modes: Record<string, Distribution> = {};
  for (const r of channelModes) (modes[r.channel] ??= {})[r.mode] = r.n;
  const notificationKeys = ["sales", "watched", "publications", "supplies", "reviews"];
  const notificationsOn = Object.fromEntries(notificationKeys.map((k) => [k, accounts - (notifications.find((x) => x.pref === k)?.off ?? 0)]));

  return {
    schema: 1,
    instanceId: id,
    edition: opts.edition ?? "self-hosted",
    version: opts.version ?? null,
    generatedAt: now.toISOString(),
    instance: { signup: opts.signup, plans: opts.plans },
    volumes: {
      accounts, users, activeAccounts7d: active7d, cardsInStock: stock[0]!.cards, offersInStock: stock[0]!.offers,
      listed: toDistribution(listed), simulatedListings: simulated,
      catalogSets: sets, catalogSetsByLanguage: toDistribution(setsByLanguage), catalogCards, scansThisMonth: scans, watchedCards: watched,
    },
    settings: {
      pricingStrategy: withDefault(strategy, accounts, DEFAULT_SETTINGS.strategy),
      conditionPercentCustom: conditionCustom,
      priceAlertsCustom: alertsCustom,
      intakeMode: withDefault(intake, accounts, "none"),
      slipPaper: withDefault(slip, accounts, "ROLL_80"),
      channelModes: modes,
      ebayMarketplace: toDistribution(marketplace),
      autoCompose: withDefault(autoCompose, accounts, String(DEFAULT_LISTING_SETTINGS.autoCompose)),
      titleTemplateCustom: titleCustom,
      promoPhoto: promo,
      notifications: notificationsOn,
      onboardingDone: onboarding,
      levels: toDistribution(levels),
      earlyAccess: beta,
    },
    features: { lots, scheduledPublications: scheduled, autopilot, watchlist, supplies, agents, teams, directSales: direct },
  };
}

export interface TelemetryStatus {
  enabled: boolean;
  endpoint: string;
  instanceId: string;
  lastSentAt: Date | null;
  lastTryAt: Date | null;
  lastStatus: string | null;
}

async function status(root: Db, config: TelemetryConfig): Promise<TelemetryStatus> {
  const id = await instanceId(root);
  const [row] = await root<{ lastSentAt: Date | null; lastTryAt: Date | null; lastStatus: string | null }[]>`
    select last_sent_at, last_try_at, last_status from telemetry_state`;
  return { enabled: config.enabled, endpoint: config.endpoint, instanceId: id, ...row! };
}

/** Le rapport irait à cette installation elle-même (l'édition hébergée) : il n'est pas envoyé. */
function sendsToSelf(endpoint: string, publicUrl: string | undefined): boolean {
  try {
    return !!publicUrl && new URL(endpoint).host === new URL(publicUrl).host;
  } catch {
    return false;
  }
}

export interface TelemetryDeps {
  root: Db;
  config: TelemetryConfig;
  report: () => Promise<TelemetryReport>;
  /** Adresse publique de l'installation : pour ne jamais s'envoyer le rapport à soi-même. */
  publicUrl?: string;
  fetcher?: typeof fetch;
}

export type SendOutcome = "sent" | "disabled" | "self" | "recent" | "failed";

/** Envoie le rapport du jour s'il le faut. Un échec est noté, jamais levé : la tâche quotidienne continue. */
export async function sendTelemetry(deps: TelemetryDeps, now = new Date()): Promise<{ outcome: SendOutcome; status?: string }> {
  if (!deps.config.enabled) return { outcome: "disabled" };
  if (sendsToSelf(deps.config.endpoint, deps.publicUrl)) return { outcome: "self" };
  await instanceId(deps.root);
  const [state] = await deps.root<{ lastSentAt: Date | null }[]>`select last_sent_at from telemetry_state`;
  if (state?.lastSentAt && now.getTime() - state.lastSentAt.getTime() < RESEND_AFTER_HOURS * 3_600_000) return { outcome: "recent" };
  let result: string;
  try {
    const res = await (deps.fetcher ?? fetch)(deps.config.endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": "dexlane-telemetry" },
      body: JSON.stringify(await deps.report()),
      signal: AbortSignal.timeout(10_000),
    });
    result = res.ok ? "sent" : `HTTP ${res.status}`;
  } catch {
    result = "unreachable";
  }
  await deps.root`
    update telemetry_state set last_try_at = ${now}, last_status = ${result},
           last_sent_at = case when ${result === "sent"} then ${now}::timestamptz else last_sent_at end`;
  return result === "sent" ? { outcome: "sent" } : { outcome: "failed", status: result };
}

export function registerTelemetryRoutes(app: Hono<Env>, deps: TelemetryDeps): void {
  /**
   * Ce que l'installation envoie, mot pour mot, et où : réservé à l'administrateur (chiffres de toute l'installation).
   * Sous /api/instance : le relais du serveur web réserve /api/system au serveur (#135).
   */
  app.get("/api/instance/telemetry", async (c) => {
    if (c.var.user && c.var.user.role !== "admin") throw new HttpError(403, "FORBIDDEN", "administrators only");
    return c.json({ ...(await status(deps.root, deps.config)), self: sendsToSelf(deps.config.endpoint, deps.publicUrl), report: await deps.report() });
  });

  /** Envoi du rapport du jour (tâche quotidienne, serveur seulement). */
  app.post("/api/system/telemetry/send", async (c) => {
    if (c.req.header("X-Dexlane-Browser") === "1") throw new HttpError(403, "FORBIDDEN", "reserved to the server");
    return c.json(await sendTelemetry(deps));
  });
}

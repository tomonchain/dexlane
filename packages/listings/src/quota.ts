import type { Db } from "@dexlane/db";
import { DomainError, SCANS_PER_MINUTE, UNLIMITED, quotaMonth, type Entitlements, type Feature, type PlanRef } from "@dexlane/shared";

/**
 * Limites du compte et quota de cartes publiées (#140). Le cœur ne connaît pas de forfaits : il compte l'usage et
 * applique les limites que lui donne une source (l'édition, par `useEntitlements`). Sans source : aucune limite. Tout se
 * lit dans la transaction du compte en cours (row-level security).
 */

/** D'où viennent les limites d'un compte. */
export interface EntitlementsSource {
  /** Les limites du compte en cours (`sql` est cloisonné à ce compte). */
  forAccount(sql: Db): Promise<Entitlements>;
  /** Le forfait qui ouvre une fonctionnalité, pour le dire au vendeur ; null : aucun. */
  planWith(sql: Db, feature: Feature): Promise<PlanRef | null>;
}

export const UNLIMITED_SOURCE: EntitlementsSource = { forAccount: async () => UNLIMITED, planWith: async () => null };
let source: EntitlementsSource = UNLIMITED_SOURCE;

/** Branche la source des limites (l'API la reçoit de l'édition). */
export function useEntitlements(next: EntitlementsSource): void {
  source = next;
}

/** Les limites du compte en cours. */
export const entitlements = (sql: Db): Promise<Entitlements> => source.forAccount(sql);
export const planWith = (sql: Db, feature: Feature): Promise<PlanRef | null> => source.planWith(sql, feature);

/** Refuse ce que les limites du compte ne comprennent pas, en disant quel forfait le comprend. */
export async function requireFeature(sql: Db, feature: Feature, what: string): Promise<void> {
  const limits = await entitlements(sql);
  if (limits.features.includes(feature)) return;
  const needed = await planWith(sql, feature);
  throw new DomainError(
    "FEATURE_NOT_IN_PLAN",
    needed ? `${what} : disponible à partir du forfait ${needed.name}` : `${what} : non compris dans ton forfait`,
    { feature, plan: limits.plan?.id ?? null, requiredPlan: needed?.id ?? null },
  );
}

export async function hasFeature(sql: Db, feature: Feature): Promise<boolean> {
  return (await entitlements(sql)).features.includes(feature);
}

export interface QuotaState {
  limits: Entitlements;
  /** Premier jour du mois du quota (AAAA-MM-JJ). */
  month: string;
  /** Cartes publiées ce mois-ci. */
  used: number;
  /** Cartes comprises dans le forfait ; null : sans limite. */
  included: number | null;
  /** Cartes des packs ajoutés ce mois-ci. */
  packCards: number;
  packs: { id: string; cards: number; priceCents: number; automatic: boolean; createdAt: Date }[];
  /** Forfait + packs ; null : sans limite. */
  limit: number | null;
  /** Ce qui reste à publier ce mois-ci ; null : sans limite. */
  remaining: number | null;
}

export async function quotaState(sql: Db, now = new Date()): Promise<QuotaState> {
  const limits = await entitlements(sql);
  const month = quotaMonth(now);
  const [[usage], packs] = await Promise.all([
    sql<{ used: number }[]>`select count(*)::int as used from publication_usage where month = ${month}`,
    sql<QuotaState["packs"]>`select id, cards, price_cents, automatic, created_at from quota_packs where month = ${month} order by created_at`,
  ]);
  const packCards = packs.reduce((n, p) => n + p.cards, 0);
  const limit = limits.cardsPerMonth === null ? null : limits.cardsPerMonth + packCards;
  return {
    limits, month, used: usage!.used, included: limits.cardsPerMonth, packCards, packs, limit,
    remaining: limit === null ? null : Math.max(0, limit - usage!.used),
  };
}

/** L'offre a-t-elle déjà été comptée sur ce canal (une première publication, un jour) ? */
async function alreadyCounted(sql: Db, offerId: string, channel: string): Promise<boolean> {
  const [row] = await sql`select 1 from publication_usage where offer_id = ${offerId} and channel = ${channel}`;
  return !!row;
}

/**
 * Une publication en masse (la mise en ligne du jour, une sélection publiée d'un coup). Commencée sous le quota, elle
 * va au bout : on ne bloque jamais une publication en cours. Sur un forfait payant, ce qui dépasse est couvert par des
 * packs ajoutés automatiquement à la fin ; sur le forfait gratuit, ce qui dépasse attend le mois suivant.
 */
export interface PublicationBatch {
  /** Le quota restait ouvert quand la publication a commencé. */
  startedUnderQuota: boolean;
  /** Forfait payant : le dépassement est couvert par des packs ; sinon il est reporté. */
  coverOverage: boolean;
}

export async function startPublicationBatch(sql: Db): Promise<PublicationBatch> {
  const state = await quotaState(sql);
  return { startedUnderQuota: state.remaining === null || state.remaining > 0, coverOverage: state.limits.coverOverage && state.limits.pack !== null };
}

export type QuotaDecision = { count: boolean; overQuota: boolean };

/**
 * Avant de publier : la publication compte-t-elle, et le quota la permet-il ? Une révision, une remise en ligne ou une
 * annonce simulée ne compte pas. Hors quota, une publication isolée est refusée ; dans une publication en masse commencée
 * sous le quota, elle passe (forfait payant) ou attend le mois suivant (`QUOTA_POSTPONED`).
 */
export async function checkQuota(
  sql: Db,
  input: { offerId: string; channel: string; simulated: boolean; revision: boolean; batch?: PublicationBatch },
): Promise<QuotaDecision> {
  if (input.simulated || input.revision || (await alreadyCounted(sql, input.offerId, input.channel))) return { count: false, overQuota: false };
  const state = await quotaState(sql);
  if (state.remaining === null || state.remaining > 0) return { count: true, overQuota: false };
  if (input.batch?.startedUnderQuota && input.batch.coverOverage) return { count: true, overQuota: true };
  const pack = state.limits.pack;
  const details = { used: state.used, limit: state.limit, plan: state.limits.plan?.id ?? null, pack };
  if (input.batch?.startedUnderQuota) throw new DomainError("QUOTA_POSTPONED", "quota du mois atteint : la carte sera publiée le mois prochain", details);
  throw new DomainError(
    "QUOTA_EXCEEDED",
    pack
      ? `tu as publié tes ${state.limit} cartes du mois : ajoute un pack de ${pack.cards} cartes ou passe au forfait supérieur`
      : `tu as publié tes ${state.limit} cartes du mois`,
    details,
  );
}

/** Après une publication réussie qui compte. */
export async function recordPublication(sql: Db, input: { offerId: string; channel: string; overQuota: boolean }): Promise<void> {
  await sql`
    insert into publication_usage (offer_id, channel, month, over_quota) values (${input.offerId}, ${input.channel}, ${quotaMonth()}, ${input.overQuota})
    on conflict (account_id, offer_id, channel) do nothing`;
}

/**
 * Ajoute des packs pour le mois en cours : des cartes et des scans en plus, aux conditions du pack des limites du compte
 * (sans pack, rien n'est ajouté). Chaque pack garde ses conditions du moment.
 */
export async function addQuotaPack(sql: Db, input: { actor: string; automatic?: boolean; packs?: number }): Promise<QuotaState> {
  const pack = (await entitlements(sql)).pack;
  if (!pack) throw new DomainError("NO_PACK", "aucun pack n'est proposé pour ce compte");
  const n = Math.max(1, Math.min(input.packs ?? 1, 20));
  const month = quotaMonth();
  for (let i = 0; i < n; i++) {
    await sql`
      insert into quota_packs (month, cards, scans, price_cents, automatic, actor)
      values (${month}, ${pack.cards}, ${pack.scans}, ${pack.priceCents}, ${input.automatic ?? false}, ${input.actor})`;
  }
  await sql`
    insert into audit_events (actor, action, entity, entity_id, after)
    values (${input.actor}, 'quota_pack_added', 'account', current_account_id()::text,
            ${sql.json({ month, packs: n, cards: n * pack.cards, priceEur: (n * pack.priceCents) / 100, automatic: input.automatic ?? false })})`;
  return quotaState(sql);
}

/** Fin d'une publication en masse sur un forfait payant : les packs nécessaires couvrent ce qui a dépassé. */
export async function coverOverage(sql: Db, actor: string): Promise<number> {
  const state = await quotaState(sql);
  if (state.limit === null || state.used <= state.limit) return 0;
  if (!state.limits.pack) return 0;
  const packs = Math.ceil((state.used - state.limit) / state.limits.pack.cards);
  await addQuotaPack(sql, { actor, automatic: true, packs });
  return packs;
}

/** Seuil d'alerte franchi pour la première fois ce mois-ci (80 puis 100 %) ; null sinon. */
export async function takeQuotaAlert(sql: Db): Promise<{ level: 80 | 100; state: QuotaState } | null> {
  const state = await quotaState(sql);
  if (state.limit === null || state.limit === 0) return null;
  const ratio = (state.used / state.limit) * 100;
  const level = ratio >= 100 ? 100 : ratio >= 80 ? 80 : null;
  if (!level) return null;
  const [inserted] = await sql`
    insert into quota_alerts (month, level) values (${state.month}, ${level}) on conflict do nothing returning level`;
  return inserted ? { level, state } : null;
}

// ───────────────────────── Scans ─────────────────────────

export interface ScanQuotaState {
  month: string;
  /** Photos lues ce mois-ci. */
  used: number;
  /** Forfait + scans des packs du mois ; null : sans limite. */
  limit: number | null;
  remaining: number | null;
}

export async function scanQuotaState(sql: Db, now = new Date()): Promise<ScanQuotaState> {
  const limits = await entitlements(sql);
  const month = quotaMonth(now);
  const [[usage], [packs]] = await Promise.all([
    sql<{ used: number }[]>`select count(*)::int as used from scan_usage where month = ${month}`,
    sql<{ n: number }[]>`select coalesce(sum(scans), 0)::int as n from quota_packs where month = ${month}`,
  ]);
  const limit = limits.scansPerMonth === null ? null : limits.scansPerMonth + packs!.n;
  return { month, used: usage!.used, limit, remaining: limit === null ? null : Math.max(0, limit - usage!.used) };
}

/**
 * Avant d'envoyer une photo à Claude : réserve un scan, ou refuse. Le plafond du mois vient des limites du compte ; la limite par minute vaut pour tous, contre une boucle ou un script qui s'emballe.
 * Renvoie l'identifiant du scan, pour y noter le coût une fois la lecture faite.
 */
export async function reserveScan(sql: Db, source: "single" | "batch", now = new Date()): Promise<string> {
  // Une réservation à la fois par compte : des scans simultanés ne passent pas tous sur le même décompte. À appeler
  // dans une transaction courte, que le verrou ne retienne pas pendant la lecture.
  await sql`select pg_advisory_xact_lock(hashtextextended('scan_usage:' || current_account_id()::text, 0))`;
  const [recent] = await sql<{ n: number }[]>`
    select count(*)::int as n from scan_usage where created_at > ${new Date(now.getTime() - 60_000)}`;
  if (recent!.n >= SCANS_PER_MINUTE) {
    throw new DomainError("SCAN_RATE_LIMITED", `plus de ${SCANS_PER_MINUTE} scans en une minute : réessaie dans un instant`, { perMinute: SCANS_PER_MINUTE });
  }
  const state = await scanQuotaState(sql, now);
  if (state.remaining !== null && state.remaining <= 0) {
    const limits = await entitlements(sql);
    throw new DomainError(
      "SCAN_QUOTA_EXCEEDED",
      limits.pack ? `tu as utilisé tes ${state.limit} scans du mois : ajoute un pack ou passe au forfait supérieur` : `tu as utilisé tes ${state.limit} scans du mois`,
      { used: state.used, limit: state.limit, plan: limits.plan?.id ?? null, pack: limits.pack },
    );
  }
  const [row] = await sql<{ id: string }[]>`
    insert into scan_usage (month, source, created_at) values (${state.month}, ${source}, ${now}) returning id`;
  return row!.id;
}

/** Coût estimé d'une lecture terminée (null : inconnu). */
export async function recordScanCost(sql: Db, scanId: string, costUsd: number | null): Promise<void> {
  if (costUsd === null) return;
  await sql`update scan_usage set cost_usd = ${costUsd} where id = ${scanId}`;
}

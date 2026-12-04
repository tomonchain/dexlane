import type { Db } from "@dexlane/db";
import { hasBetaAccess } from "@dexlane/insights";
import { listWatched } from "@dexlane/pricing";
import { formatAmount, type InterfaceLocale } from "@dexlane/shared";
import { pushTexts } from "./notification-texts";
import * as webpush from "web-push";

/**
 * Notifications sur le téléphone (Web Push). Chaque appareil s'abonne depuis Réglages › Notifications ; les clés qui
 * signent les envois sont créées au premier besoin et gardées en base. Chaque matin, après la tâche quotidienne, un
 * résumé part s'il y a du nouveau : ventes arrivées des marketplaces, cartes suivies passées sous leur prix cible,
 * mises en ligne publiées ou en échec.
 */

/** Langue d'une notification : celle de l'appareil abonné, une langue de l'interface (#225). */
export type PushLocale = InterfaceLocale;
export interface PushSubscriptionInput {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  locale: InterfaceLocale;
  userAgent?: string;
}
export interface PushMessage {
  title: string;
  body: string;
  /** Écran ouvert quand on touche la notification. */
  url: string;
  tag: string;
}
interface StoredSubscription {
  endpoint: string;
  p256dh: string;
  auth: string;
  locale: InterfaceLocale;
}
export interface VapidKeys {
  publicKey: string;
  privateKey: string;
}
/** Envoi d'un message à un appareil ; « gone » : l'abonnement n'existe plus (appli désinstallée, permission retirée). */
export type PushSender = (subscription: StoredSubscription, message: PushMessage, keys: VapidKeys) => Promise<"sent" | "gone">;

export interface NotificationPreferences {
  sales: boolean;
  watched: boolean;
  publications: boolean;
  /** Fournitures passées sous leur seuil de commande. */
  supplies: boolean;
  /** Avis à demander, 24 h après la livraison d'une vente. */
  reviews: boolean;
}
export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = { sales: true, watched: true, publications: true, supplies: true, reviews: true };

/** Envoi réel par les services de notification des navigateurs (Apple, Google, Mozilla). */
export const webPushSender: PushSender = async (subscription, message, keys) => {
  const site = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  try {
    await webpush.sendNotification(
      { endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } },
      JSON.stringify(message),
      { vapidDetails: { subject: site ? `https://${site}` : "https://localhost", publicKey: keys.publicKey, privateKey: keys.privateKey }, TTL: 12 * 3600 },
    );
    return "sent";
  } catch (e) {
    const status = (e as { statusCode?: number }).statusCode;
    if (status === 404 || status === 410) return "gone";
    throw e;
  }
};

/** Clés de signature des envois, créées une fois pour toutes au premier besoin. */
export async function vapidKeys(sql: Db): Promise<VapidKeys> {
  const [existing] = await sql<VapidKeys[]>`select public_key, private_key from push_keys`;
  if (existing) return existing;
  const fresh = webpush.generateVAPIDKeys();
  await sql`insert into push_keys (public_key, private_key) values (${fresh.publicKey}, ${fresh.privateKey}) on conflict (id) do nothing`;
  const [kept] = await sql<VapidKeys[]>`select public_key, private_key from push_keys`;
  return kept!;
}

export async function saveSubscription(sql: Db, input: PushSubscriptionInput): Promise<void> {
  await sql`
    insert into push_subscriptions (endpoint, p256dh, auth, locale, user_agent)
    values (${input.endpoint}, ${input.keys.p256dh}, ${input.keys.auth}, ${input.locale}, ${input.userAgent ?? null})
    on conflict (account_id, endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth, locale = excluded.locale, user_agent = excluded.user_agent`;
}

export async function removeSubscription(sql: Db, endpoint: string): Promise<void> {
  await sql`delete from push_subscriptions where endpoint = ${endpoint}`;
}

export async function countSubscriptions(sql: Db): Promise<number> {
  const [row] = await sql<{ n: number }[]>`select count(*)::int as n from push_subscriptions`;
  return row!.n;
}

/** Envoie un message à chaque appareil abonné, dans sa langue ; les abonnements disparus sont retirés. */
export async function broadcast(sql: Db, send: PushSender, build: (locale: PushLocale) => PushMessage): Promise<{ sent: number; removed: number; failed: number }> {
  const subscriptions = await sql<StoredSubscription[]>`select endpoint, p256dh, auth, locale from push_subscriptions order by created_at`;
  if (subscriptions.length === 0) return { sent: 0, removed: 0, failed: 0 };
  const keys = await vapidKeys(sql);
  let sent = 0, removed = 0, failed = 0;
  for (const subscription of subscriptions) {
    try {
      if ((await send(subscription, build(subscription.locale), keys)) === "gone") {
        await removeSubscription(sql, subscription.endpoint);
        removed++;
      } else sent++;
    } catch {
      failed++; // un appareil injoignable n'empêche pas les autres
    }
  }
  return { sent, removed, failed };
}

const euros = (cents: number, intl: string) => new Intl.NumberFormat(intl, { style: "currency", currency: "EUR" }).format(cents / 100);

export interface Digest {
  /** Ventes arrivées des marketplaces depuis le dernier résumé. */
  newOrders: number;
  /** Ventes encore à préparer (toutes origines). */
  toPrepare: number;
  /** Cartes suivies passées sous leur prix cible depuis le dernier résumé. */
  targets: { name: string; cents: number }[];
  published: number;
  failed: number;
  /** Fournitures à commander (sous le seuil, pas encore commandées). */
  suppliesToReorder: number;
}

/** Ce qui s'est passé depuis le dernier résumé, selon les préférences. */
export async function collectDigest(sql: Db, preferences: NotificationPreferences): Promise<{ digest: Digest; since: Date; notified: string[] }> {
  const [state] = await sql<{ lastDigestAt: Date; notified: { targets?: string[] } }[]>`select last_digest_at, notified from notification_state`;
  const since = state?.lastDigestAt ?? new Date(Date.now() - 24 * 3600 * 1000);
  const alreadyNotified = new Set(state?.notified.targets ?? []);
  const [orders] = await sql<{ fresh: number; toPrepare: number }[]>`
    select count(*) filter (where channel <> 'direct' and created_at > ${since})::int as fresh,
           count(*) filter (where fulfillment_status = 'PENDING')::int as to_prepare
      from orders where fulfillment_status <> 'CANCELLED'`;
  const [publications] = await sql<{ published: number; failed: number }[]>`
    select count(*) filter (where status = 'DONE')::int as published, count(*) filter (where status = 'FAILED')::int as failed
      from scheduled_publications where done_at > ${since}`;
  const [supplies] = await sql<{ n: number }[]>`
    select count(*)::int as n from supplies where archived_at is null and ordered_at is null and on_hand <= reorder_point`;
  // Les cartes suivies sont dans Achats, en test (#185) : pas d'alerte pour un compte sans accès anticipé.
  const watched = preferences.watched && (await hasBetaAccess(sql)) ? (await listWatched(sql)).items.filter((w) => w.alerts.includes("TARGET_REACHED")) : [];
  const reached = watched.map((w) => ({ id: w.id, name: w.card.name, cents: w.cardmarket.lowCents ?? 0 }));
  return {
    since,
    notified: reached.map((r) => r.id),
    digest: {
      newOrders: preferences.sales ? orders!.fresh : 0,
      toPrepare: preferences.sales ? orders!.toPrepare : 0,
      targets: reached.filter((r) => !alreadyNotified.has(r.id)).map(({ name, cents }) => ({ name, cents })),
      published: preferences.publications ? publications!.published : 0,
      failed: preferences.publications ? publications!.failed : 0,
      suppliesToReorder: preferences.supplies ? supplies!.n : 0,
    },
  };
}

/** Le résumé en une notification ; null s'il n'y a rien de nouveau qui mérite de déranger. */
export function digestMessage(d: Digest, locale: PushLocale): PushMessage | null {
  const m = pushTexts(locale);
  const lines: string[] = [];
  if (d.newOrders > 0) lines.push(m.newOrders(d.newOrders));
  if (d.targets.length === 1) {
    const [t] = d.targets;
    lines.push(m.targetOne(t!.name, euros(t!.cents, m.intl)));
  } else if (d.targets.length > 1) {
    lines.push(m.targetsMany(d.targets.length));
  }
  if (d.failed > 0) lines.push(m.failed(d.failed));
  // Les publications réussies et les ventes en attente complètent un résumé, sans le déclencher à elles seules.
  if (lines.length === 0) return null;
  if (d.published > 0) lines.push(m.published(d.published));
  if (d.suppliesToReorder > 0) lines.push(m.suppliesToReorder(d.suppliesToReorder));
  if (d.newOrders === 0 && d.toPrepare > 0) lines.push(m.toPrepare(d.toPrepare));
  const url = d.newOrders > 0 ? "/sales" : d.targets.length > 0 ? "/buying" : "/listings";
  return { title: "Dexlane", body: lines.join(" · "), url, tag: "digest" };
}

/** Résumé du matin : envoyé s'il y a du nouveau, puis la date et les alertes signalées sont retenues. */
export async function sendDigest(sql: Db, send: PushSender, preferences: NotificationPreferences) {
  const { digest, notified } = await collectDigest(sql, preferences);
  const anything = digestMessage(digest, "fr") !== null;
  const result = anything ? await broadcast(sql, send, (locale) => digestMessage(digest, locale)!) : { sent: 0, removed: 0, failed: 0 };
  await sql`
    insert into notification_state (last_digest_at, notified) values (now(), ${sql.json({ targets: notified })})
    on conflict (account_id) do update set last_digest_at = excluded.last_digest_at, notified = excluded.notified`;
  return { ...result, digest };
}

/** Fournitures passées sous leur seuil de commande : une notification par passage sous le seuil. */
export function suppliesMessage(items: { name: string; onHand: number }[], locale: PushLocale): PushMessage {
  const m = pushTexts(locale);
  const url = "/stock?section=supplies";
  if (items.length === 1) {
    const [x] = items;
    return { title: m.suppliesTitle, body: x!.onHand === 0 ? m.supplyOut(x!.name) : m.supplyLow(x!.name, x!.onHand), url, tag: "supplies" };
  }
  return { title: m.suppliesTitle, body: m.suppliesMany(items.length, items.map((x) => x.name).join(", ")), url, tag: "supplies" };
}

/** Avis à demander : les ventes livrées depuis 24 h, une notification pour toutes. */
export function reviewsMessage(items: { orderId: string; externalId: string; buyerName: string | null }[], locale: PushLocale): PushMessage {
  const m = pushTexts(locale);
  if (items.length === 1) {
    const [x] = items;
    return { title: m.reviewTitle, body: m.review(x!.buyerName ?? x!.externalId), url: `/sales/${x!.orderId}`, tag: "reviews" };
  }
  return { title: m.reviewsTitle, body: m.reviews(items.length), url: "/sales?review=due", tag: "reviews" };
}

export const testMessage = (locale: PushLocale): PushMessage =>
  ({ title: "Dexlane", body: pushTexts(locale).test, url: "/settings/notifications", tag: "test" });

/** Quota du mois : 80 % atteints, ou tout consommé. */
export function quotaMessage(level: 80 | 100, used: number, limit: number, locale: PushLocale): PushMessage {
  const m = pushTexts(locale);
  const url = "/settings/plan";
  if (level === 100) return { title: m.quotaReachedTitle, body: m.quotaReached(limit), url, tag: "quota" };
  return { title: m.quotaNearTitle, body: m.quotaNear(used, limit), url, tag: "quota" };
}

/** Bonnes affaires eBay sur les cartes suivies (#128) : une notification par passage, chaque annonce une seule fois. */
export function ebayDealsMessage(deals: { cardName: string; totalCents: number; currency: string; discountPercent: number; url: string }[], locale: PushLocale): PushMessage {
  const m = pushTexts(locale);
  if (deals.length === 1) {
    const [d] = deals;
    // Le prix d'une annonce se lit dans sa devise, celle du site eBay relevé (#220).
    return { title: m.dealTitle, body: m.deal(d!.cardName, formatAmount(d!.totalCents, d!.currency, m.intl), d!.discountPercent), url: "/buying", tag: "ebay-deals" };
  }
  return { title: m.dealsTitle, body: m.deals(deals.length, [...new Set(deals.map((d) => d.cardName))].join(", ")), url: "/buying", tag: "ebay-deals" };
}

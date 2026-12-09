import { accountMarket, recordEvent, withTx, type Db } from "@dexlane/db";
import { DomainError, normalizeTracking } from "@dexlane/shared";
import type { AllocationStatus, CardCondition } from "./internal";
import { likePrefix } from "./locations";
import { allocateOrder, importOrder, releaseAllocation } from "./orders";
import { getShippingCosts, postageFor, suppliesCostFor } from "./costs";
import { REVIEW_DUE, detectCarrier, type Carrier } from "./delivery";
import { confirmHandover, createShipment, needsTracking, type ShippingMode } from "./shipping";

/** Canal des ventes saisies à la main (salon, particulier, groupe) : même cycle qu'une commande de marketplace. */
export const DIRECT_CHANNEL = "direct";

// ───────────────────────── Offres vendables ─────────────────────────

export interface SellableOffer {
  offerId: string;
  offerSku: string;
  condition: CardCondition;
  isUnique: boolean;
  category: string;
  targetPriceCents: number | null;
  floorPriceCents: number | null;
  availableToSell: number;
  card: { name: string; setId: string; localNumber: string; language: string; imageUrl: string | null; finish: string; edition: string };
}

/** Offres ayant du stock disponible, pour composer une vente. */
export function searchSellableOffers(sql: Db, opts: { q?: string; limit?: number } = {}): Promise<SellableOffer[]> {
  const q = opts.q?.trim();
  return sql<SellableOffer[]>`
    select o.id as offer_id, o.offer_sku, o.condition, o.is_unique, o.category, o.target_price_cents, o.floor_price_cents,
           a.available_to_sell,
           jsonb_build_object('name', coalesce(o.lot_title, c.name), 'setId', c.set_id, 'localNumber', c.local_number, 'language', c.language,
                              'imageUrl', c.image_url, 'finish', v.finish, 'edition', v.edition, 'lot', o.kind = 'LOT') as card
      from offers o
      join offer_availability a on a.offer_id = o.id
      join card_variants v on v.id = o.variant_id
      join catalog_cards c on c.id = v.catalog_card_id
     where a.available_to_sell > 0
       ${q ? sql`and (upper(o.offer_sku) like upper(${likePrefix(q)}) || '%'
                   or f_unaccent(lower(coalesce(o.lot_title, c.name))) like '%' || f_unaccent(lower(${likePrefix(q)})) || '%')` : sql``}
     order by f_unaccent(lower(coalesce(o.lot_title, c.name))), o.offer_sku
     limit ${Math.min(Math.max(opts.limit ?? 20, 1), 50)}`;
}

// ───────────────────────── Création ─────────────────────────

/** Adresse telle qu'elle est conservée sur la commande : le nom, puis les lignes de l'adresse postale. */
function shippingAddressOf(name: string | undefined, lines: string[] | undefined): Record<string, unknown> | undefined {
  const cleanName = name?.trim();
  const cleanLines = (lines ?? []).map((l) => l.trim()).filter(Boolean);
  if (!cleanName && cleanLines.length === 0) return undefined;
  return { ...(cleanName ? { name: cleanName } : {}), ...(cleanLines.length ? { lines: cleanLines } : {}) };
}

export interface DirectSaleInput {
  lines: { offerId: string; qty: number; unitPriceCents: number }[];
  shippingMode: ShippingMode;
  /** Frais de port facturés à l'acheteur, inclus dans le total encaissé. */
  shippingChargedCents?: number;
  buyerName?: string;
  /** Adresse de livraison, une ligne par élément (rue, code postal et ville, pays). */
  addressLines?: string[];
  note?: string;
  actor: string;
}

/**
 * Enregistre une vente directe et réserve aussitôt les cartes, dans une seule transaction.
 * Contrairement à une commande de marketplace (déjà conclue ailleurs), une vente saisie ici est refusée
 * si le stock ne suffit pas : rien n'est créé, pas de survente à résoudre après coup.
 */
export async function createDirectSale(sql: Db, input: DirectSaleInput): Promise<{ orderId: string; externalId: string }> {
  if (input.lines.length === 0) throw new DomainError("EMPTY_ORDER", "a sale needs at least one line");
  if (new Set(input.lines.map((l) => l.offerId)).size !== input.lines.length) {
    throw new DomainError("DUPLICATE_LINE", "each offer may appear only once in a sale");
  }
  for (const l of input.lines) {
    if (!Number.isInteger(l.qty) || l.qty <= 0) throw new DomainError("INVALID_QUANTITY", "quantity must be a positive integer");
    if (!Number.isInteger(l.unitPriceCents) || l.unitPriceCents < 0) throw new DomainError("INVALID_PRICE", "prices must be non-negative integer cents");
  }
  const shippingChargedCents = input.shippingChargedCents ?? 0;
  if (!Number.isInteger(shippingChargedCents) || shippingChargedCents < 0) throw new DomainError("INVALID_PRICE", "shipping charge must be non-negative integer cents");

  return withTx(sql, async (tx) => {
    const offers = await tx<{ id: string; offerSku: string }[]>`
      select id, offer_sku from offers where id in ${tx(input.lines.map((l) => l.offerId))}`;
    const skuById = new Map(offers.map((o) => [o.id, o.offerSku]));
    const missing = input.lines.find((l) => !skuById.has(l.offerId));
    if (missing) throw new DomainError("OFFER_NOT_FOUND", `offer ${missing.offerId} does not exist`);

    const [seq] = await tx<{ n: string }[]>`select nextval('direct_order_seq') as n`;
    const externalId = `V-${seq!.n.padStart(6, "0")}`;
    const { orderId } = await importOrder(tx, {
      channel: DIRECT_CHANNEL,
      externalId,
      paymentStatus: "PAID",
      grossCents: input.lines.reduce((sum, l) => sum + l.qty * l.unitPriceCents, 0) + shippingChargedCents,
      // Une vente directe se fait dans la devise du compte (#219).
      currency: (await accountMarket(tx)).currency,
      orderedAt: new Date(),
      shippingAddress: shippingAddressOf(input.buyerName, input.addressLines),
      lines: input.lines.map((l, i) => ({ externalLineId: String(i + 1), offerSku: skuById.get(l.offerId)!, qty: l.qty, unitPriceCents: l.unitPriceCents })),
    });
    if (input.note?.trim()) await tx`update orders set note = ${input.note.trim()} where id = ${orderId}`;

    for (const result of await allocateOrder(tx, orderId, input.actor)) {
      if (result.status === "OVERSOLD") {
        throw new DomainError("INSUFFICIENT_STOCK", "not enough available stock for this sale", {
          requested: result.requested,
          available: result.available,
        });
      }
    }
    await createShipment(tx, { orderId, mode: input.shippingMode });
    return { orderId, externalId };
  });
}

// ───────────────────────── Lecture ─────────────────────────

export type OrderStage = "TO_PREPARE" | "PACKED" | "SHIPPED" | "CANCELLED";
const STAGE_STATUS: Record<OrderStage, string> = { TO_PREPARE: "PENDING", PACKED: "PACKED", SHIPPED: "SHIPPED", CANCELLED: "CANCELLED" };
const stageOf = (status: string): OrderStage =>
  (Object.entries(STAGE_STATUS).find(([, s]) => s === status)?.[0] as OrderStage | undefined) ?? "TO_PREPARE";

export interface OrderSummary {
  id: string;
  channel: string;
  externalId: string;
  stage: OrderStage;
  oversold: boolean;
  grossCents: number;
  orderedAt: Date;
  buyerName: string | null;
  cards: number;
  /** Noms des premières cartes, pour reconnaître la vente dans une liste. */
  cardNames: string[];
  shippingMode: ShippingMode | null;
  /** Suivi de l'envoi une fois remis : transporteur, numéro, état, livraison et demande d'avis. */
  delivery: OrderDelivery | null;
}

export interface OrderDelivery {
  carrier: Carrier | null;
  tracking: string | null;
  /** État de l'envoi : HANDED_OVER (déposé), IN_TRANSIT, DELIVERED, RETURNED, LOST. */
  status: string;
  deliveredAt: Date | null;
  /** Livrée depuis 24 h et avis pas encore demandé. */
  reviewDue: boolean;
  reviewRequestedAt: Date | null;
}

export interface SalesTotals {
  orders: number;
  grossCents: number;
  /** Coût d'acquisition des cartes vendues. */
  costCents: number;
  postageCents: number;
  /** Sleeves, top-loaders et enveloppes, au tarif du jour de la remise. */
  suppliesCents: number;
  /** Frais des marketplaces connus (synchronisés) sur ces ventes. */
  feesCents: number;
  /** Encaissé − coût des cartes − affranchissement − fournitures − frais connus des marketplaces. Ventes remboursées exclues. */
  marginCents: number;
}

/** Colonnes de suivi d'un envoi (alias `sh`), en un objet `delivery` une fois la vente remise. */
const DELIVERY = (sql: Db) => sql`
  case when sh.handover_confirmed_at is null then null else jsonb_build_object(
    'carrier', sh.carrier, 'tracking', sh.tracking, 'status', sh.status, 'deliveredAt', sh.delivered_at,
    'reviewDue', ${REVIEW_DUE(sql)}, 'reviewRequestedAt', sh.review_requested_at) end`;

export async function listOrders(
  sql: Db,
  opts: { stage?: OrderStage; review?: "DUE"; limit?: number; offset?: number } = {},
): Promise<{ items: OrderSummary[]; counts: Record<OrderStage, number> & { REVIEW_DUE: number }; last30Days: SalesTotals }> {
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  const rows = await sql<(Omit<OrderSummary, "stage"> & { fulfillmentStatus: string })[]>`
    select o.id, o.channel, o.external_id, o.fulfillment_status, o.oversold, o.gross_cents, o.ordered_at,
           o.shipping_address->>'name' as buyer_name,
           coalesce(l.cards, 0)::int as cards, coalesce(l.card_names, '{}') as card_names, sh.mode as shipping_mode,
           ${DELIVERY(sql)} as delivery
      from orders o
      left join lateral (
        select sum(ol.qty) as cards, (array_agg(coalesce(f.lot_title, c.name) order by ol.external_line_id))[1:3] as card_names
          from order_lines ol
          join offers f on f.id = ol.offer_id
          join card_variants v on v.id = f.variant_id
          join catalog_cards c on c.id = v.catalog_card_id
         where ol.order_id = o.id) l on true
      left join lateral (select * from shipments where order_id = o.id order by created_at desc limit 1) sh on true
     where ${opts.stage ? sql`o.fulfillment_status = ${STAGE_STATUS[opts.stage]}` : sql`true`}
       ${opts.review === "DUE" ? sql`and coalesce(${REVIEW_DUE(sql)}, false)` : sql``}
     order by o.ordered_at desc, o.id
     limit ${limit} offset ${Math.max(opts.offset ?? 0, 0)}`;

  const statusCounts = await sql<{ fulfillmentStatus: string; n: number }[]>`
    select fulfillment_status, count(*)::int as n from orders group by fulfillment_status`;
  const counts: Record<OrderStage, number> & { REVIEW_DUE: number } = { TO_PREPARE: 0, PACKED: 0, SHIPPED: 0, CANCELLED: 0, REVIEW_DUE: 0 };
  for (const c of statusCounts) counts[stageOf(c.fulfillmentStatus)] += c.n;
  const [due] = await sql<{ n: number }[]>`select count(*)::int as n from shipments sh where ${REVIEW_DUE(sql)}`;
  counts.REVIEW_DUE = due!.n;

  const [totals] = await sql<{ orders: number; grossCents: string; costCents: string; postageCents: string; suppliesCents: string; feesCents: string }[]>`
    select count(*)::int as orders, coalesce(sum(o.gross_cents), 0)::text as gross_cents,
           coalesce(sum(t.fees_cents), 0)::text as fees_cents,
           coalesce(sum(t.cost_cents), 0)::text as cost_cents, coalesce(sum(t.postage_cents), 0)::text as postage_cents,
           coalesce(sum(t.supplies_cents), 0)::text as supplies_cents
      from orders o
      join lateral (
        select (select coalesce(sum(a.qty::bigint * s.unit_cost_cents), 0)
                  from order_lines ol
                  join order_allocations a on a.order_line_id = ol.id and a.status = 'SHIPPED'
                  join stock_items s on s.id = a.stock_item_id
                 where ol.order_id = o.id) as cost_cents,
               (select coalesce(sum(sh.postage_cost_cents), 0) from shipments sh where sh.order_id = o.id) as postage_cents,
               (select coalesce(sum(sh.supplies_cost_cents), 0) from shipments sh where sh.order_id = o.id) as supplies_cents,
               (select coalesce(sum(ol.fee_allocated_cents), 0) from order_lines ol where ol.order_id = o.id) as fees_cents,
               (select max(sh.handover_confirmed_at) from shipments sh where sh.order_id = o.id) as shipped_at) t on true
     where o.fulfillment_status = 'SHIPPED' and o.refunded_at is null and t.shipped_at >= now() - interval '30 days'`;
  const gross = Number(totals!.grossCents), cost = Number(totals!.costCents), postage = Number(totals!.postageCents), supplies = Number(totals!.suppliesCents);
  const fees = Number(totals!.feesCents);

  return {
    items: rows.map(({ fulfillmentStatus, ...o }) => ({ ...o, stage: stageOf(fulfillmentStatus) })),
    counts,
    last30Days: { orders: totals!.orders, grossCents: gross, costCents: cost, postageCents: postage, suppliesCents: supplies, feesCents: fees, marginCents: gross - cost - postage - supplies - fees },
  };
}

export interface OrderDetail extends OrderSummary {
  note: string | null;
  /** Lignes de l'adresse de livraison, si la commande en porte une. */
  addressLines: string[];
  /** Pays de livraison (code ISO à deux lettres), quand le canal le donne : la langue du bon de livraison et du reçu (#227). */
  country: string | null;
  /** Dernière impression du bon de livraison et du reçu. */
  slipPrintedAt: Date | null;
  /** Remboursement complet de la vente (elle ne compte plus). */
  refundedAt: Date | null;
  /** Jeton aléatoire du colis (#321) : l'encart de l'édition le met dans le QR du bon, qui mène à `getParcel`. */
  parcelToken: string;
  lines: {
    id: string;
    offerId: string;
    offerSku: string;
    condition: CardCondition;
    qty: number;
    unitPriceCents: number;
    /** Part des frais de la marketplace. */
    feeCents: number;
    card: SellableOffer["card"];
    /** Ce qu'il faut aller chercher, et où. */
    allocations: {
      id: string;
      status: AllocationStatus;
      qty: number;
      unitSku: string;
      locationCode: string;
      unitCostCents: number;
      /** Rang de la carte dans la pile scannée : dans la boîte, c'est là qu'elle se trouve. */
      scan: { batchName: string; position: number } | null;
    }[];
  }[];
  shipment: {
    id: string;
    mode: ShippingMode;
    status: string;
    tracking: string | null;
    carrier: Carrier | null;
    postageCostCents: number | null;
    suppliesCostCents: number | null;
    handoverConfirmedAt: Date | null;
    deliveredAt: Date | null;
    trackingEvent: string | null;
    trackingEventAt: Date | null;
    trackingCheckedAt: Date | null;
    reviewRequestedAt: Date | null;
    /** Commande marquée expédiée sur son canal (#311) ; sinon le dernier refus du canal, retenté chaque heure. */
    channelNotifiedAt: Date | null;
    channelNotifyError: string | null;
  } | null;
  totals: {
    grossCents: number; itemsCents: number; shippingChargedCents: number; costCents: number; postageCents: number; suppliesCents: number; marginCents: number;
    /** Frais de la marketplace (eBay), répartis sur les lignes ; `feesKnown` : ils sont synchronisés (ou sans objet). */
    feesCents: number;
    feesKnown: boolean;
    /** Vente pas encore remise : affranchissement et fournitures sont ceux des réglages, pas encore ceux de l'envoi. */
    estimated: boolean;
  };
}

export async function getOrderDetail(sql: Db, orderId: string): Promise<OrderDetail> {
  const { items } = await listOrdersById(sql, orderId);
  const summary = items[0];
  if (!summary) throw new DomainError("ORDER_NOT_FOUND", "order not found");

  const [extra] = await sql<{ note: string | null; addressLines: string[]; country: string | null; slipPrintedAt: Date | null; feesSyncedAt: Date | null; refundedAt: Date | null; parcelToken: string }[]>`
    select note, slip_printed_at, parcel_token, fees_synced_at, refunded_at, upper(nullif(shipping_address->>'country', '')) as country,
           coalesce((select jsonb_agg(line) from jsonb_array_elements_text(
             case when jsonb_typeof(shipping_address->'lines') = 'array' then shipping_address->'lines' else '[]'::jsonb end) line), '[]'::jsonb) as address_lines
      from orders where id = ${orderId}`;
  const lines = await sql<OrderDetail["lines"]>`
    select ol.id, ol.offer_id, f.offer_sku, f.condition, ol.qty, ol.unit_price_cents, ol.fee_allocated_cents as fee_cents,
           jsonb_build_object('name', coalesce(f.lot_title, c.name), 'setId', c.set_id, 'localNumber', c.local_number, 'language', c.language,
                              'imageUrl', c.image_url, 'finish', v.finish, 'edition', v.edition, 'lot', f.kind = 'LOT') as card,
           coalesce((select jsonb_agg(jsonb_build_object(
                       'id', a.id, 'status', a.status, 'qty', a.qty, 'unitSku', s.unit_sku,
                       'locationCode', loc.code, 'unitCostCents', s.unit_cost_cents,
                       'scan', case when si.id is null then null else jsonb_build_object('batchName', sb.name, 'position', si.position) end)
                       order by loc.code, s.unit_sku)
                       from order_allocations a
                       join stock_items s on s.id = a.stock_item_id
                       join locations loc on loc.id = s.location_id
                       left join scan_items si on si.stock_item_id = s.id
                       left join scan_batches sb on sb.id = si.batch_id
                      where a.order_line_id = ol.id and a.status <> 'RELEASED'), '[]'::jsonb) as allocations
      from order_lines ol
      join offers f on f.id = ol.offer_id
      join card_variants v on v.id = f.variant_id
      join catalog_cards c on c.id = v.catalog_card_id
     where ol.order_id = ${orderId}
     order by ol.external_line_id`;
  const [shipment] = await sql<NonNullable<OrderDetail["shipment"]>[]>`
    select id, mode, status, tracking, carrier, postage_cost_cents, supplies_cost_cents, handover_confirmed_at,
           delivered_at, tracking_event, tracking_event_at, tracking_checked_at, review_requested_at, channel_notified_at, channel_notify_error
      from shipments where order_id = ${orderId} order by created_at desc limit 1`;

  const itemsCents = lines.reduce((sum, l) => sum + l.qty * l.unitPriceCents, 0);
  const feesCents = lines.reduce((sum, l) => sum + l.feeCents, 0);
  const costCents = lines.reduce((sum, l) => sum + l.allocations.reduce((n, a) => n + a.qty * a.unitCostCents, 0), 0);
  // Remise faite : les montants figés de l'envoi. Sinon, une estimation avec les frais d'envoi réglés.
  const shipped = summary.stage === "SHIPPED";
  const costs = shipped ? null : await getShippingCosts(sql);
  const cards = lines.reduce((sum, l) => sum + l.qty, 0);
  const postageCents = shipment?.postageCostCents ?? (costs && shipment ? postageFor(costs, shipment.mode) : 0);
  const suppliesCents = shipment?.suppliesCostCents ?? (costs && shipment ? await suppliesCostFor(sql, shipment.mode, cards) : 0);
  return {
    ...summary,
    note: extra?.note ?? null,
    addressLines: extra?.addressLines ?? [],
    country: extra?.country ?? null,
    slipPrintedAt: extra?.slipPrintedAt ?? null,
    refundedAt: extra?.refundedAt ?? null,
    parcelToken: extra?.parcelToken ?? "",
    lines,
    shipment: shipment ?? null,
    totals: {
      grossCents: summary.grossCents, itemsCents, shippingChargedCents: summary.grossCents - itemsCents,
      costCents, postageCents, suppliesCents, feesCents, feesKnown: extra?.feesSyncedAt != null || summary.channel === DIRECT_CHANNEL,
      marginCents: summary.grossCents - costCents - postageCents - suppliesCents - feesCents,
      estimated: !shipped && summary.stage !== "CANCELLED",
    },
  };
}

async function listOrdersById(sql: Db, orderId: string) {
  const all = await sql<(Omit<OrderSummary, "stage" | "cards" | "cardNames" | "shippingMode"> & { fulfillmentStatus: string })[]>`
    select o.id, o.channel, o.external_id, o.fulfillment_status, o.oversold, o.gross_cents, o.ordered_at, o.shipping_address->>'name' as buyer_name,
           ${DELIVERY(sql)} as delivery
      from orders o
      left join lateral (select * from shipments where order_id = o.id order by created_at desc limit 1) sh on true
     where o.id = ${orderId}`;
  const [agg] = await sql<{ cards: number; cardNames: string[]; shippingMode: ShippingMode | null }[]>`
    select coalesce(sum(ol.qty), 0)::int as cards,
           coalesce((array_agg(coalesce(f.lot_title, c.name) order by ol.external_line_id))[1:3], '{}') as card_names,
           (select mode from shipments where order_id = ${orderId} order by created_at desc limit 1) as shipping_mode
      from order_lines ol
      join offers f on f.id = ol.offer_id
      join card_variants v on v.id = f.variant_id
      join catalog_cards c on c.id = v.catalog_card_id
     where ol.order_id = ${orderId}`;
  return { items: all.map(({ fulfillmentStatus, ...o }) => ({ ...o, ...agg!, stage: stageOf(fulfillmentStatus) })) };
}

// ───────────────────────── Lien du colis ─────────────────────────

/** Une carte du colis, telle que la page publique du colis la montre : rien qui vienne de l'acheteur ni du vendeur. */
export interface ParcelCard {
  name: string;
  setId: string;
  setName: string | null;
  localNumber: string;
  language: string;
  /** Visuel du catalogue (base TCGdex, sans qualité ni format). */
  imageUrl: string | null;
}

/** Cartes montrées au plus par `getParcel` : la page en empile trois, le reste n'est qu'un nombre. */
export const PARCEL_CARDS = 3;

/**
 * Ce que contient un colis, pour son jeton (#321) : les premières cartes (celles d'un lot comprises) et leur nombre.
 * Lu hors de tout compte, par la route publique : le jeton seul désigne la commande. Ne renvoie que le catalogue : ni
 * acheteur, ni adresse, ni prix, ni vendeur, ni date. `null` pour un jeton inconnu.
 */
export async function getParcel(sql: Db, token: string): Promise<{ cards: ParcelCard[]; count: number } | null> {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return null;
  const [order] = await sql<{ id: string }[]>`select id from orders where parcel_token = ${token}`;
  if (!order) return null;
  // Une ligne par carte vendue : la carte de l'offre, ou chaque carte d'un lot.
  const units = sql`
    select v.catalog_card_id, ol.qty, ol.external_line_id as line, '' as unit
      from order_lines ol
      join offers f on f.id = ol.offer_id
      join card_variants v on v.id = f.variant_id
     where ol.order_id = ${order.id} and f.kind <> 'LOT'
    union all
    select v.catalog_card_id, ol.qty * li.qty, ol.external_line_id, s.unit_sku
      from order_lines ol
      join offers f on f.id = ol.offer_id and f.kind = 'LOT'
      join lot_items li on li.lot_offer_id = f.id
      join stock_items s on s.id = li.stock_item_id
      join offers so on so.id = s.offer_id
      join card_variants v on v.id = so.variant_id
     where ol.order_id = ${order.id}`;
  const [total] = await sql<{ count: number }[]>`select coalesce(sum(qty), 0)::int as count from (${units}) u`;
  const cards = await sql<ParcelCard[]>`
    select c.name, c.set_id, cs.name as set_name, c.local_number, c.language, c.image_url
      from (select catalog_card_id, min(line) as line, min(unit) as unit from (${units}) u group by catalog_card_id) u
      join catalog_cards c on c.id = u.catalog_card_id
      left join catalog_sets cs on cs.id = c.set_id and cs.language = c.language
     order by u.line, u.unit
     limit ${PARCEL_CARDS}`;
  return { cards, count: total?.count ?? 0 };
}

// ───────────────────────── Préparation des envois ─────────────────────────

/** Commandes à préparer, des plus anciennes aux plus récentes, avec tout ce qu'il faut pour les prélever et les imprimer. */
export async function listPreparation(sql: Db): Promise<OrderDetail[]> {
  const pending = await sql<{ id: string }[]>`
    select id from orders where fulfillment_status = ${STAGE_STATUS.TO_PREPARE} order by ordered_at, id limit 200`;
  const orders: OrderDetail[] = [];
  for (const { id } of pending) orders.push(await getOrderDetail(sql, id));
  return orders;
}

/** Note que les bons de ces commandes ont été imprimés : elles ne reviennent plus dans l'impression du jour. */
export async function markSlipsPrinted(sql: Db, orderIds: string[]): Promise<number> {
  if (orderIds.length === 0) return 0;
  const printed = await sql<{ id: string }[]>`update orders set slip_printed_at = now() where id in ${sql(orderIds)} returning id`;
  // Le premier bordereau de chaque commande ; une réimpression ne compte pas.
  for (const { id } of printed) await recordEvent(sql, { type: "slip_printed", key: `slip_printed:${id}`, payload: { orderId: id } });
  return printed.length;
}

// ───────────────────────── Dépôt et annulation ─────────────────────────

export interface ShipOrderInput {
  orderId: string;
  tracking?: string;
  /** Transporteur ; déduit du numéro de suivi s'il n'est pas donné. */
  carrier?: Carrier;
  /** Affranchissement réellement payé, pour la marge. */
  postageCostCents?: number;
  actor: string;
}

/** Confirme la remise (bureau de poste, point relais ou main propre) : les cartes sortent du stock physique. */
export function shipOrder(sql: Db, input: ShipOrderInput) {
  return withTx(sql, async (tx) => {
    const [shipment] = await tx<{ id: string; mode: ShippingMode }[]>`
      select id, mode from shipments where order_id = ${input.orderId} order by created_at desc limit 1 for update`;
    if (!shipment) throw new DomainError("SHIPMENT_NOT_FOUND", "this order has no shipment");
    const tracking = normalizeTracking(input.tracking) || null;
    const carrier = input.carrier ?? detectCarrier(tracking, (await accountMarket(tx)).country);
    if (needsTracking(shipment.mode) && !tracking) {
      throw new DomainError("TRACKING_REQUIRED", "a tracked shipment needs a tracking number before handover");
    }
    // Affranchissement saisi, sinon celui déjà noté, sinon l'habituel du mode ; fournitures au tarif du jour
    // (prix d'achat des fournitures du stock s'ils sont renseignés, sinon les frais d'envoi).
    const costs = await getShippingCosts(tx);
    const [count] = await tx<{ cards: number }[]>`select coalesce(sum(qty), 0)::int as cards from order_lines where order_id = ${input.orderId}`;
    const cards = count?.cards ?? 0;
    await tx`
      update shipments set tracking = coalesce(${tracking}, tracking), carrier = coalesce(${carrier}, carrier),
                           postage_cost_cents = coalesce(${input.postageCostCents ?? null}, postage_cost_cents, ${postageFor(costs, shipment.mode)}),
                           supplies_cost_cents = ${await suppliesCostFor(tx, shipment.mode, cards)},
                           updated_at = now()
       where id = ${shipment.id}`;
    return confirmHandover(tx, shipment.id, input.actor);
  });
}

/**
 * Rembourse une vente déjà remise (remboursement complet) : la vente ne compte plus dans les statistiques ni dans les
 * ventes confirmées du niveau. Les cartes ne reviennent pas en stock : si l'acheteur les renvoie, c'est un retour.
 * Avant la remise, on annule la vente (les cartes redeviennent disponibles).
 */
export function refundOrder(sql: Db, orderId: string, actor: string, reason: string): Promise<void> {
  return withTx(sql, async (tx) => {
    const [order] = await tx<{ fulfillmentStatus: string; refundedAt: Date | null }[]>`
      select fulfillment_status, refunded_at from orders where id = ${orderId} for update`;
    if (!order) throw new DomainError("ORDER_NOT_FOUND", "order not found");
    if (order.refundedAt) return;
    if (order.fulfillmentStatus !== "SHIPPED") throw new DomainError("NOT_SHIPPED", "an order not handed over yet is cancelled, not refunded");
    await tx`update orders set payment_status = 'REFUNDED', refunded_at = now(), updated_at = now() where id = ${orderId}`;
    await tx`
      insert into audit_events (actor, action, entity, entity_id, after)
      values (${actor}, 'order_refunded', 'order', ${orderId}, ${tx.json({ reason })})`;
    await recordEvent(tx, { type: "sale_refunded", key: `sale_refunded:${orderId}`, payload: { orderId, reason } });
  });
}

/**
 * Annule une vente avant le dépôt : les réservations sont libérées, les cartes redeviennent vendables.
 * Après le dépôt, ce n'est plus une annulation mais un retour (non géré ici).
 */
export function cancelOrder(sql: Db, orderId: string, actor: string, reason: string): Promise<void> {
  return withTx(sql, async (tx) => {
    const [order] = await tx<{ fulfillmentStatus: string }[]>`select fulfillment_status from orders where id = ${orderId} for update`;
    if (!order) throw new DomainError("ORDER_NOT_FOUND", "order not found");
    if (order.fulfillmentStatus === "CANCELLED") return;
    if (order.fulfillmentStatus === "SHIPPED") throw new DomainError("ALREADY_SHIPPED", "a shipped order cannot be cancelled; handle it as a return");

    const allocations = await tx<{ id: string }[]>`
      select a.id from order_allocations a join order_lines l on l.id = a.order_line_id
       where l.order_id = ${orderId} and a.status <> 'RELEASED'`;
    for (const a of allocations) await releaseAllocation(tx, a.id, actor, reason);
    await tx`delete from shipments where order_id = ${orderId} and status = 'PENDING'`;
    await tx`update orders set fulfillment_status = 'CANCELLED', updated_at = now() where id = ${orderId}`;
    await tx`
      insert into audit_events (actor, action, entity, entity_id, before, after)
      values (${actor}, 'order_cancelled', 'order', ${orderId}, ${tx.json({ fulfillmentStatus: order.fulfillmentStatus })}, ${tx.json({ reason })})`;
    await recordEvent(tx, { type: "sale_cancelled", key: `sale_cancelled:${orderId}`, payload: { orderId, reason } });
  });
}

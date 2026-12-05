import { accountMarket, type Db } from "@dexlane/db";
import type { CardCondition } from "@dexlane/inventory";
import { DomainError, amountString } from "@dexlane/shared";
import type { ChannelAdapter, ChannelOrder, ChannelOrderUpdate } from "../channels";
import type { CardTraderClient, CardTraderOrder, CardTraderProduct, CardTraderProductInput } from "./api";
import { cardTraderBlueprintOf, cardTraderLanguage, type CardTraderBlueprintRow } from "./catalog";
import { cardTraderAccount } from "./connection";

/*
 * Connecteur CardTrader (#258). Une annonce Dexlane y est un « produit » posé sur la fiche de la carte : un prix, une
 * quantité, et les propriétés que la fiche accepte (état, langue, reverse, première édition). La référence de l'offre
 * voyage dans `user_data_field`.
 *
 * Ce qui a été vérifié sur un compte réel : créer, modifier, retirer un produit. Ce qui ne l'a pas été, faute de
 * commande sur le compte d'essai : la forme d'une commande, écrite d'après la documentation. Le connecteur la lit donc
 * avec prudence : une commande dont les lignes ne se lisent pas fait échouer la synchronisation, visiblement, plutôt
 * que de passer sous silence.
 */

/**
 * L'échelle de CardTrader a six niveaux, la nôtre (celle de Cardmarket) sept : LP et PL se rejoignent sur « Played ».
 */
export const CARDTRADER_CONDITIONS: Record<CardCondition, string> = {
  MT: "Mint", NM: "Near Mint", EX: "Slightly Played", GD: "Moderately Played", LP: "Played", PL: "Played", PO: "Poor",
};

/** Page de la carte sur CardTrader, où l'annonce du vendeur figure parmi les autres. */
export const cardTraderUrl = (blueprintId: number): string => `https://www.cardtrader.com/cards/${blueprintId}`;

/** Fenêtres de lecture des commandes : première synchronisation, recouvrement des nouvelles commandes, suivi des anciennes. */
const DAY_MS = 86_400_000;
const FIRST_SYNC_DAYS = 60;
const ORDERS_OVERLAP_DAYS = 3;
const UPDATES_WINDOW_DAYS = 45;

interface OfferRow {
  kind: "CARD" | "LOT";
  condition: CardCondition;
  grader: string | null;
  language: string;
  finish: string;
  edition: string;
  setId: string;
  numberNormalized: string;
  cardmarketId: number | null;
  tcgplayerId: number | null;
}

/** Les propriétés du produit, d'après ce que la fiche accepte ; ce qu'elle n'accepte pas bloque la mise en ligne. */
export function cardTraderProperties(
  blueprint: CardTraderBlueprintRow, card: Pick<OfferRow, "condition" | "language" | "finish" | "edition">,
): Record<string, string | boolean> {
  const condition = CARDTRADER_CONDITIONS[card.condition];
  if (blueprint.conditions.length > 0 && !blueprint.conditions.includes(condition)) {
    throw new DomainError("CARDTRADER_NO_BLUEPRINT", "la fiche CardTrader de cette carte n'accepte pas cet état", { reason: "CONDITION" });
  }
  const wanted = cardTraderLanguage(card.language);
  const language = blueprint.languages.find((l) => l.toLowerCase() === wanted);
  if (!language) throw new DomainError("CARDTRADER_NO_BLUEPRINT", "la fiche CardTrader de cette carte ne propose pas sa langue", { reason: "LANGUAGE" });
  return {
    condition,
    pokemon_language: language,
    // Seulement quand la fiche a la propriété : une fiche sans « reverse » est déjà celle d'une seule finition.
    ...(blueprint.reverse ? { pokemon_reverse: card.finish === "reverse" } : {}),
    ...(blueprint.firstEdition ? { first_edition: card.edition === "1st" } : {}),
  };
}

const cents = (money: { cents?: unknown } | null | undefined): number | null => (Number.isInteger(money?.cents) ? (money!.cents as number) : null);
const date = (value: string | null | undefined): Date | null => {
  const d = value ? new Date(value) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
};
const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);

/**
 * Une commande CardTrader ramenée à ce dont le stock a besoin. `products` : les produits créés par ce compte (référence
 * de l'offre et dernier prix envoyé). Les lignes d'autres produits du vendeur (mis en vente hors de Dexlane) sont
 * laissées ; une commande sans aucune ligne de Dexlane renvoie null.
 */
export function toCardTraderOrder(order: CardTraderOrder, products: Map<number, { offerSku: string; priceCents: number }>): ChannelOrder | null {
  if (!Number.isInteger(order.id) || !Array.isArray(order.order_items)) {
    throw new DomainError("CARDTRADER_ORDER_UNREADABLE", "une commande CardTrader n'a pas la forme attendue : elle n'est pas importée");
  }
  const lines: ChannelOrder["lines"] = [];
  for (const item of order.order_items) {
    if (!Number.isInteger(item.product_id) || !Number.isInteger(item.quantity) || item.quantity! <= 0) {
      throw new DomainError("CARDTRADER_ORDER_UNREADABLE", "une ligne de commande CardTrader n'a pas la forme attendue : la commande n'est pas importée", { order: order.id });
    }
    const product = products.get(item.product_id!);
    if (!product) continue;
    lines.push({
      externalLineId: String(item.id ?? `${order.id}-${item.product_id}`), offerSku: product.offerSku, qty: item.quantity!,
      // Le prix du vendeur quand la commande le donne ; sinon celui qu'on a envoyé pour ce produit.
      unitPriceCents: cents(item.seller_price) ?? product.priceCents,
    });
  }
  if (lines.length === 0) return null;
  const a = order.order_shipping_address;
  const country = text(a?.country_code);
  return {
    externalId: String(order.id),
    orderedAt: date(order.paid_at) ?? date(order.created_at) ?? new Date(),
    buyerName: text(a?.name),
    buyerUsername: text(order.buyer?.username),
    shippingChargedCents: cents(order.order_shipping_method?.seller_price) ?? 0,
    shippingMode: order.order_shipping_method?.tracked === true ? "LETTER_TRACKED" : "LETTER_UNTRACKED",
    lines,
    addressLines: [text(a?.street), [text(a?.zip), text(a?.city)].filter(Boolean).join(" ") || null, text(a?.state_or_province), text(a?.country)]
      .filter((l): l is string => !!l),
    countryCode: country && /^[A-Za-z]{2}$/.test(country) ? country.toUpperCase() : null,
    currency: text(order.seller_subtotal?.currency),
  };
}

/**
 * `enabled` : le canal réel est-il ouvert à ce compte (accès anticipé, tant qu'il est en test) ? Sans lui : toujours.
 */
export function cardTraderAdapter(sql: Db, client: CardTraderClient, opts: { enabled?: () => Promise<boolean> } = {}): ChannelAdapter {
  const offerOf = async (offerSku: string): Promise<OfferRow> => {
    const [row] = await sql<OfferRow[]>`
      select o.kind, o.condition, o.grader, c.language, v.finish, v.edition, c.set_id, c.number_normalized,
             v.cardmarket_product_id as cardmarket_id, v.tcgplayer_product_id as tcgplayer_id
        from offers o
        join card_variants v on v.id = o.variant_id
        join catalog_cards c on c.id = v.catalog_card_id
       where o.offer_sku = ${offerSku}`;
    if (!row) throw new DomainError("OFFER_NOT_FOUND", `offer ${offerSku} does not exist`);
    return row;
  };

  /** Le produit déjà créé pour l'annonce en cours de l'offre, s'il y en a un. */
  const currentProduct = async (offerSku: string): Promise<number | null> => {
    const [row] = await sql<{ externalId: string }[]>`
      select l.external_id from listings l join offers o on o.id = l.offer_id
       where o.offer_sku = ${offerSku} and l.channel = 'cardtrader' and not l.simulated and l.status <> 'ENDED' and l.external_id ~ '^[0-9]+$'`;
    return row ? Number(row.externalId) : null;
  };

  /**
   * Crée le produit de l'offre, ou le modifie s'il existe déjà, puis vérifie ce que CardTrader a retenu : un prix ou une
   * quantité autres que ceux demandés (devise du compte CardTrader différente de celle du compte, par exemple) retirent
   * le produit plutôt que de le laisser en vente au mauvais prix.
   */
  async function upsert(offerSku: string, priceCents: number, quantity: number): Promise<{ externalId: string; url: string }> {
    const offer = await offerOf(offerSku);
    if (offer.kind === "LOT") throw new DomainError("CARDTRADER_NOT_SUPPORTED", "CardTrader vend les cartes une à une : un lot ne s'y publie pas", { reason: "LOT" });
    if (offer.grader) throw new DomainError("CARDTRADER_NOT_SUPPORTED", "les cartes gradées ne se publient pas encore sur CardTrader", { reason: "GRADED" });
    const match = await cardTraderBlueprintOf(sql, client, offer);
    if (!match.blueprint) throw new DomainError("CARDTRADER_NO_BLUEPRINT", "CardTrader ne connaît pas cette carte", { reason: match.reason });
    const blueprint = match.blueprint;
    const { currency } = await accountMarket(sql);
    const input: CardTraderProductInput = {
      price: Number(amountString(priceCents, currency)), quantity, user_data_field: offerSku, properties: cardTraderProperties(blueprint, offer),
    };

    let product: CardTraderProduct | undefined;
    const known = await currentProduct(offerSku);
    if (known !== null) product = await client.updateProduct(known, input);
    if (!product) {
      // Une création dont la réponse s'est perdue a pu aboutir : le produit porte alors déjà la référence de l'offre.
      // (L'export de CardTrader a quelques secondes de retard sur une création : la reprise vaut pour un nouvel essai, pas pour un double clic.)
      const orphan = (await client.products(blueprint.id)).find((p) => p.user_data_field === offerSku);
      if (orphan) product = await client.updateProduct(orphan.id, input);
    }
    product ??= await client.createProduct(blueprint.id, input);

    if (product.price.cents !== priceCents || product.price.currency !== currency || product.quantity !== quantity) {
      await client.deleteProduct(product.id);
      throw new DomainError("CARDTRADER_PRICE_MISMATCH", "CardTrader n'a pas retenu le prix ou la quantité demandés : l'annonce a été retirée", {
        expected: { priceCents, currency, quantity }, got: { priceCents: product.price.cents, currency: product.price.currency, quantity: product.quantity },
      });
    }
    await sql`
      insert into cardtrader_products (product_id, offer_sku, blueprint_id, price_cents) values (${product.id}, ${offerSku}, ${blueprint.id}, ${priceCents})
      on conflict (account_id, product_id) do update set offer_sku = excluded.offer_sku, price_cents = excluded.price_cents`;
    return { externalId: String(product.id), url: cardTraderUrl(blueprint.id) };
  }

  const ourProducts = async () => new Map((await sql<{ productId: string; offerSku: string; priceCents: number }[]>`
    select product_id, offer_sku, price_cents from cardtrader_products`).map((p) => [Number(p.productId), { offerSku: p.offerSku, priceCents: p.priceCents }]));

  return {
    async status() {
      if (opts.enabled && !(await opts.enabled())) return { ready: false, reason: "BETA_ONLY" };
      if (!(await cardTraderAccount(sql))) return { ready: false, reason: "CARDTRADER_NOT_CONNECTED" };
      return { ready: true };
    },

    publish: (input) => upsert(input.offerSku, input.priceCents, input.quantity),

    async setQuantity(externalId, offerSku, quantity) {
      const productId = Number(externalId);
      // Plus de stock : le produit est retiré (CardTrader ne garde pas d'annonce à zéro) ; il sera recréé au retour du stock.
      if (quantity <= 0) return client.deleteProduct(productId);
      const updated = await client.updateProduct(productId, { quantity });
      if (updated) {
        if (updated.quantity !== quantity) throw new DomainError("CARDTRADER_PRICE_MISMATCH", "CardTrader n'a pas retenu la quantité demandée", { expected: { quantity }, got: { quantity: updated.quantity } });
        return;
      }
      // Le produit n'existe plus (dernier exemplaire vendu, ou retiré) et le stock est revenu : il est recréé au prix de l'annonce.
      const [listing] = await sql<{ priceCents: number }[]>`
        select l.price_cents from listings l where l.channel = 'cardtrader' and l.external_id = ${externalId} and l.status <> 'ENDED'`;
      if (!listing) throw new DomainError("LISTING_NOT_FOUND", `no live CardTrader listing for product ${externalId}`);
      return upsert(offerSku, listing.priceCents, quantity);
    },

    end: (externalId) => client.deleteProduct(Number(externalId)),

    async fetchOrders(since) {
      const from = new Date((since ?? new Date(Date.now() - FIRST_SYNC_DAYS * DAY_MS)).getTime() - ORDERS_OVERLAP_DAYS * DAY_MS);
      const products = await ourProducts();
      if (products.size === 0) return [];
      const out: ChannelOrder[] = [];
      for (const order of await client.orders(from)) {
        // Une commande annulée avant d'avoir été vue n'entre pas ; déjà importée, son annulation suit par `fetchOrderUpdates`.
        if (order.state === "canceled") continue;
        const mapped = toCardTraderOrder(order, products);
        if (mapped) out.push(mapped);
      }
      return out;
    },

    async fetchOrderUpdates(since): Promise<ChannelOrderUpdate[]> {
      const from = new Date((since ?? new Date()).getTime() - UPDATES_WINDOW_DAYS * DAY_MS);
      return (await client.orders(from)).filter((o) => Number.isInteger(o.id)).map((o) => ({
        externalId: String(o.id), feeCents: cents(o.seller_fee_amount), refunded: false, cancelled: o.state === "canceled",
      }));
    },
  };
}

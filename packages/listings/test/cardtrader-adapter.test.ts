import { describe, expect, it } from "vitest";
import { useTestDb } from "@dexlane/db/testing";
import { attachPhotos, createLocation, getOrderDetail, receiveCard, recordPhoto } from "@dexlane/inventory";
import {
  CardTraderClient, cardTraderAdapter, cardTraderProperties, listChannels, listListingOffers, publishListing, saveCardTraderAccount, setChannelMode,
  syncChannels, toCardTraderOrder, type CardTraderOrder,
} from "../src";

const sql = useTestDb("listings");
const ACTOR = "test";
const BLUEPRINT = 145397;

/**
 * Faux CardTrader, avec les réponses relevées sur l'API réelle (annonce d'essai du 5 décembre 2026) : créer, modifier
 * et retirer un produit répondent `{ result, warnings, resource }` ; un produit disparu, 404 ; une valeur refusée, 422.
 */
function fakeShop(opts: { currency?: string; orders?: CardTraderOrder[] } = {}) {
  const products = new Map<number, { id: number; blueprint_id: number; quantity: number; cents: number; user_data_field?: string; properties?: Record<string, unknown> }>();
  const writes: { method: string; path: string; body: Record<string, unknown> | null }[] = [];
  const orders = opts.orders ?? [];
  let nextId = 476830006;
  const answer = (p: { id: number; blueprint_id: number; quantity: number; cents: number; properties?: Record<string, unknown> }) => Response.json({
    result: "ok", warnings: {},
    resource: { id: p.id, quantity: p.quantity, graded: false, game_id: 5, category_id: 73, blueprint_id: p.blueprint_id, price: { cents: p.cents, currency: opts.currency ?? "EUR" }, properties: p.properties },
  });
  const notFound = (id: string) => new Response(JSON.stringify({ error_code: "not_found", errors: [], extra: { message: `Couldn't find Product with 'id'=${id}` } }), { status: 404 });
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const path = url.pathname.replace("/api/v2", "");
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null;
    if (method !== "GET") writes.push({ method, path, body });
    if (path === "/expansions") return Response.json([{ id: 2082, game_id: 5, code: "daa", name: "Darkness Ablaze" }]);
    if (path === "/blueprints/export") {
      return Response.json([{
        id: BLUEPRINT, name: "Furret", category_id: 73, expansion_id: 2082, fixed_properties: { collector_number: "136/189" },
        editable_properties: [
          { name: "condition", possible_values: ["Mint", "Near Mint", "Slightly Played", "Moderately Played", "Played", "Poor"] },
          { name: "pokemon_language", possible_values: ["en", "fr"] }, { name: "pokemon_reverse", possible_values: [true, false] },
        ],
        card_market_ids: [483559], tcg_player_id: 219333,
      }]);
    }
    if (path === "/products/export") {
      return Response.json([...products.values()].filter((p) => p.blueprint_id === Number(url.searchParams.get("blueprint_id")))
        .map((p) => ({ id: p.id, blueprint_id: p.blueprint_id, quantity: p.quantity, price_cents: p.cents, price_currency: opts.currency ?? "EUR", user_data_field: p.user_data_field ?? null })));
    }
    if (path === "/orders") return Response.json(url.searchParams.get("page") === "1" ? orders : []);
    if (method === "POST" && path === "/products") {
      const product = {
        id: nextId++, blueprint_id: body!.blueprint_id as number, quantity: body!.quantity as number, cents: Math.round((body!.price as number) * 100),
        user_data_field: body!.user_data_field as string, properties: body!.properties as Record<string, unknown>,
      };
      products.set(product.id, product);
      return answer(product);
    }
    const id = /^\/products\/(\d+)$/.exec(path)?.[1];
    if (id && method === "PUT") {
      const product = products.get(Number(id));
      if (!product) return notFound(id);
      if (body!.quantity !== undefined) product.quantity = body!.quantity as number;
      if (body!.price !== undefined) product.cents = Math.round((body!.price as number) * 100);
      return answer(product);
    }
    if (id && method === "DELETE") {
      const product = products.get(Number(id));
      if (!product) return notFound(id);
      products.delete(Number(id));
      return answer(product);
    }
    return new Response(JSON.stringify({ errors: { request: ["Not Found"] } }), { status: 404 });
  }) as typeof fetch;
  const client = new CardTraderClient(async () => "jeton-valide", fetcher);
  return { client, adapter: cardTraderAdapter(sql, client), products, writes, orders };
}

let seq = 0;
/** Fouinar (Ténèbres Embrasées 136, français), en stock, avec un prix et une photo : prêt à publier. */
async function offer(opts: { quantity?: number; price?: number; language?: string; cardmarketId?: number | null; setId?: string } = {}) {
  const n = ++seq;
  await sql`insert into catalog_sets (id, language, name, abbreviation) values ('swsh3', 'fr', 'Ténèbres Embrasées', 'DAA') on conflict do nothing`;
  const [card] = await sql<{ id: string }[]>`
    insert into catalog_cards (set_id, local_number, name, language) values (${opts.setId ?? "swsh3"}, ${String(135 + n)}, 'Fouinar', ${opts.language ?? "fr"}) returning id`;
  const [variant] = await sql<{ id: string }[]>`
    insert into card_variants (catalog_card_id, finish, cardmarket_product_id) values (${card!.id}, 'holo', ${opts.cardmarketId === undefined ? 483559 : opts.cardmarketId}) returning id`;
  await createLocation(sql, { code: "CT-01" });
  const r = await receiveCard(sql, { variantId: variant!.id, condition: "NM", quantity: opts.quantity ?? 3, location: { code: "CT-01" }, unitCostCents: 100, actor: ACTOR });
  await sql`update offers set target_price_cents = ${opts.price ?? 1500}, category = 'SINGLE' where id = ${r.offer.id}`;
  const scan = await recordPhoto(sql, { kind: "SCAN_FRONT", storageKey: `ct-${n}`, url: `https://blob.test/ct-${n}.jpg`, contentType: "image/jpeg", byteSize: 1 });
  await attachPhotos(sql, [scan.id], { stockItemId: r.stockItem.id, offerId: r.offer.id });
  return { id: r.offer.id, sku: r.offer.offerSku };
}

/** Compte CardTrader connecté et canal en réel. */
async function goLive(shop: ReturnType<typeof fakeShop>) {
  await saveCardTraderAccount(sql, { encryptedToken: "chiffré", username: "Boutique Test" });
  const live = { cardtrader: shop.adapter };
  await setChannelMode(sql, live, "cardtrader", "LIVE", ACTOR);
  return live;
}
const listingOf = async (offerId: string) => (await listListingOffers(sql, { offerId })).items[0]!.listings[0]!;

describe("CardTrader connector readiness", () => {
  it("is ready once an account is connected, and only where the channel is open", async () => {
    const shop = fakeShop();
    expect(await shop.adapter.status!()).toEqual({ ready: false, reason: "CARDTRADER_NOT_CONNECTED" });
    await expect(setChannelMode(sql, { cardtrader: shop.adapter }, "cardtrader", "LIVE", ACTOR)).rejects.toMatchObject({ code: "CHANNEL_NOT_READY", details: { reason: "CARDTRADER_NOT_CONNECTED" } });
    await saveCardTraderAccount(sql, { encryptedToken: "chiffré", username: "Boutique Test" });
    expect(await shop.adapter.status!()).toEqual({ ready: true });
    expect(await cardTraderAdapter(sql, shop.client, { enabled: async () => false }).status!()).toEqual({ ready: false, reason: "BETA_ONLY" });
    expect((await listChannels(sql, { cardtrader: shop.adapter })).find((c) => c.id === "cardtrader")).toMatchObject({ liveAvailable: true, liveBlocker: null });
  });
});

describe("CardTrader listings", () => {
  it("creates the product on the card's blueprint, revises it in place, and keeps the offer reference", async () => {
    const shop = fakeShop();
    const live = await goLive(shop);
    const o = await offer();

    const listing = await publishListing(sql, live, { offerId: o.id, channel: "cardtrader", actor: ACTOR });
    expect(listing).toMatchObject({ status: "ACTIVE", externalId: "476830006", url: "https://www.cardtrader.com/cards/145397", priceCents: 1500, quantitySent: 3, simulated: false });
    // Le prix part en euros (15), pas en centimes ; les propriétés sont celles que la fiche accepte.
    expect(shop.writes).toEqual([{
      method: "POST", path: "/products",
      body: {
        blueprint_id: BLUEPRINT, error_mode: "strict", price: 15, quantity: 3, user_data_field: o.sku,
        properties: { condition: "Near Mint", pokemon_language: "fr", pokemon_reverse: false },
      },
    }]);

    await sql`update offers set target_price_cents = 1790 where id = ${o.id}`;
    const revised = await publishListing(sql, live, { offerId: o.id, channel: "cardtrader", actor: ACTOR });
    expect(revised).toMatchObject({ externalId: "476830006", priceCents: 1790 });
    expect(shop.writes[1]).toMatchObject({ method: "PUT", path: "/products/476830006", body: { price: 17.9, quantity: 3 } });
    expect([...shop.products.values()]).toMatchObject([{ id: 476830006, cents: 1790, quantity: 3 }]);
    expect(await sql`select product_id::text, offer_sku, blueprint_id, price_cents from cardtrader_products`).toEqual([
      { productId: "476830006", offerSku: o.sku, blueprintId: BLUEPRINT, priceCents: 1790 },
    ]);
  });

  it("takes over a product already carrying the offer reference instead of creating a second one", async () => {
    const shop = fakeShop();
    const live = await goLive(shop);
    const o = await offer();
    // Une création dont la réponse s'était perdue : le produit existe chez CardTrader, pas l'annonce chez nous.
    shop.products.set(900, { id: 900, blueprint_id: BLUEPRINT, quantity: 1, cents: 1, user_data_field: o.sku });
    const listing = await publishListing(sql, live, { offerId: o.id, channel: "cardtrader", actor: ACTOR });
    expect(listing.externalId).toBe("900");
    expect(shop.writes.map((w) => `${w.method} ${w.path}`)).toEqual(["PUT /products/900"]);
    expect(shop.products.get(900)).toMatchObject({ cents: 1500, quantity: 3 });
  });

  it("follows the stock: lowers the quantity, removes the product at zero, recreates it when stock returns, ends it", async () => {
    const shop = fakeShop();
    const live = await goLive(shop);
    const o = await offer();
    const { externalId } = await publishListing(sql, live, { offerId: o.id, channel: "cardtrader", actor: ACTOR });

    expect(await shop.adapter.setQuantity(externalId!, o.sku, 1)).toBeUndefined();
    expect(shop.products.get(476830006)).toMatchObject({ quantity: 1 });
    await shop.adapter.setQuantity(externalId!, o.sku, 0);
    expect(shop.products.size).toBe(0);
    // Déjà retiré (dernier exemplaire vendu sur CardTrader) : rien à faire.
    await shop.adapter.setQuantity(externalId!, o.sku, 0);

    const relisted = await shop.adapter.setQuantity(externalId!, o.sku, 2);
    expect(relisted).toEqual({ externalId: "476830007", url: "https://www.cardtrader.com/cards/145397" });
    expect(shop.products.get(476830007)).toMatchObject({ quantity: 2, cents: 1500, user_data_field: o.sku });

    await shop.adapter.end("476830007", o.sku);
    await shop.adapter.end("476830007", o.sku);
    expect(shop.products.size).toBe(0);
  });

  it("removes the product and refuses when CardTrader did not keep the asked price (other currency on the CardTrader account)", async () => {
    const shop = fakeShop({ currency: "USD" });
    const live = await goLive(shop);
    const o = await offer();
    await expect(publishListing(sql, live, { offerId: o.id, channel: "cardtrader", actor: ACTOR })).rejects.toMatchObject({
      code: "CARDTRADER_PRICE_MISMATCH", details: { expected: { priceCents: 1500, currency: "EUR" }, got: { currency: "USD" } },
    });
    expect(shop.products.size).toBe(0);
    expect((await listListingOffers(sql, { offerId: o.id })).items[0]!.listings).toEqual([]);
  });

  it("refuses, before writing anything, a card CardTrader does not know, a language it does not offer, and a graded card", async () => {
    const shop = fakeShop();
    const live = await goLive(shop);
    const unknownSet = await offer({ setId: "xy0", cardmarketId: null });
    await expect(publishListing(sql, live, { offerId: unknownSet.id, channel: "cardtrader", actor: ACTOR })).rejects.toMatchObject({ code: "CARDTRADER_NO_BLUEPRINT", details: { reason: "NO_EXPANSION" } });
    const german = await offer({ language: "de" });
    await expect(publishListing(sql, live, { offerId: german.id, channel: "cardtrader", actor: ACTOR })).rejects.toMatchObject({ code: "CARDTRADER_NO_BLUEPRINT", details: { reason: "LANGUAGE" } });
    const graded = await offer({ quantity: 1 });
    await sql`update offers set is_unique = true, grader = 'PSA', grade = '10' where id = ${graded.id}`;
    await expect(publishListing(sql, live, { offerId: graded.id, channel: "cardtrader", actor: ACTOR })).rejects.toMatchObject({ code: "CARDTRADER_NOT_SUPPORTED", details: { reason: "GRADED" } });
    expect(shop.writes).toEqual([]);
  });

  it("maps our seven conditions onto CardTrader's six, and sets reverse and first edition only where the blueprint has them", () => {
    const blueprint = { id: 1, languages: ["en", "fr", "jp"], conditions: ["Mint", "Near Mint", "Slightly Played", "Moderately Played", "Played", "Poor"], reverse: true, firstEdition: true };
    const of = (condition: "MT" | "NM" | "EX" | "GD" | "LP" | "PL" | "PO") => cardTraderProperties(blueprint, { condition, language: "fr", finish: "normal", edition: "" }).condition;
    expect((["MT", "NM", "EX", "GD", "LP", "PL", "PO"] as const).map(of)).toEqual(["Mint", "Near Mint", "Slightly Played", "Moderately Played", "Played", "Played", "Poor"]);
    expect(cardTraderProperties(blueprint, { condition: "NM", language: "ja", finish: "reverse", edition: "1st" }))
      .toEqual({ condition: "Near Mint", pokemon_language: "jp", pokemon_reverse: true, first_edition: true });
    expect(cardTraderProperties({ ...blueprint, reverse: false, firstEdition: false }, { condition: "NM", language: "en", finish: "reverse", edition: "1st" }))
      .toEqual({ condition: "Near Mint", pokemon_language: "en" });
    expect(() => cardTraderProperties({ ...blueprint, conditions: ["Near Mint"] }, { condition: "PO", language: "fr", finish: "normal", edition: "" })).toThrow(/état/);
  });
});

describe("CardTrader orders (shape from CardTrader's documentation)", () => {
  /** Une commande comme la documentation la décrit ; aucune n'a pu être relevée sur un compte réel. */
  const order = (id: number, items: NonNullable<CardTraderOrder["order_items"]>, extra: Partial<CardTraderOrder> = {}): CardTraderOrder => ({
    id, code: `2026120${id}`, state: "paid", via_cardtrader_zero: false, paid_at: "2026-12-05T08:30:00.000Z",
    buyer: { username: "acheteur_test" },
    order_shipping_address: { name: "Camille Martin", street: "1 rue de l'Exemple", zip: "75001", city: "Paris", country: "France", country_code: "FR" },
    order_shipping_method: { tracked: true, seller_price: { cents: 250, currency: "EUR" } },
    seller_subtotal: { cents: 1500, currency: "EUR" }, seller_fee_amount: { cents: 105, currency: "EUR" },
    order_items: items, ...extra,
  });

  it("keeps the lines of our products, at the seller's price or else the price we sent", () => {
    const products = new Map([[10, { offerSku: "OF-A", priceCents: 1500 }], [11, { offerSku: "OF-B", priceCents: 300 }]]);
    const mapped = toCardTraderOrder(order(7, [
      { id: 1, product_id: 10, quantity: 2, seller_price: { cents: 1450, currency: "EUR" } },
      { id: 2, product_id: 11, quantity: 1 },
      { id: 3, product_id: 999, quantity: 4 },
    ]), products);
    expect(mapped).toMatchObject({
      externalId: "7", orderedAt: new Date("2026-12-05T08:30:00.000Z"), buyerName: "Camille Martin", buyerUsername: "acheteur_test",
      shippingChargedCents: 250, shippingMode: "LETTER_TRACKED", countryCode: "FR", currency: "EUR",
      addressLines: ["1 rue de l'Exemple", "75001 Paris", "France"],
      lines: [{ externalLineId: "1", offerSku: "OF-A", qty: 2, unitPriceCents: 1450 }, { externalLineId: "2", offerSku: "OF-B", qty: 1, unitPriceCents: 300 }],
    });
    // Rien de Dexlane dans la commande : elle ne nous regarde pas.
    expect(toCardTraderOrder(order(8, [{ id: 1, product_id: 999, quantity: 1 }]), products)).toBeNull();
    // Une forme inattendue ne passe pas en silence.
    expect(() => toCardTraderOrder(order(9, [{ id: 1, quantity: 1 }]), products)).toThrow(/forme attendue/);
    expect(() => toCardTraderOrder({ id: 9 }, products)).toThrow(/forme attendue/);
  });

  it("brings a paid order into sales with its stock reserved, then its fees and its cancellation", async () => {
    const shop = fakeShop();
    const live = await goLive(shop);
    const o = await offer({ quantity: 3 });
    const { externalId } = await publishListing(sql, live, { offerId: o.id, channel: "cardtrader", actor: ACTOR });
    shop.orders.push(
      order(501, [{ id: 1, product_id: Number(externalId), quantity: 2 }]),
      order(502, [{ id: 1, product_id: Number(externalId), quantity: 1 }], { state: "canceled" }),
    );
    // CardTrader a déjà baissé sa quantité de lui-même.
    shop.products.get(Number(externalId))!.quantity = 1;

    const synced = await syncChannels(sql, live, ACTOR, (e) => { throw e; });
    expect(synced).toMatchObject({ orders: 1, errors: 0 });
    const [imported] = await sql<{ id: string; externalId: string; grossCents: number }[]>`select id, external_id, gross_cents from orders where channel = 'cardtrader'`;
    expect(imported).toMatchObject({ externalId: "501", grossCents: 2 * 1500 + 250 });
    expect((await getOrderDetail(sql, imported!.id)).lines).toMatchObject([{ qty: 2, unitPriceCents: 1500 }]);
    // La quantité annoncée suit le stock restant : 1, déjà celle de CardTrader.
    expect((await listingOf(o.id)).quantitySent).toBe(1);
    expect(shop.products.get(Number(externalId))).toMatchObject({ quantity: 1 });

    // Relue, la commande n'entre pas deux fois ; annulée sur CardTrader, elle l'est chez nous et le stock revient.
    shop.orders[0]!.state = "canceled";
    expect(await syncChannels(sql, live, ACTOR, (e) => { throw e; })).toMatchObject({ orders: 0, errors: 0 });
    const [after] = await sql<{ fulfillmentStatus: string }[]>`select fulfillment_status from orders where id = ${imported!.id}`;
    expect(after!.fulfillmentStatus).toBe("CANCELLED");
    expect((await listingOf(o.id)).quantitySent).toBe(3);
    expect(shop.products.get(Number(externalId))).toMatchObject({ quantity: 3 });
  });

  it("reports an unreadable order as a failed synchronisation instead of dropping it", async () => {
    const shop = fakeShop();
    const live = await goLive(shop);
    const o = await offer();
    await publishListing(sql, live, { offerId: o.id, channel: "cardtrader", actor: ACTOR });
    shop.orders.push(order(600, [{ id: 1, quantity: 1 }]));
    const errors: unknown[] = [];
    expect(await syncChannels(sql, live, ACTOR, (e) => errors.push(e))).toMatchObject({ orders: 0, errors: 1 });
    expect(errors).toMatchObject([{ code: "CARDTRADER_ORDER_UNREADABLE" }]);
  });
});

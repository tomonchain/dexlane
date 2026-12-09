import { describe, expect, it } from "vitest";
import { setTestMarket, useTestDb } from "@dexlane/db/testing";
import { attachPhotos, createLocation, getOrderDetail, receiveCard, recordPhoto } from "@dexlane/inventory";
import {
  ebayCondition,
  EbayClient, buildAspects, createEbayDefaults, descriptionHtml, ebayAdapter, ebayConfigFromEnv, getEbaySettings, listChannels, listListingOffers,
  EBAY_MARKETPLACES, defaultEbayMarketplace, ebayPolicyNames, parseShippingServices, publishListing, saveEbaySettings, setChannelMode, shippingModeOf, syncChannels, syncQuantities, toChannelOrder,
  buyerMessageXml, ingestChannelOrder, sendReviewRequest, getListingSettings, saveListingSettings,
  ebayMemberUrl, getEbayProfile, parseIdentityUser, parseStore, parseTradingUser, refreshEbayProfile,
  ebayCarrierCode, shippingFulfillmentBody, notifyShipments, NOTIFY_MAX_ATTEMPTS,
  type CategoryAspect, type EbayConfig, type EbayOrder,
} from "../src";

const sql = useTestDb("listings");
const ACTOR = "test";
const CONFIG: EbayConfig = { environment: "sandbox", clientId: "app-id", clientSecret: "cert-id", ruName: "Dexlane-RuName" };

type Call = { method: string; url: URL; headers: Headers; body: unknown };
type Handler = (call: Call) => { status?: number; json?: unknown; text?: string } | undefined;

/** Faux eBay : chaque appel est noté ; le premier gestionnaire qui répond l'emporte. */
function fakeEbay(...handlers: Handler[]) {
  const calls: Call[] = [];
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const raw = init?.body;
    const body = typeof raw === "string" && raw.startsWith("{") ? JSON.parse(raw) : raw;
    const call = { method: init?.method ?? "GET", url, headers: new Headers(init?.headers), body };
    calls.push(call);
    for (const h of [...handlers, defaults]) {
      const r = h(call);
      if (r) return new Response(r.text ?? (r.json === undefined ? null : JSON.stringify(r.json)), { status: r.status ?? 200 });
    }
    return new Response(JSON.stringify({ errors: [{ errorId: 1, message: `unexpected ${call.method} ${url.pathname}` }] }), { status: 500 });
  }) as typeof fetch;
  const client = new EbayClient(sql, CONFIG, fetcher);
  const find = (method: string, path: string | RegExp) =>
    calls.filter((c) => c.method === method && (typeof path === "string" ? c.url.pathname === path : path.test(c.url.pathname)));
  return { client, calls, find };
}

const defaults: Handler = ({ method, url, body }) => {
  if (url.pathname === "/identity/v1/oauth2/token") {
    const form = new URLSearchParams(body as string);
    return form.get("grant_type") === "authorization_code"
      ? { json: { access_token: "access-1", expires_in: 7200, refresh_token: "refresh-1", refresh_token_expires_in: 47_304_000 } }
      : { json: { access_token: `access-refreshed`, expires_in: 7200 } };
  }
  if (url.pathname === "/commerce/identity/v1/user/") return { json: { username: "testuser_dexlane" } };
  if (url.pathname.endsWith("/get_default_category_tree_id")) return { json: { categoryTreeId: "71" } };
  if (url.pathname.endsWith("/get_item_aspects_for_category")) return { json: { aspects: TAXONOMY } };
  if (method === "GET" && url.pathname === "/sell/inventory/v1/offer") return { status: 404, json: { errors: [{ errorId: 25713, message: "This Offer is not available." }] } };
  if (method === "PUT" && url.pathname.startsWith("/sell/inventory/v1/inventory_item/")) return { status: 204 };
  if (method === "POST" && url.pathname === "/sell/inventory/v1/offer") return { status: 201, json: { offerId: "OFFER-1" } };
  if (method === "PUT" && url.pathname.startsWith("/sell/inventory/v1/offer/")) return { json: {} };
  if (method === "POST" && /\/offer\/[^/]+\/publish$/.test(url.pathname)) return { json: { listingId: "110000000001" } };
  return undefined;
};

const TAXONOMY = [
  { localizedAspectName: "Jeu", aspectConstraint: { aspectRequired: true, aspectMode: "FREE_TEXT" }, aspectValues: [{ localizedValue: "Pokémon TCG" }, { localizedValue: "Magic: The Gathering" }] },
  { localizedAspectName: "Langue", aspectConstraint: { aspectMode: "SELECTION_ONLY" }, aspectValues: [{ localizedValue: "Anglais" }, { localizedValue: "Français" }] },
  { localizedAspectName: "Finition", aspectConstraint: { aspectMode: "SELECTION_ONLY" }, aspectValues: [{ localizedValue: "Holo" }, { localizedValue: "Reverse Holo" }] },
  { localizedAspectName: "Personnage", aspectConstraint: { aspectMode: "FREE_TEXT", aspectMaxLength: 65 }, aspectValues: [{ localizedValue: "Dracaufeu" }] },
  { localizedAspectName: "Numéro de la carte", aspectConstraint: { aspectMode: "FREE_TEXT" } },
  { localizedAspectName: "Couleur", aspectConstraint: { aspectMode: "FREE_TEXT" } },
];

async function connect(client: EbayClient) {
  const consent = new URL(await client.consentUrl());
  await client.completeConsent({ state: consent.searchParams.get("state")!, code: "auth-code" });
}

async function setUp() {
  await saveEbaySettings(sql, { fulfillmentPolicyId: "F1", paymentPolicyId: "P1", returnPolicyId: "R1", merchantLocationKey: "DEXLANE" }, ACTOR);
}

let seq = 0;
async function offer(quantity = 2) {
  const n = ++seq;
  const [card] = await sql<{ id: string }[]>`
    insert into catalog_cards (set_id, local_number, name, language) values ('base1', ${String(n)}, 'Dracaufeu', 'fr') returning id`;
  const [variant] = await sql<{ id: string }[]>`insert into card_variants (catalog_card_id, finish) values (${card!.id}, 'holo') returning id`;
  await createLocation(sql, { code: "BOX-01" });
  const r = await receiveCard(sql, { variantId: variant!.id, condition: "EX", quantity, location: { code: "BOX-01" }, unitCostCents: 100, actor: ACTOR });
  await sql`update offers set target_price_cents = 1250, category = 'SINGLE' where id = ${r.offer.id}`;
  const scan = await recordPhoto(sql, { kind: "SCAN_FRONT", storageKey: `scan-${n}`, url: `https://blob.test/scan-${n}.jpg`, contentType: "image/jpeg", byteSize: 1 });
  await attachPhotos(sql, [scan.id], { stockItemId: r.stockItem.id, offerId: r.offer.id });
  return { id: r.offer.id, sku: r.offer.offerSku };
}

describe("configuration", () => {
  it("needs the three keys, and stays in the sandbox unless production is asked for", () => {
    expect(ebayConfigFromEnv({ EBAY_CLIENT_ID: "a", EBAY_CLIENT_SECRET: "b" })).toBeNull();
    expect(ebayConfigFromEnv({ EBAY_CLIENT_ID: "a", EBAY_CLIENT_SECRET: "b", EBAY_RU_NAME: "c" })).toMatchObject({ environment: "sandbox" });
    expect(ebayConfigFromEnv({ EBAY_CLIENT_ID: "a", EBAY_CLIENT_SECRET: "b", EBAY_RU_NAME: "c", EBAY_ENV: "Production" })).toMatchObject({ environment: "production" });
  });
});

describe("account connection", () => {
  it("sends the owner to eBay's consent page and keeps the tokens it brings back", async () => {
    const { client, find } = fakeEbay();
    const consent = new URL(await client.consentUrl());
    expect(consent.origin).toBe("https://auth.sandbox.ebay.com");
    expect(consent.searchParams.get("redirect_uri")).toBe("Dexlane-RuName");
    expect(consent.searchParams.get("scope")).toContain("sell.inventory");

    await expect(client.completeConsent({ state: "forged-state", code: "x" })).rejects.toMatchObject({ code: "EBAY_CONSENT_EXPIRED" });
    expect(await client.completeConsent({ state: consent.searchParams.get("state")!, code: "auth-code" })).toEqual({ username: "testuser_dexlane" });
    // Le code d'autorisation ne sert qu'une fois.
    await expect(client.completeConsent({ state: consent.searchParams.get("state")!, code: "auth-code" })).rejects.toMatchObject({ code: "EBAY_CONSENT_EXPIRED" });

    const [token] = find("POST", "/identity/v1/oauth2/token");
    expect(token!.headers.get("authorization")).toBe(`Basic ${Buffer.from("app-id:cert-id").toString("base64")}`);
    expect(await client.account()).toMatchObject({ username: "testuser_dexlane" });
    expect(await client.accessToken()).toBe("access-1");
  });

  it("renews an expired access token with the refresh token", async () => {
    const { client, find } = fakeEbay();
    await connect(client);
    await sql`update channel_accounts set access_expires_at = now() - interval '1 minute'`;
    expect(await client.accessToken()).toBe("access-refreshed");
    const refresh = new URLSearchParams(find("POST", "/identity/v1/oauth2/token").at(-1)!.body as string);
    expect(refresh.get("grant_type")).toBe("refresh_token");
    expect(refresh.get("refresh_token")).toBe("refresh-1");
  });

  it("reports a lost connection when eBay refuses the refresh token: expired, revoked or refused (#156)", async () => {
    let answer: { status: number; json: unknown } = { status: 400, json: { error: "invalid_grant" } };
    const { client } = fakeEbay(({ url, body }) =>
      url.pathname === "/identity/v1/oauth2/token" && new URLSearchParams(body as string).get("grant_type") === "refresh_token" ? answer : undefined);
    await connect(client);
    const lost: string[] = [];
    client.onConnectionLost = async (cause) => void lost.push(cause);
    await sql`update channel_accounts set access_expires_at = now() - interval '1 minute'`;
    await expect(client.accessToken()).rejects.toMatchObject({ code: "EBAY_NOT_CONNECTED" });
    await sql`update channel_accounts set refresh_expires_at = now() - interval '1 day'`;
    await expect(client.accessToken()).rejects.toMatchObject({ code: "EBAY_NOT_CONNECTED" });
    answer = { status: 400, json: { error: "unauthorized_client", error_description: "blocked" } };
    // Les mots d'eBay voyagent à part (`detail`) : l'interface les cite dans son propre texte (#224).
    await expect(client.accessToken()).rejects.toMatchObject({ code: "EBAY_REJECTED", details: { reason: "AUTHORIZATION", detail: "blocked", connectionLost: true } });
    expect(lost).toEqual(["revoked", "expired", "refused"]);
    // eBay en panne n'est pas une connexion perdue.
    answer = { status: 503, json: {} };
    await expect(client.accessToken()).rejects.toMatchObject({ code: "EBAY_UNAVAILABLE" });
    expect(lost).toHaveLength(3);
    // Reconnecter remet l'état à zéro.
    await sql`update channel_accounts set broken_at = now(), broken_cause = 'revoked'`;
    answer = { status: 200, json: { access_token: "x", expires_in: 7200 } };
    await connect(client);
    expect(await sql`select broken_at, broken_cause from channel_accounts`).toEqual([{ brokenAt: null, brokenCause: null }]);
  });

  it("ignores an account connected in the other environment", async () => {
    const { client } = fakeEbay();
    await connect(client);
    const production = new EbayClient(sql, { ...CONFIG, environment: "production" }, fetch);
    expect(await production.account()).toBeNull();
    await expect(production.accessToken()).rejects.toMatchObject({ code: "EBAY_NOT_CONNECTED" });
  });
});

describe("going live", () => {
  it("is only possible once the account is connected and the selling policies are chosen", async () => {
    const { client } = fakeEbay();
    const live = { ebay: ebayAdapter(sql, client) };
    expect((await listChannels(sql, live))[0]).toMatchObject({ liveAvailable: false, liveBlocker: "EBAY_NOT_CONNECTED" });
    await connect(client);
    expect((await listChannels(sql, live))[0]).toMatchObject({ liveAvailable: false, liveBlocker: "EBAY_NOT_SET_UP" });
    await expect(setChannelMode(sql, live, "ebay", "LIVE", ACTOR)).rejects.toMatchObject({ code: "CHANNEL_NOT_READY" });
    await setUp();
    expect((await listChannels(sql, live))[0]).toMatchObject({ liveAvailable: true, liveBlocker: null });
    await setChannelMode(sql, live, "ebay", "LIVE", ACTOR);
  });
});

describe("publishing", () => {
  it("creates the inventory item, the offer, then publishes it", async () => {
    const { client, find } = fakeEbay();
    await connect(client);
    await setUp();
    const live = { ebay: ebayAdapter(sql, client) };
    await setChannelMode(sql, live, "ebay", "LIVE", ACTOR);
    const o = await offer();

    const listing = await publishListing(sql, live, { offerId: o.id, channel: "ebay", actor: ACTOR });
    expect(listing).toMatchObject({ status: "ACTIVE", externalId: "110000000001", url: "https://sandbox.ebay.com/itm/110000000001", simulated: false });

    const [item] = find("PUT", `/sell/inventory/v1/inventory_item/${o.sku}`);
    expect(item!.headers.get("content-language")).toBe("fr-FR");
    // Jamais l'« Accept-Language: * » que le fetch de Node met par défaut : eBay le refuse (#175).
    expect(item!.headers.get("accept-language")).toBe("fr-FR");
    expect(item!.headers.get("authorization")).toBe("Bearer access-1");
    expect(item!.body).toMatchObject({
      availability: { shipToLocationAvailability: { quantity: 2 } },
      condition: "USED_VERY_GOOD",
      // EX (Cardmarket) → « Lightly played (Excellent) » chez eBay.
      conditionDescriptors: [{ name: "40001", values: ["400011"] }],
      product: {
        imageUrls: [expect.stringMatching(/^https:\/\/blob\.test\//)],
        aspects: { "Jeu": ["Pokémon TCG"], "Langue": ["Français"], "Finition": ["Holo"], "Personnage": ["Dracaufeu"], "Numéro de la carte": [expect.any(String)] },
      },
    });
    const [created] = find("POST", "/sell/inventory/v1/offer");
    expect(created!.body).toMatchObject({
      sku: o.sku, marketplaceId: "EBAY_FR", format: "FIXED_PRICE", categoryId: "183454", availableQuantity: 2,
      pricingSummary: { price: { value: "12.50", currency: "EUR" } },
      listingPolicies: { fulfillmentPolicyId: "F1", paymentPolicyId: "P1", returnPolicyId: "R1" }, merchantLocationKey: "DEXLANE",
    });
    const publish = find("POST", "/sell/inventory/v1/offer/OFFER-1/publish");
    expect(publish).toHaveLength(1);
    expect(publish[0]!.headers.get("accept-language")).toBe("fr-FR");
    expect(publish[0]!.headers.get("content-language")).toBeNull();
    // La mention de l'outil, en bas de la description HTML, sans lien (#297).
    const description = (created!.body as { listingDescription: string }).listingDescription;
    expect(description).toMatch(/<p style="[^"]*">Annonce créée avec Dexlane<\/p>$/);
    expect(description).not.toMatch(/<a |https?:/);
  });

  it("leaves the tool's mention out of the description once the seller turns it off (#297)", async () => {
    const { client, find } = fakeEbay();
    await connect(client);
    await setUp();
    const live = { ebay: ebayAdapter(sql, client) };
    await setChannelMode(sql, live, "ebay", "LIVE", ACTOR);
    await saveListingSettings(sql, { ...(await getListingSettings(sql)), credit: false }, ACTOR);
    const o = await offer();
    await publishListing(sql, live, { offerId: o.id, channel: "ebay", actor: ACTOR });
    expect((find("POST", "/sell/inventory/v1/offer")[0]!.body as { listingDescription: string }).listingDescription).not.toContain("Dexlane");
  });

  it("refuses to publish prices in another currency than the one of the eBay site (#219)", async () => {
    const { client, find } = fakeEbay();
    await connect(client);
    await setUp();
    const live = { ebay: ebayAdapter(sql, client) };
    await setChannelMode(sql, live, "ebay", "LIVE", ACTOR);
    const o = await offer();
    await setTestMarket(sql, "US", "USD");
    await expect(publishListing(sql, live, { offerId: o.id, channel: "ebay", actor: ACTOR })).rejects.toMatchObject({ code: "CURRENCY_MISMATCH", details: { expected: "EUR", currency: "USD" } });
    expect(find("POST", "/sell/inventory/v1/offer")).toHaveLength(0);
  });

  it("revises a listing already online instead of publishing it again", async () => {
    const { client, find } = fakeEbay(({ method, url }) =>
      method === "GET" && url.pathname === "/sell/inventory/v1/offer"
        ? { json: { offers: [{ offerId: "OFFER-9", status: "PUBLISHED", listing: { listingId: "110000000009" } }] } } : undefined);
    await connect(client);
    await setUp();
    const live = { ebay: ebayAdapter(sql, client) };
    await setChannelMode(sql, live, "ebay", "LIVE", ACTOR);
    const o = await offer();
    expect(await publishListing(sql, live, { offerId: o.id, channel: "ebay", actor: ACTOR })).toMatchObject({ externalId: "110000000009" });
    expect(find("PUT", "/sell/inventory/v1/offer/OFFER-9")).toHaveLength(1);
    expect(find("POST", /\/publish$/)).toHaveLength(0);
  });

  it("reports eBay's own words when it refuses", async () => {
    const { client } = fakeEbay(({ method, url }) =>
      method === "POST" && url.pathname.endsWith("/publish")
        ? { status: 400, json: { errors: [{ errorId: 25002, message: "A user error has occurred.", longMessage: "The shipping service is not valid." }] } } : undefined);
    await connect(client);
    await setUp();
    const live = { ebay: ebayAdapter(sql, client) };
    await setChannelMode(sql, live, "ebay", "LIVE", ACTOR);
    const o = await offer();
    await expect(publishListing(sql, live, { offerId: o.id, channel: "ebay", actor: ACTOR })).rejects.toMatchObject({
      code: "EBAY_REJECTED", message: "eBay (mise en ligne de l'offre) : The shipping service is not valid. (erreur 25002)",
      details: { detail: "The shipping service is not valid.", codes: ["25002"] },
    });
  });
});

describe("quantities", () => {
  it("updates the quantity, and puts back online a listing eBay closed when it ran out", async () => {
    let status = "PUBLISHED";
    const { client, find } = fakeEbay(({ method, url }) => {
      if (method === "GET" && url.pathname === "/sell/inventory/v1/offer") {
        return { json: { offers: [{ offerId: "OFFER-1", status, listing: { listingId: "110000000001" } }] } };
      }
      if (url.pathname === "/sell/inventory/v1/bulk_update_price_quantity") return { json: { responses: [{ statusCode: 200, sku: "x" }] } };
      if (url.pathname.endsWith("/publish")) return { json: { listingId: "110000000002" } };
      return undefined;
    });
    await connect(client);
    await setUp();
    const live = { ebay: ebayAdapter(sql, client) };
    await setChannelMode(sql, live, "ebay", "LIVE", ACTOR);
    const o = await offer(3);
    await publishListing(sql, live, { offerId: o.id, channel: "ebay", actor: ACTOR });

    await sql`update listings set quantity_sent = 5`;
    expect(await syncQuantities(sql, live)).toEqual({ updated: 1, errors: 0 });
    expect(find("POST", "/sell/inventory/v1/bulk_update_price_quantity").at(-1)!.body).toEqual({
      requests: [{ sku: o.sku, shipToLocationAvailability: { quantity: 3 }, offers: [{ offerId: "OFFER-1", availableQuantity: 3 }] }],
    });

    status = "UNPUBLISHED";
    await sql`update listings set quantity_sent = 0`;
    await syncQuantities(sql, live);
    expect((await listListingOffers(sql, { offerId: o.id })).items[0]!.listings[0]).toMatchObject({
      status: "ACTIVE", externalId: "110000000002", url: "https://sandbox.ebay.com/itm/110000000002",
    });
  });
});

describe("orders", () => {
  const order = (over: Partial<EbayOrder> = {}): EbayOrder => ({
    orderId: "12-34567-89012", creationDate: "2026-11-20T10:00:00.000Z", orderPaymentStatus: "PAID", cancelStatus: { cancelState: "NONE_REQUESTED" },
    buyer: { username: "buyer1" },
    pricingSummary: { deliveryCost: { value: "2.50", currency: "EUR" } },
    fulfillmentStartInstructions: [{
      shippingStep: {
        shippingServiceCode: "FR_LaPosteLettreSuivie",
        shipTo: { fullName: "Camille Martin", contactAddress: { addressLine1: "3 rue des Lilas", city: "Lyon", postalCode: "69003", countryCode: "FR" } },
      },
    }],
    lineItems: [{ lineItemId: "L1", sku: "OF-X", quantity: 2, lineItemCost: { value: "25.00", currency: "EUR" }, lineItemFulfillmentInstructions: { shipByDate: "2026-11-23T23:00:00.000Z" } }],
    ...over,
  });

  it("keeps paid orders on Dexlane's offers, with the buyer's address", () => {
    expect(toChannelOrder(order())).toEqual({
      externalId: "12-34567-89012", orderedAt: new Date("2026-11-20T10:00:00.000Z"), buyerName: "Camille Martin", buyerUsername: "buyer1", shippingChargedCents: 250,
      shippingMode: "LETTER_TRACKED", lines: [{ externalLineId: "L1", offerSku: "OF-X", qty: 2, unitPriceCents: 1250 }],
      addressLines: ["3 rue des Lilas", "69003 Lyon"], shipBy: new Date("2026-11-23T23:00:00.000Z"), countryCode: "FR", currency: "EUR",
    });
    expect(toChannelOrder(order({ orderPaymentStatus: "PENDING" }))).toBeNull();
    expect(toChannelOrder(order({ cancelStatus: { cancelState: "CANCELED" } }))).toBeNull();
    expect(toChannelOrder(order({ lineItems: [{ lineItemId: "L1", quantity: 1, lineItemCost: { value: "5.00" } }] }))).toBeNull();
    // Les montants se lisent dans la devise de la commande (#219) : le yen n'a pas de centimes.
    const yen = order({ pricingSummary: { deliveryCost: { value: "250", currency: "JPY" } }, lineItems: [{ lineItemId: "L1", sku: "OF-X", quantity: 1, lineItemCost: { value: "1250", currency: "JPY" } }] });
    expect(toChannelOrder(yen)).toMatchObject({ currency: "JPY", shippingChargedCents: 250, lines: [{ unitPriceCents: 1250 }] });
    const abroad = order({ fulfillmentStartInstructions: [{ shippingStep: { shipTo: { fullName: "Hans", contactAddress: { addressLine1: "Hauptstr. 1", postalCode: "10115", city: "Berlin", countryCode: "DE" } } } }] });
    expect(toChannelOrder(abroad)!.addressLines).toEqual(["Hauptstr. 1", "10115 Berlin", "GERMANY"]);
  });

  it("brings eBay orders into sales, reserves the stock, and lowers the quantity listed", async () => {
    const o = await offer(3);
    const { client, find } = fakeEbay(({ method, url }) => {
      if (url.pathname === "/sell/fulfillment/v1/order") {
        return { json: { total: 2, orders: [order({ lineItems: [{ lineItemId: "L1", sku: o.sku, quantity: 1, lineItemCost: { value: "12.50" }, lineItemFulfillmentInstructions: { shipByDate: "2026-11-23T23:00:00.000Z" } }] }), order({ orderId: "UNKNOWN", lineItems: [{ lineItemId: "L9", sku: "OF-NOT-OURS", quantity: 1, lineItemCost: { value: "1.00" } }] })] } };
      }
      if (method === "GET" && url.pathname === "/sell/inventory/v1/offer") return { json: { offers: [{ offerId: "OFFER-1", status: "PUBLISHED" }] } };
      if (url.pathname === "/sell/inventory/v1/bulk_update_price_quantity") return { json: { responses: [{ statusCode: 200 }] } };
      return undefined;
    });
    await connect(client);
    await setUp();
    const live = { ebay: ebayAdapter(sql, client) };
    await setChannelMode(sql, live, "ebay", "LIVE", ACTOR);
    await publishListing(sql, live, { offerId: o.id, channel: "ebay", actor: ACTOR });

    const errors: unknown[] = [];
    // Une commande sur une référence inconnue ne bloque pas les autres, mais la synchronisation sera retentée.
    expect(await syncChannels(sql, live, ACTOR, (e) => errors.push(e))).toEqual({ orders: 1, shipped: 0, updated: 1, revised: 0, errors: 1 });
    expect(errors[0]).toMatchObject({ code: "UNKNOWN_OFFER_SKU" });
    expect((await listChannels(sql, live))[0]!.lastSyncedAt).toBeNull();

    const filter = find("GET", "/sell/fulfillment/v1/order")[0]!.url.searchParams.get("filter")!;
    expect(filter).toMatch(/^lastmodifieddate:\[\d{4}-\d\d-\d\dT[\d:.]+Z\.\.\],orderfulfillmentstatus:\{NOT_STARTED\|IN_PROGRESS\}$/);
    const [imported] = await sql<{ id: string }[]>`select id from orders where channel = 'ebay' and external_id = '12-34567-89012'`;
    expect(await getOrderDetail(sql, imported!.id)).toMatchObject({ grossCents: 1500 });
    const [stored] = await sql<{ shippingAddress: unknown; shipBy: Date }[]>`select shipping_address, ship_by from orders where id = ${imported!.id}`;
    // Le pseudo eBay de l'acheteur reste avec l'adresse : c'est par lui qu'eBay annonce la suppression d'un compte (#120).
    expect(stored).toEqual({ shippingAddress: { name: "Camille Martin", lines: ["3 rue des Lilas", "69003 Lyon"], country: "FR", buyer: "buyer1" }, shipBy: new Date("2026-11-23T23:00:00.000Z") });
    expect(find("POST", "/sell/inventory/v1/bulk_update_price_quantity").at(-1)!.body).toMatchObject({ requests: [{ shipToLocationAvailability: { quantity: 2 } }] });

    // Réimporter la même commande ne la double pas.
    await syncChannels(sql, live, ACTOR, () => undefined);
    expect((await sql`select 1 from orders where channel = 'ebay'`).length).toBe(1);
  });

  it("guesses the shipping mode from the service the buyer chose", () => {
    expect(shippingModeOf("FR_LaPosteLettreSuivie")).toBe("LETTER_TRACKED");
    expect(shippingModeOf("FR_Ecopli")).toBe("LETTER_UNTRACKED");
    expect(shippingModeOf("FR_ColiposteColissimo")).toBe("PARCEL_TRACKED");
    expect(shippingModeOf("FR_LocalPickup")).toBe("HAND_DELIVERY");
    expect(shippingModeOf(undefined)).toBe("LETTER_TRACKED");
    // Services américains, britanniques et canadiens (#221).
    expect(shippingModeOf("US_eBayStandardEnvelope")).toBe("LETTER_TRACKED");
    expect(shippingModeOf("USPSGroundAdvantage")).toBe("PARCEL_TRACKED");
    expect(shippingModeOf("UK_RoyalMailFirstClassStandard")).toBe("LETTER_UNTRACKED");
    expect(shippingModeOf("UK_RoyalMailSecondClassRecorded")).toBe("LETTER_TRACKED");
    expect(shippingModeOf("UK_RoyalMailTracked48")).toBe("PARCEL_TRACKED");
    expect(shippingModeOf("CA_PostLettermail")).toBe("LETTER_UNTRACKED");
    expect(shippingModeOf("US_LocalPickup")).toBe("HAND_DELIVERY");
  });
});

describe("eBay sites outside the euro zone (#221)", () => {
  const ENGLISH = [
    { localizedAspectName: "Game", aspectConstraint: { aspectRequired: true, aspectMode: "FREE_TEXT" }, aspectValues: [{ localizedValue: "Pokémon TCG" }, { localizedValue: "Magic: The Gathering" }] },
    { localizedAspectName: "Language", aspectConstraint: { aspectMode: "SELECTION_ONLY" }, aspectValues: [{ localizedValue: "English" }, { localizedValue: "French" }, { localizedValue: "Japanese" }] },
    { localizedAspectName: "Finish", aspectConstraint: { aspectMode: "SELECTION_ONLY" }, aspectValues: [{ localizedValue: "Holo" }, { localizedValue: "Reverse Holo" }] },
    { localizedAspectName: "Card Name", aspectConstraint: { aspectMode: "FREE_TEXT" } },
    { localizedAspectName: "Card Number", aspectConstraint: { aspectMode: "FREE_TEXT" } },
    { localizedAspectName: "Graded", aspectConstraint: { aspectMode: "SELECTION_ONLY" }, aspectValues: [{ localizedValue: "Yes" }, { localizedValue: "No" }] },
  ];
  const english: Handler = ({ url }) => (url.pathname.endsWith("/get_item_aspects_for_category") ? { json: { aspects: ENGLISH } } : undefined);

  it("knows eBay.com, eBay.co.uk, eBay.ca and eBay.com.au, each with its currency, and proposes the site of the account", () => {
    expect(Object.entries(EBAY_MARKETPLACES).map(([id, m]) => [id, m.currency, m.language, m.siteId])).toEqual([
      ["EBAY_FR", "EUR", "fr-FR", 71], ["EBAY_DE", "EUR", "de-DE", 77], ["EBAY_IT", "EUR", "it-IT", 101], ["EBAY_ES", "EUR", "es-ES", 186],
      ["EBAY_US", "USD", "en-US", 0], ["EBAY_GB", "GBP", "en-GB", 3], ["EBAY_CA", "CAD", "en-CA", 2], ["EBAY_AU", "AUD", "en-AU", 15],
    ]);
    const site = (country: string, currency: string) => defaultEbayMarketplace({ country, currency });
    expect([site("FR", "EUR"), site("DE", "EUR"), site("US", "USD"), site("GB", "GBP"), site("CA", "CAD"), site("AU", "AUD")])
      .toEqual(["EBAY_FR", "EBAY_DE", "EBAY_US", "EBAY_GB", "EBAY_CA", "EBAY_AU"]);
    // Sans site pour le pays : le premier dans la devise du compte, sinon eBay.fr.
    expect([site("BE", "EUR"), site("CA", "USD"), site("IE", "GBP"), site("JP", "JPY")]).toEqual(["EBAY_FR", "EBAY_US", "EBAY_GB", "EBAY_FR"]);
  });

  it("follows the country and the currency of the account until a site is chosen, then keeps the choice", async () => {
    expect((await getEbaySettings(sql)).marketplaceId).toBe("EBAY_FR");
    await setTestMarket(sql, "US", "USD");
    expect((await getEbaySettings(sql)).marketplaceId).toBe("EBAY_US");
    await saveEbaySettings(sql, { marketplaceId: "EBAY_GB" }, ACTOR);
    expect((await getEbaySettings(sql)).marketplaceId).toBe("EBAY_GB");
    await setTestMarket(sql, "FR", "EUR");
    expect((await getEbaySettings(sql)).marketplaceId).toBe("EBAY_GB");
  });

  it("publishes a dollar account on eBay.com, in English and in dollars", async () => {
    const { client, find } = fakeEbay(english);
    await connect(client);
    await setTestMarket(sql, "US", "USD");
    await setUp();
    const live = { ebay: ebayAdapter(sql, client) };
    await setChannelMode(sql, live, "ebay", "LIVE", ACTOR);
    const o = await offer();
    const listing = await publishListing(sql, live, { offerId: o.id, channel: "ebay", actor: ACTOR });
    expect(listing).toMatchObject({ status: "ACTIVE", externalId: "110000000001" });

    const [item] = find("PUT", `/sell/inventory/v1/inventory_item/${o.sku}`);
    expect([item!.headers.get("content-language"), item!.headers.get("accept-language")]).toEqual(["en-US", "en-US"]);
    expect(item!.body).toMatchObject({
      condition: "USED_VERY_GOOD", conditionDescriptors: [{ name: "40001", values: ["400011"] }],
      product: { aspects: { Game: ["Pokémon TCG"], Language: ["French"], Finish: ["Holo"], "Card Name": ["Dracaufeu"], "Card Number": [expect.any(String)], Graded: ["No"] } },
    });
    expect(find("GET", "/commerce/taxonomy/v1/get_default_category_tree_id")[0]!.url.searchParams.get("marketplace_id")).toBe("EBAY_US");
    expect(find("POST", "/sell/inventory/v1/offer")[0]!.body).toMatchObject({ marketplaceId: "EBAY_US", pricingSummary: { price: { value: "12.50", currency: "USD" } } });
    // La mention de l'outil suit la langue du site (#297).
    expect((find("POST", "/sell/inventory/v1/offer")[0]!.body as { listingDescription: string }).listingDescription).toContain("Listing created with Dexlane");

    // Le même compte ne publie pas sur eBay.co.uk : ses prix sont en dollars.
    await saveEbaySettings(sql, { marketplaceId: "EBAY_GB", fulfillmentPolicyId: "F1", paymentPolicyId: "P1", returnPolicyId: "R1" }, ACTOR);
    await expect(publishListing(sql, live, { offerId: o.id, channel: "ebay", actor: ACTOR })).rejects.toMatchObject({ code: "CURRENCY_MISMATCH", details: { expected: "GBP", currency: "USD" } });
  });

  it("fills the item specifics of a graded Japanese card in English", () => {
    const aspects: CategoryAspect[] = ENGLISH.map((a) => ({
      name: a.localizedAspectName, required: !!a.aspectConstraint.aspectRequired, selectionOnly: a.aspectConstraint.aspectMode === "SELECTION_ONLY", maxLength: null,
      values: (a.aspectValues ?? []).map((v) => v.localizedValue),
    }));
    const card = { name: "Pikachu", number: "58/102", set: "Base Set", language: "ja", rarity: "", finish: "reverse", grader: "PSA", grade: "10" };
    for (const site of ["EBAY_US", "EBAY_GB", "EBAY_CA", "EBAY_AU"] as const) {
      expect(buildAspects(aspects, card, site)).toEqual({
        Game: ["Pokémon TCG"], Language: ["Japanese"], Finish: ["Reverse Holo"], "Card Name": ["Pikachu"], "Card Number": ["58/102"], Graded: ["Yes"],
      });
    }
  });

  it("writes the address of a buyer in the seller's country without the country, wherever the seller is", () => {
    const usOrder: EbayOrder = {
      orderId: "22-00000-11111", creationDate: "2026-12-01T10:00:00.000Z", orderPaymentStatus: "PAID", buyer: { username: "buyer_us" },
      pricingSummary: { deliveryCost: { value: "1.29", currency: "USD" } },
      fulfillmentStartInstructions: [{ shippingStep: {
        shippingServiceCode: "US_eBayStandardEnvelope",
        shipTo: { fullName: "Alex Doe", contactAddress: { addressLine1: "1 Main St", city: "Austin", stateOrProvince: "TX", postalCode: "78701", countryCode: "US" } },
      } }],
      lineItems: [{ lineItemId: "L1", sku: "OF-X", quantity: 1, lineItemCost: { value: "12.50", currency: "USD" } }],
    };
    expect(toChannelOrder(usOrder, "US")).toMatchObject({
      currency: "USD", shippingChargedCents: 129, shippingMode: "LETTER_TRACKED", countryCode: "US", addressLines: ["1 Main St", "78701 Austin", "TX"],
      lines: [{ unitPriceCents: 1250 }],
    });
    // Vu de France, la même adresse part à l'étranger.
    expect(toChannelOrder(usOrder, "FR")!.addressLines).toEqual(["1 Main St", "78701 Austin", "TX", "UNITED STATES"]);
    expect(toChannelOrder(usOrder)!.addressLines).toContain("UNITED STATES");
  });

  it("creates the selling policies of eBay.co.uk in English, in pounds, with the return periods of the site, shipping from the seller's country", async () => {
    const { client, find } = fakeEbay(({ method, url }) => {
      if (url.pathname === "/sell/account/v1/program/get_opted_in_programs") return { json: { programs: [{ programType: "SELLING_POLICY_MANAGEMENT" }] } };
      if (method === "GET" && url.pathname === "/sell/account/v1/payment_policy") return { json: { paymentPolicies: [{ paymentPolicyId: "P-OLD", name: "Dexlane – Paiement" }] } };
      if (method === "GET" && /_policy$/.test(url.pathname)) return { json: {} };
      if (method === "GET" && url.pathname === "/sell/inventory/v1/location") return { json: { locations: [] } };
      if (method === "POST" && url.pathname === "/sell/account/v1/fulfillment_policy") return { status: 201, json: { fulfillmentPolicyId: "F-GB" } };
      if (method === "POST" && url.pathname === "/sell/account/v1/return_policy") return { status: 201, json: { returnPolicyId: "R-GB" } };
      if (method === "POST" && url.pathname === "/sell/inventory/v1/location/DEXLANE") return { status: 204 };
      return undefined;
    });
    await connect(client);
    // Un vendeur installé en Irlande qui vend en livres sur eBay.co.uk.
    await setTestMarket(sql, "IE", "GBP");
    expect((await getEbaySettings(sql)).marketplaceId).toBe("EBAY_GB");
    expect(ebayPolicyNames("EBAY_GB")).toEqual({ fulfillment: "Dexlane – Shipping", payment: "Dexlane – Payment", returns: "Dexlane – Returns" });
    expect(ebayPolicyNames("EBAY_DE").fulfillment).toBe("Dexlane – Versand");

    const input = { shippingServiceCode: "UK_RoyalMailSecondClassStandard", shippingCostCents: 120, handlingDays: 1, postalCode: "D02 X285", city: "Dublin" };
    await expect(createEbayDefaults(sql, client, { ...input, returnDays: 14 }, ACTOR)).rejects.toMatchObject({ code: "INVALID_EBAY_SETTINGS", details: { reason: "RETURN_DAYS", returnDays: [30, 60] } });
    expect(find("POST", /_policy$/)).toHaveLength(0);

    await createEbayDefaults(sql, client, { ...input, returnDays: 30 }, ACTOR);
    // La règle de paiement créée avant #221, sous son nom français, est reprise.
    expect(await getEbaySettings(sql)).toMatchObject({ marketplaceId: "EBAY_GB", fulfillmentPolicyId: "F-GB", paymentPolicyId: "P-OLD", returnPolicyId: "R-GB", merchantLocationKey: "DEXLANE" });
    expect(find("POST", "/sell/account/v1/payment_policy")).toHaveLength(0);
    expect(find("POST", "/sell/account/v1/fulfillment_policy")[0]!.body).toMatchObject({
      name: "Dexlane – Shipping", marketplaceId: "EBAY_GB",
      shippingOptions: [{ shippingServices: [{ shippingServiceCode: "UK_RoyalMailSecondClassStandard", shippingCost: { value: "1.20", currency: "GBP" } }] }],
    });
    expect(find("POST", "/sell/account/v1/return_policy")[0]!.body).toMatchObject({ name: "Dexlane – Returns", marketplaceId: "EBAY_GB", returnPeriod: { value: 30, unit: "DAY" } });
    expect(find("POST", "/sell/inventory/v1/location/DEXLANE")[0]!.body).toMatchObject({ location: { address: { postalCode: "D02 X285", city: "Dublin", country: "IE" } } });
  });
});

describe("account set-up", () => {
  it("creates the missing selling policies and the shipping location, and keeps what was already chosen", async () => {
    const { client, find } = fakeEbay(({ method, url }) => {
      if (url.pathname === "/sell/account/v1/program/get_opted_in_programs") return { json: { programs: [] } };
      if (url.pathname === "/sell/account/v1/program/opt_in") return { json: {} };
      if (method === "GET" && /_policy$/.test(url.pathname)) return { json: {} };
      if (method === "GET" && url.pathname === "/sell/inventory/v1/location") return { json: { locations: [] } };
      if (method === "POST" && url.pathname === "/sell/account/v1/fulfillment_policy") return { status: 201, json: { fulfillmentPolicyId: "F-NEW" } };
      if (method === "POST" && url.pathname === "/sell/account/v1/return_policy") return { status: 201, json: { returnPolicyId: "R-NEW" } };
      if (method === "POST" && url.pathname === "/sell/inventory/v1/location/DEXLANE") return { status: 204 };
      return undefined;
    });
    await connect(client);
    await saveEbaySettings(sql, { paymentPolicyId: "P-MINE" }, ACTOR);
    await createEbayDefaults(sql, client, { shippingServiceCode: "FR_LaPosteLettreSuivie", shippingCostCents: 250, handlingDays: 2, returnDays: 30, postalCode: "69003", city: "Lyon" }, ACTOR);

    expect(await getEbaySettings(sql)).toMatchObject({ fulfillmentPolicyId: "F-NEW", paymentPolicyId: "P-MINE", returnPolicyId: "R-NEW", merchantLocationKey: "DEXLANE" });
    expect(find("POST", "/sell/account/v1/program/opt_in")[0]!.body).toEqual({ programType: "SELLING_POLICY_MANAGEMENT" });
    expect(find("POST", "/sell/account/v1/payment_policy")).toHaveLength(0);
    expect(find("POST", "/sell/account/v1/fulfillment_policy")[0]!.body).toMatchObject({
      marketplaceId: "EBAY_FR", handlingTime: { value: 2, unit: "DAY" },
      shippingOptions: [{ optionType: "DOMESTIC", shippingServices: [{ shippingServiceCode: "FR_LaPosteLettreSuivie", shippingCost: { value: "2.50", currency: "EUR" } }] }],
    });
    expect(find("POST", "/sell/inventory/v1/location/DEXLANE")[0]!.body).toMatchObject({ location: { address: { postalCode: "69003", city: "Lyon", country: "FR" } } });
  });

  it("forgets the policies when the eBay site changes (they belong to a site)", async () => {
    await saveEbaySettings(sql, { fulfillmentPolicyId: "F1", paymentPolicyId: "P1", returnPolicyId: "R1", merchantLocationKey: "DEXLANE" }, ACTOR);
    expect(await saveEbaySettings(sql, { marketplaceId: "EBAY_DE" }, ACTOR)).toMatchObject({
      marketplaceId: "EBAY_DE", fulfillmentPolicyId: null, paymentPolicyId: null, returnPolicyId: null, merchantLocationKey: "DEXLANE",
    });
  });

  it("reads the domestic shipping services from the Trading API answer", () => {
    const xml = `<GeteBayDetailsResponse><Ack>Success</Ack>
      <ShippingServiceDetails><Description>Lettre suivie</Description><ShippingService>FR_LaPosteLettreSuivie</ShippingService><ValidForSellingFlow>true</ValidForSellingFlow><ShippingCategory>STANDARD</ShippingCategory></ShippingServiceDetails>
      <ShippingServiceDetails><Description>Colissimo International</Description><InternationalService>true</InternationalService><ShippingService>FR_ColissimoInternational</ShippingService><ValidForSellingFlow>true</ValidForSellingFlow></ShippingServiceDetails>
      <ShippingServiceDetails><Description>Ancien service</Description><ShippingService>FR_Old</ShippingService><ValidForSellingFlow>false</ValidForSellingFlow></ShippingServiceDetails>
      <ShippingServiceDetails><Description>Colissimo &amp; suivi</Description><ShippingService>FR_ColiposteColissimo</ShippingService><ValidForSellingFlow>true</ValidForSellingFlow></ShippingServiceDetails>
    </GeteBayDetailsResponse>`;
    expect(parseShippingServices(xml)).toEqual([
      { code: "FR_ColiposteColissimo", description: "Colissimo & suivi", category: null },
      { code: "FR_LaPosteLettreSuivie", description: "Lettre suivie", category: "STANDARD" },
    ]);
  });
});

describe("listing content", () => {
  it("leaves out a value eBay does not offer when only its values are allowed", () => {
    const aspects: CategoryAspect[] = [
      { name: "Langue", required: false, selectionOnly: true, maxLength: null, values: ["Anglais", "Français"] },
      { name: "Finition", required: false, selectionOnly: true, maxLength: null, values: ["Holo"] },
    ];
    expect(buildAspects(aspects, { name: "Pikachu", number: "58/102", set: "Set de Base", language: "ja", rarity: "", finish: "reverse" }, "EBAY_FR")).toEqual({});
  });

  it("turns the plain-text description into simple HTML", () => {
    expect(descriptionHtml("Dracaufeu <holo>\nNM\n\nEnvoi soigné")).toBe("<p>Dracaufeu &lt;holo&gt;<br>NM</p><p>Envoi soigné</p>");
    expect(descriptionHtml("Dracaufeu", "Annonce créée avec Dexlane")).toBe('<p>Dracaufeu</p><p style="font-size:12px;color:#767676">Annonce créée avec Dexlane</p>');
  });
});

describe("graded cards", () => {
  it("lists a graded card as graded, with its grader, grade and certificate number", () => {
    expect(ebayCondition({ condition: "NM", details: { name: "Dracaufeu", number: "4/102", set: "Set de Base", language: "fr", rarity: "", finish: "holo", grader: "PSA", grade: "9.5", certNumber: "12345678" } }))
      .toEqual({
        condition: "LIKE_NEW",
        conditionDescriptors: [{ name: "27501", values: ["275010"] }, { name: "27502", values: ["275021"] }, { name: "27503", additionalInfo: "12345678" }],
      });
    // Une société inconnue d'eBay passe en « Autre » ; une note impossible est refusée plutôt qu'inventée.
    expect(ebayCondition({ condition: "NM", details: { name: "x", number: "1", set: "s", language: "fr", rarity: "", finish: "normal", grader: "Autre", grade: "10" } }).conditionDescriptors[0])
      .toEqual({ name: "27501", values: ["2750123"] });
    expect(() => ebayCondition({ condition: "NM", details: { name: "x", number: "1", set: "s", language: "fr", rarity: "", finish: "normal", grader: "PSA", grade: "11" } })).toThrow(/note de gradation/);
    // Non gradée : l'état de la carte.
    expect(ebayCondition({ condition: "EX" })).toEqual({ condition: "USED_VERY_GOOD", conditionDescriptors: [{ name: "40001", values: ["400011"] }] });
  });
});

describe("review request (#201)", () => {
  const SOLD: EbayOrder = {
    orderId: "27-11111-22222", creationDate: "2026-11-20T10:00:00.000Z", orderPaymentStatus: "PAID", buyer: { username: "buyer_camille" },
    lineItems: [
      { lineItemId: "L0", legacyItemId: "110000000999", quantity: 1 },
      { lineItemId: "L1", legacyItemId: "110000000001", sku: "OF-X", quantity: 1, lineItemCost: { value: "12.50" } },
    ],
  };
  const ACK = (ack: string, errors = "") =>
    `<?xml version="1.0" encoding="UTF-8"?><AddMemberMessageAAQToPartnerResponse xmlns="urn:ebay:apis:eBLBaseComponents"><Ack>${ack}</Ack>${errors}</AddMemberMessageAAQToPartnerResponse>`;

  /** Une commande importée du canal, remise et livrée. */
  async function deliveredOrder(externalId: string) {
    const o = await offer(1);
    const { orderId } = await ingestChannelOrder(sql, "ebay", {
      externalId, orderedAt: new Date(), buyerName: "Camille Martin", buyerUsername: "buyer_camille", shippingChargedCents: 0,
      shippingMode: "LETTER_TRACKED", lines: [{ externalLineId: "L1", offerSku: o.sku, qty: 1, unitPriceCents: 1250 }],
    }, ACTOR);
    await sql`
      update shipments set status = 'DELIVERED', tracking = '6A12345678901', handover_confirmed_at = now() - interval '4 days', delivered_at = now() - interval '2 days'
       where order_id = ${orderId}`;
    return orderId;
  }
  const requestedAt = async (orderId: string) => (await sql<{ at: Date | null }[]>`select review_requested_at as at from shipments where order_id = ${orderId}`)[0]!.at;

  it("writes to the buyer through eBay, about the item sold, then notes the request once", async () => {
    const { client, find } = fakeEbay(({ method, url }) => {
      if (method === "GET" && url.pathname === `/sell/fulfillment/v1/order/${SOLD.orderId}`) return { json: SOLD };
      if (url.pathname === "/ws/api.dll") return { text: ACK("Success") };
      return undefined;
    });
    await connect(client);
    const live = { ebay: ebayAdapter(sql, client) };
    const orderId = await deliveredOrder(SOLD.orderId);

    const message = "Bonjour Camille,\n\nLes cartes <holo> & le reste vous plaisent ?\n";
    expect(await sendReviewRequest(sql, live, { orderId, subject: "Un petit avis ?", message, actor: ACTOR })).toEqual({ simulated: false });
    const [trading] = find("POST", "/ws/api.dll");
    expect(trading!.headers.get("x-ebay-api-call-name")).toBe("AddMemberMessageAAQToPartner");
    expect(trading!.headers.get("x-ebay-api-siteid")).toBe("71"); // eBay.fr
    expect(trading!.headers.get("x-ebay-api-iaf-token")).toBe("access-1");
    expect(trading!.body).toContain(
      "<ItemID>110000000001</ItemID><MemberMessage><Body>Bonjour Camille,\n\nLes cartes &lt;holo&gt; &amp; le reste vous plaisent ?</Body>"
      + "<EmailCopyToSender>true</EmailCopyToSender><QuestionType>CustomizedSubject</QuestionType><RecipientID>buyer_camille</RecipientID>"
      + "<Subject>Un petit avis ?</Subject></MemberMessage>");
    expect(await requestedAt(orderId)).toBeInstanceOf(Date);

    // Jamais deux fois : la demande est notée, eBay n'est plus appelé.
    await expect(sendReviewRequest(sql, live, { orderId, subject: "x", message, actor: ACTOR })).rejects.toMatchObject({ code: "REVIEW_ALREADY_REQUESTED" });
    expect(find("POST", "/ws/api.dll")).toHaveLength(1);
  });

  it("reports eBay's refusal in its own words, and notes nothing", async () => {
    const refusal = "<Errors><ShortMessage>Too late.</ShortMessage><LongMessage>Vous ne pouvez plus contacter ce membre au sujet de cet objet &apos;vendu&apos;.</LongMessage>"
      + "<ErrorCode>21919</ErrorCode><SeverityCode>Error</SeverityCode></Errors>";
    const { client } = fakeEbay(({ method, url }) => {
      if (method === "GET" && url.pathname === `/sell/fulfillment/v1/order/${SOLD.orderId}`) return { json: SOLD };
      if (url.pathname === "/ws/api.dll") return { text: ACK("Failure", refusal) };
      return undefined;
    });
    await connect(client);
    const live = { ebay: ebayAdapter(sql, client) };
    const orderId = await deliveredOrder(SOLD.orderId);
    await expect(sendReviewRequest(sql, live, { orderId, subject: "Avis", message: "Merci !", actor: ACTOR })).rejects.toMatchObject({
      code: "EBAY_REJECTED", message: "eBay : Vous ne pouvez plus contacter ce membre au sujet de cet objet 'vendu'. (erreur 21919)",
      details: { detail: "Vous ne pouvez plus contacter ce membre au sujet de cet objet 'vendu'.", codes: ["21919"] },
    });
    expect(await requestedAt(orderId)).toBeNull();
  });

  it("sends nothing for a simulated order, refuses a direct sale, an undelivered sale and a message too long", async () => {
    const { client, calls } = fakeEbay();
    const live = { ebay: ebayAdapter(sql, client) };
    const simulated = await deliveredOrder("SIM-000001");
    expect(await sendReviewRequest(sql, live, { orderId: simulated, subject: "Avis", message: "Merci !", actor: ACTOR })).toEqual({ simulated: true });
    expect(calls).toHaveLength(0);
    expect(await requestedAt(simulated)).toBeInstanceOf(Date);

    const [direct] = await sql<{ id: string }[]>`
      insert into orders (channel, external_id, payment_status, gross_cents, currency, ordered_at) values ('direct', 'D-1', 'PAID', 100, 'EUR', now()) returning id`;
    await expect(sendReviewRequest(sql, live, { orderId: direct!.id, subject: "Avis", message: "Merci !", actor: ACTOR })).rejects.toMatchObject({ code: "REVIEW_NOT_SENDABLE" });

    const undelivered = await deliveredOrder("SIM-000002");
    await sql`update shipments set status = 'IN_TRANSIT', delivered_at = null where order_id = ${undelivered}`;
    await expect(sendReviewRequest(sql, live, { orderId: undelivered, subject: "Avis", message: "Merci !", actor: ACTOR })).rejects.toMatchObject({ code: "NOT_DELIVERED" });
    await expect(sendReviewRequest(sql, live, { orderId: undelivered, subject: "Avis", message: "a".repeat(2001), actor: ACTOR })).rejects.toMatchObject({ code: "REVIEW_MESSAGE_TOO_LONG" });
    expect(await requestedAt(undelivered)).toBeNull();
  });

  it("needs the buyer and an item sold in eBay's answer", () => {
    expect(() => buyerMessageXml({ ...SOLD, buyer: {} }, { subject: "s", body: "b" })).toThrow(/acheteur/);
    expect(() => buyerMessageXml({ ...SOLD, lineItems: [{ lineItemId: "L1", quantity: 1 }] }, { subject: "s", body: "b" })).toThrow(/annonce vendue/);
  });
});

describe("seller profile (#283)", () => {
  // Compte et boutique fictifs. Les réponses portent aussi ce qu'eBay renvoie de privé (e-mail, nom, adresse) : rien de
  // cela ne doit être gardé.
  const IDENTITY = {
    userId: "u-0001", username: "cartes-de-sam", accountType: "BUSINESS", registrationMarketplaceId: "EBAY_FR",
    businessAccount: {
      name: "Cartes de Sam SARL", email: "contact@cartes-de-sam.example", primaryContact: { firstName: "Sam", lastName: "Exemple" },
      address: { addressLine1: "1 rue de l'Exemple", city: "Lyon", postalCode: "69000", country: "FR" },
    },
  };
  const userXml = (seller: string, user = "<FeedbackScore>1234</FeedbackScore><PositiveFeedbackPercent>99.8</PositiveFeedbackPercent>") =>
    `<?xml version="1.0" encoding="UTF-8"?><GetUserResponse xmlns="urn:ebay:apis:eBLBaseComponents"><Ack>Success</Ack><User>`
    + `<Email>contact@cartes-de-sam.example</Email>${user}`
    + "<RegistrationAddress><Name>Sam Exemple</Name><Street>1 rue de l'Exemple</Street><CityName>Lyon</CityName></RegistrationAddress>"
    + "<RegistrationDate>2015-03-14T09:26:53.000Z</RegistrationDate><Site>France</Site><UserID>cartes-de-sam</UserID>"
    + `<SellerInfo>${seller}</SellerInfo></User></GetUserResponse>`;
  const WITH_STORE = "<StoreOwner>true</StoreOwner><StoreURL>http://www.ebay.fr/str/cartesdesam</StoreURL><SellerBusinessType>Commercial</SellerBusinessType>";
  const STORE_XML = '<?xml version="1.0" encoding="UTF-8"?><GetStoreResponse xmlns="urn:ebay:apis:eBLBaseComponents"><Ack>Success</Ack><Store>'
    + "<CustomCategories><CustomCategory><CategoryID>1</CategoryID><Name>Autres</Name><Order>1</Order></CustomCategory></CustomCategories>"
    + "<Name>Les Cartes de Sam &amp; Cie</Name><URLPath>cartesdesam</URLPath><URL>https://www.ebay.fr/str/cartesdesam</URL>"
    + "<SubscriptionLevel>Basic</SubscriptionLevel><Description>Cartes Pokémon à l&apos;unité.&lt;br&gt;\n   Envoi soigné.</Description>"
    + "<Logo><URL>http://i.ebayimg.com/images/g/demo/s-l140.png</URL></Logo></Store></GetStoreResponse>";
  const FAILURE = '<?xml version="1.0" encoding="UTF-8"?><GetStoreResponse xmlns="urn:ebay:apis:eBLBaseComponents"><Ack>Failure</Ack>'
    + "<Errors><ShortMessage>Internal error.</ShortMessage><ErrorCode>10007</ErrorCode><SeverityCode>Error</SeverityCode></Errors></GetStoreResponse>";

  /** Faux eBay dont chaque lecture du profil se règle : une réponse, ou `null` pour une panne. */
  function profileEbay(answers: { identity?: unknown; user?: string | null; store?: string | null }) {
    const state = { identity: IDENTITY as unknown, user: userXml(WITH_STORE) as string | null, store: STORE_XML as string | null, ...answers };
    const ebay = fakeEbay(({ url, headers }) => {
      if (url.pathname === "/commerce/identity/v1/user/") return state.identity ? { json: state.identity } : { status: 503, json: {} };
      if (url.pathname !== "/ws/api.dll") return undefined;
      const answer = headers.get("x-ebay-api-call-name") === "GetUser" ? state.user : state.store;
      return answer ? { text: answer } : { status: 503, text: "" };
    });
    const trading = (name: string) => ebay.find("POST", "/ws/api.dll").filter((c) => c.headers.get("x-ebay-api-call-name") === name);
    return { ...ebay, state, trading };
  }
  const COMPLETE = {
    username: "cartes-de-sam", accountType: "BUSINESS", businessName: "Cartes de Sam SARL", registrationMarketplaceId: "EBAY_FR",
    feedbackScore: 1234, positiveFeedbackPercent: 99.8, registeredAt: "2015-03-14T09:26:53.000Z",
    store: {
      name: "Les Cartes de Sam & Cie", url: "https://www.ebay.fr/str/cartesdesam", logoUrl: "https://i.ebayimg.com/images/g/demo/s-l140.png",
      description: "Cartes Pokémon à l'unité. Envoi soigné.",
    },
    missing: [],
  };

  it("reads the account, the feedback and the store with the seller's token, and keeps nothing private", async () => {
    const { client, find, trading } = profileEbay({});
    expect(await refreshEbayProfile(sql, client, "EBAY_FR")).toEqual({ profile: null, refreshed: false });
    await connect(client);
    // Connecté, pas encore relevé : pas de profil.
    expect(await getEbayProfile(sql, client, "EBAY_FR")).toBeNull();

    expect(await refreshEbayProfile(sql, client, "EBAY_FR")).toEqual({ profile: COMPLETE, refreshed: true });
    const identity = find("GET", "/commerce/identity/v1/user/").at(-1)!;
    expect([identity.url.origin, identity.headers.get("authorization")]).toEqual(["https://apiz.sandbox.ebay.com", "Bearer access-1"]);
    const [user] = trading("GetUser");
    expect([user!.headers.get("x-ebay-api-siteid"), user!.headers.get("x-ebay-api-iaf-token")]).toEqual(["71", "access-1"]);
    // Sans UserID : l'utilisateur du jeton.
    expect(user!.body).not.toContain("UserID");
    expect(trading("GetStore")).toHaveLength(1);

    const view = await getEbayProfile(sql, client, "EBAY_FR");
    expect(view).toMatchObject({ ...COMPLETE, url: "https://www.ebay.fr/str/cartesdesam" });
    expect(view!.fetchedAt).toBeInstanceOf(Date);
    const [row] = await sql<{ profile: unknown }[]>`select profile from channel_accounts`;
    expect(JSON.stringify(row!.profile)).not.toMatch(/example|Exemple|Lyon|rue/);
  });

  it("shows a seller without a store by the member page of the site, and does not ask for a store", async () => {
    const { client, trading } = profileEbay({ identity: { username: "sam_cartes", accountType: "INDIVIDUAL", registrationMarketplaceId: "EBAY_DE" }, user: userXml("<StoreOwner>false</StoreOwner>") });
    await connect(client);
    await sql`update channel_accounts set username = 'ancien_pseudo'`;
    const { profile } = await refreshEbayProfile(sql, client, "EBAY_FR");
    expect(profile).toEqual({ ...COMPLETE, username: "sam_cartes", accountType: "INDIVIDUAL", businessName: null, registrationMarketplaceId: "EBAY_DE", store: null });
    expect(trading("GetStore")).toHaveLength(0);
    // Le bac à sable n'a qu'une adresse ; en production, celle du site où le compte vend.
    expect((await getEbayProfile(sql, client, "EBAY_FR"))!.url).toBe("https://sandbox.ebay.com/usr/sam_cartes");
    const production = new EbayClient(sql, { ...CONFIG, environment: "production" }, fetch);
    expect(ebayMemberUrl(production, "EBAY_DE", "sam cartes")).toBe("https://www.ebay.de/usr/sam%20cartes");
    // Le pseudo du compte suit celui d'eBay.
    expect(await client.account()).toMatchObject({ username: "sam_cartes" });
  });

  it("keeps what the other calls answered when one fails, and the previous reading of the one that failed", async () => {
    const { client, state } = profileEbay({ store: FAILURE });
    await connect(client);
    // La boutique ne répond pas, jamais lue : son adresse seule, donnée par GetUser.
    expect((await refreshEbayProfile(sql, client, "EBAY_FR")).profile).toEqual({
      ...COMPLETE, store: { name: null, url: "https://www.ebay.fr/str/cartesdesam", logoUrl: null, description: null }, missing: ["store"],
    });
    state.store = STORE_XML;
    expect((await refreshEbayProfile(sql, client, "EBAY_FR")).profile).toEqual(COMPLETE);

    // GetUser en panne : les évaluations et la boutique du relevé précédent restent, le reste est relu.
    state.user = null;
    state.identity = { ...IDENTITY, accountType: "INDIVIDUAL", businessAccount: undefined };
    expect(await refreshEbayProfile(sql, client, "EBAY_FR")).toEqual({
      profile: { ...COMPLETE, accountType: "INDIVIDUAL", businessName: null, missing: ["user"] }, refreshed: true,
    });
    // L'identité en panne : le type de compte reste, les évaluations sont relues.
    state.identity = null;
    state.user = userXml(WITH_STORE, "<FeedbackScore>1240</FeedbackScore><PositiveFeedbackPercent>100.0</PositiveFeedbackPercent>");
    state.store = null;
    expect((await refreshEbayProfile(sql, client, "EBAY_FR")).profile).toEqual({
      ...COMPLETE, accountType: "INDIVIDUAL", businessName: null, feedbackScore: 1240, positiveFeedbackPercent: 100, missing: ["identity", "store"],
    });

    // Rien ne répond : le profil gardé ne bouge pas, et rien n'est levé.
    const before = await getEbayProfile(sql, client, "EBAY_FR");
    state.user = null;
    expect(await refreshEbayProfile(sql, client, "EBAY_FR")).toMatchObject({ refreshed: false, profile: { feedbackScore: 1240 } });
    expect(await getEbayProfile(sql, client, "EBAY_FR")).toEqual(before);
  });

  it("reads nothing once the connection is lost, and forgets the profile at the next connection", async () => {
    let refuse = false;
    const { client, find } = fakeEbay(({ url, body, headers }) => {
      if (url.pathname === "/identity/v1/oauth2/token" && refuse && new URLSearchParams(body as string).get("grant_type") === "refresh_token") return { status: 400, json: { error: "invalid_grant" } };
      if (url.pathname === "/commerce/identity/v1/user/") return { json: IDENTITY };
      if (url.pathname === "/ws/api.dll") return { text: headers.get("x-ebay-api-call-name") === "GetUser" ? userXml(WITH_STORE) : STORE_XML };
      return undefined;
    });
    await connect(client);
    expect((await refreshEbayProfile(sql, client, "EBAY_FR")).refreshed).toBe(true);
    const lost: string[] = [];
    client.onConnectionLost = async (cause) => void lost.push(cause);
    refuse = true;
    await sql`update channel_accounts set access_expires_at = now() - interval '1 minute'`;
    const calls = find("POST", "/ws/api.dll").length;
    expect(await refreshEbayProfile(sql, client, "EBAY_FR")).toMatchObject({ refreshed: false, profile: { username: "cartes-de-sam" } });
    // Un seul essai de renouvellement, aucune lecture.
    expect(lost).toEqual(["revoked"]);
    expect(find("POST", "/ws/api.dll")).toHaveLength(calls);

    // Reconnexion (peut-être un autre compte eBay) : le profil d'avant n'est plus montré.
    refuse = false;
    await connect(client);
    expect(await getEbayProfile(sql, client, "EBAY_FR")).toBeNull();
  });

  it("reads eBay's answers leniently", () => {
    expect(parseIdentityUser(null)).toEqual({ username: null, accountType: null, businessName: null, registrationMarketplaceId: null });
    expect(parseIdentityUser({ username: " sam ", accountType: "PARTNER" })).toMatchObject({ username: "sam", accountType: null });
    expect(parseTradingUser("<GetUserResponse><Ack>Success</Ack></GetUserResponse>")).toEqual({
      username: null, feedbackScore: null, positiveFeedbackPercent: null, registeredAt: null, storeOwner: false, storeUrl: null,
    });
    expect(parseStore("<GetStoreResponse><Ack>Success</Ack></GetStoreResponse>")).toBeNull();
    // Une adresse qui n'est pas du web n'est pas gardée ; une description longue est coupée.
    const store = parseStore(`<Store><Name>Sam</Name><URL>javascript:alert(1)</URL><Logo><URL>data:image/png;base64,AAAA</URL></Logo><Description>${"a".repeat(400)}</Description></Store>`);
    expect(store).toMatchObject({ name: "Sam", url: null, logoUrl: null });
    expect(store!.description).toHaveLength(300);
  });
});

describe("order marked shipped on eBay (#311)", () => {
  const ORDER_ID = "27-33333-44444";
  const ORDER_PATH = `/sell/fulfillment/v1/order/${ORDER_ID}`;

  async function handedOver(externalId: string, opts: { mode?: "LETTER_TRACKED" | "LETTER_UNTRACKED" | "PARCEL_TRACKED"; tracking?: string | null; carrier?: string | null; at?: string } = {}) {
    const o = await offer(2);
    const { orderId } = await ingestChannelOrder(sql, "ebay", {
      externalId, orderedAt: new Date(), buyerName: "Camille Martin", shippingChargedCents: 0, shippingMode: opts.mode ?? "LETTER_TRACKED",
      lines: [{ externalLineId: "L1", offerSku: o.sku, qty: 2, unitPriceCents: 1250 }],
    }, ACTOR);
    await sql`
      update shipments set status = 'HANDED_OVER', tracking = ${opts.tracking === undefined ? "6A12345678901" : opts.tracking},
             carrier = ${opts.carrier === undefined ? "LA_POSTE" : opts.carrier}, handover_confirmed_at = ${opts.at ?? "2026-12-09T09:30:00Z"}
       where order_id = ${orderId}`;
    return orderId;
  }
  const notifyState = async (orderId: string) => (await sql<{ notifiedAt: Date | null; attempts: number; error: string | null }[]>`
    select channel_notified_at as notified_at, channel_notify_attempts as attempts, channel_notify_error as error from shipments where order_id = ${orderId}`)[0]!;

  it("maps Dexlane carriers to eBay carrier codes", () => {
    expect(ebayCarrierCode("LA_POSTE", "LETTER_TRACKED")).toBe("LAPOSTE");
    expect(ebayCarrierCode("LA_POSTE", "PARCEL_TRACKED")).toBe("Colissimo");
    expect(ebayCarrierCode("MONDIAL_RELAY", "PARCEL_TRACKED")).toBe("MondialRelay");
    expect(ebayCarrierCode("EVRI", "PARCEL_TRACKED")).toBe("Hermes");
    expect(ebayCarrierCode("DEUTSCHE_POST", "LETTER_TRACKED")).toBe("DeutschePost");
    expect(ebayCarrierCode("DEUTSCHE_POST", "PARCEL_TRACKED")).toBe("DHL");
    expect(ebayCarrierCode("CANADA_POST", "PARCEL_TRACKED")).toBe("Other");
    expect(ebayCarrierCode(null, "LETTER_TRACKED")).toBe("Other");
    for (const c of ["USPS", "UPS", "FEDEX", "ROYAL_MAIL", "DHL", "AUSTRALIA_POST", "OTHER"] as const) expect(ebayCarrierCode(c, "PARCEL_TRACKED")).toMatch(/^[A-Za-z]+$/);
  });

  it("sends the tracking with its carrier, and an untracked letter without either", () => {
    const base = { orderExternalId: ORDER_ID, lines: [{ externalLineId: "L1", qty: 2 }], shippedAt: new Date("2026-12-09T09:30:00Z") };
    expect(shippingFulfillmentBody({ ...base, mode: "LETTER_TRACKED", carrier: "LA_POSTE", tracking: "6a 1234-5678 901" })).toEqual({
      lineItems: [{ lineItemId: "L1", quantity: 2 }], shippedDate: "2026-12-09T09:30:00.000Z", shippingCarrierCode: "LAPOSTE", trackingNumber: "6A12345678901",
    });
    expect(shippingFulfillmentBody({ ...base, mode: "LETTER_UNTRACKED", carrier: null, tracking: null })).toEqual({
      lineItems: [{ lineItemId: "L1", quantity: 2 }], shippedDate: "2026-12-09T09:30:00.000Z",
    });
  });

  it("marks the order shipped on eBay once handed over, and never twice", async () => {
    const { client, find } = fakeEbay(({ method, url }) => {
      if (method === "GET" && url.pathname === ORDER_PATH) return { json: { orderId: ORDER_ID, orderFulfillmentStatus: "NOT_STARTED" } };
      if (method === "POST" && url.pathname === `${ORDER_PATH}/shipping_fulfillment`) return { status: 201, json: {} };
      return undefined;
    });
    await connect(client);
    const live = { ebay: ebayAdapter(sql, client) };
    await sql`insert into channel_settings (channel, mode) values ('ebay', 'LIVE') on conflict (account_id, channel) do update set mode = 'LIVE'`;
    const orderId = await handedOver(ORDER_ID);

    expect(await notifyShipments(sql, live, { orderId })).toEqual({ notified: 1, errors: 0 });
    const [post] = find("POST", `${ORDER_PATH}/shipping_fulfillment`);
    expect(post!.body).toEqual({
      lineItems: [{ lineItemId: "L1", quantity: 2 }], shippedDate: "2026-12-09T09:30:00.000Z", shippingCarrierCode: "LAPOSTE", trackingNumber: "6A12345678901",
    });
    expect((await notifyState(orderId)).notifiedAt).toBeInstanceOf(Date);
    // La synchronisation suivante n'y revient pas.
    expect(await notifyShipments(sql, live)).toEqual({ notified: 0, errors: 0 });
    expect(find("POST", `${ORDER_PATH}/shipping_fulfillment`)).toHaveLength(1);
  });

  it("leaves an order already shipped on eBay as it is", async () => {
    const { client, find } = fakeEbay(({ method, url }) => {
      if (method === "GET" && url.pathname === ORDER_PATH) return { json: { orderId: ORDER_ID, orderFulfillmentStatus: "FULFILLED" } };
      return undefined;
    });
    await connect(client);
    const live = { ebay: ebayAdapter(sql, client) };
    await sql`insert into channel_settings (channel, mode) values ('ebay', 'LIVE') on conflict (account_id, channel) do update set mode = 'LIVE'`;
    const orderId = await handedOver(ORDER_ID);
    expect(await notifyShipments(sql, live)).toEqual({ notified: 1, errors: 0 });
    expect(find("POST", /shipping_fulfillment$/)).toHaveLength(0);
    expect((await notifyState(orderId)).notifiedAt).toBeInstanceOf(Date);
  });

  it("keeps eBay's refusal on the shipment and retries at the next sync", async () => {
    let down = true;
    const { client, find } = fakeEbay(({ method, url }) => {
      if (method === "GET" && url.pathname === ORDER_PATH) return { json: { orderId: ORDER_ID, orderFulfillmentStatus: "NOT_STARTED" } };
      if (method === "POST" && url.pathname === `${ORDER_PATH}/shipping_fulfillment`) {
        return down ? { status: 400, json: { errors: [{ errorId: 32300, message: "Invalid shipment tracking number or carrier" }] } } : { status: 201, json: {} };
      }
      return undefined;
    });
    await connect(client);
    const live = { ebay: ebayAdapter(sql, client) };
    await sql`insert into channel_settings (channel, mode) values ('ebay', 'LIVE') on conflict (account_id, channel) do update set mode = 'LIVE'`;
    const orderId = await handedOver(ORDER_ID, { mode: "PARCEL_TRACKED", carrier: "MONDIAL_RELAY", tracking: "123456789012" });

    expect(await notifyShipments(sql, live)).toEqual({ notified: 0, errors: 1 });
    expect(await notifyState(orderId)).toMatchObject({ notifiedAt: null, attempts: 1, error: expect.stringMatching(/32300/) });
    expect((await getOrderDetail(sql, orderId)).shipment).toMatchObject({ channelNotifiedAt: null, channelNotifyError: expect.stringMatching(/tracking/) });

    down = false;
    const result = await syncChannels(sql, live, ACTOR);
    expect(result.shipped).toBe(1);
    expect(await notifyState(orderId)).toMatchObject({ error: null });
    expect(find("POST", `${ORDER_PATH}/shipping_fulfillment`).at(-1)!.body).toMatchObject({ shippingCarrierCode: "MondialRelay", trackingNumber: "123456789012" });
  });

  it("tells eBay nothing for a simulated order, a channel switched off, or after too many refusals", async () => {
    const { client, find } = fakeEbay();
    await connect(client);
    const live = { ebay: ebayAdapter(sql, client) };
    await sql`insert into channel_settings (channel, mode) values ('ebay', 'LIVE') on conflict (account_id, channel) do update set mode = 'LIVE'`;
    await handedOver("SIM-000001");
    const given = await handedOver("27-55555-66666");
    await sql`update shipments set channel_notify_attempts = ${NOTIFY_MAX_ATTEMPTS} where order_id = ${given}`;
    expect(await notifyShipments(sql, live)).toEqual({ notified: 0, errors: 0 });
    await sql`update shipments set channel_notify_attempts = 0 where order_id = ${given}`;
    await sql`update channel_settings set mode = 'OFF' where channel = 'ebay'`;
    expect(await notifyShipments(sql, live)).toEqual({ notified: 0, errors: 0 });
    expect(find("GET", /\/sell\/fulfillment\//)).toHaveLength(0);
  });
});

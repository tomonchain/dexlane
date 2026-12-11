import { beforeEach, describe, expect, it } from "vitest";
import { syncSet, type TcgdexClient } from "@dexlane/catalog";
import { OWNER_ACCOUNT_ID } from "@dexlane/db";
import { setTestTimezone, testDatabaseUrl, useTestDb } from "@dexlane/db/testing";
import { RecognitionError, type CardReadingRaw, type CardRecognizer } from "@dexlane/scan";
import { card, fakeClient } from "../../../packages/catalog/test/fixtures";
import { DomainError, UNLIMITED, type Entitlements, type Feature } from "@dexlane/shared";
import { EbayClient, type EntitlementsSource } from "@dexlane/listings";
import type { RatesSource } from "@dexlane/pricing";
import { createApp } from "../src/app";
import type { Mail } from "../src/mailer";
import { createMemoryPhotoStore } from "../src/photos";

const sql = useTestDb("api");
const TOKEN = "test-token-0123456789abcdef";

/*
 * Limites des comptes (#140) : le cœur ne connaît pas de forfaits, l'édition les donne. Ces tests branchent une source
 * qui reproduit des forfaits types, un par compte (`testPlans`), pour vérifier quotas, packs et verrous.
 */
const PACK = { cards: 500, scans: 500, priceCents: 1000 };
const ALL = ["ebay", "bulk", "sync", "suggestions", "team", "support"] as Feature[];
const TEST_PLANS: Record<string, Entitlements> = {
  decouverte: { plan: { id: "decouverte", name: "Découverte" }, cardsPerMonth: 20, scansPerMonth: 50, features: ["ebay"], coverOverage: false, pack: PACK },
  solo: { plan: { id: "solo", name: "Solo" }, cardsPerMonth: 150, scansPerMonth: 300, features: ["ebay", "bulk", "sync"], coverOverage: true, pack: PACK },
  pro: { plan: { id: "pro", name: "Pro" }, cardsPerMonth: 750, scansPerMonth: 1500, features: ["ebay", "bulk", "sync", "suggestions"], coverOverage: true, pack: PACK },
  boutique: { plan: { id: "boutique", name: "Boutique" }, cardsPerMonth: 3000, scansPerMonth: 6000, features: ALL, coverOverage: true, pack: PACK },
};
/** Le forfait type de chaque compte ; un compte absent est en « decouverte », le compte d'installation sans limite. */
const testPlans = new Map<string, string>();
const testLimits: EntitlementsSource = {
  forAccount: async (db) => {
    const [row] = await db<{ id: string }[]>`select current_account_id() as id`;
    if (!row?.id || row.id === OWNER_ACCOUNT_ID) return UNLIMITED;
    return TEST_PLANS[testPlans.get(row.id) ?? "decouverte"]!;
  },
  planWith: async (_db, feature) => Object.values(TEST_PLANS).find((p) => p.features.includes(feature))?.plan ?? null,
};
/** Ajoute un pack au compte pour le mois en cours, comme le ferait l'édition. */
const addPack = (accountId: string, month: string) =>
  sql`insert into quota_packs (account_id, month, cards, scans, price_cents, actor) values (${accountId}, ${month}, ${PACK.cards}, ${PACK.scans}, ${PACK.priceCents}, 'test')`;

const reading: CardReadingRaw = {
  card_detected: true, name: "Fouinar", collector_number: "136/189", set_code: "DAA", language: "fr",
  finish_hint: "reverse", first_edition_stamp: false, name_legibility: "clear", number_legibility: "clear", notes: null,
};
let recognize: CardRecognizer["recognize"];
const errors: unknown[] = [];
let tcgdex: TcgdexClient;
/** Taux de change relevés par les tests (#220) : jamais ceux de la Banque centrale européenne. */
let rates: RatesSource;
const app = createApp({
  sql, token: TOKEN, entitlements: testLimits, recognizer: () => ({ recognize: (image) => recognize(image) }), tcgdex: () => tcgdex, photos: createMemoryPhotoStore(),
  rates: () => rates(), onError: (e) => errors.push(e),
});

beforeEach(async () => {
  errors.length = 0;
  rates = async () => ({ day: "2026-12-03", rates: { USD: 1.25, GBP: 0.8 } });
  recognize = async () => ({
    reading, model: "claude-opus-5-5", servedBy: "claude-opus-5-5",
    usage: { inputTokens: 1000, outputTokens: 200, costUsd: 0.008 }, latencyMs: 900,
  });
  const client = fakeClient(["swsh3-136", "base1-4"].map(card));
  tcgdex = fakeClient(["swsh3-136", "base1-4", "sv03.5-151"].map(card), {
    listSets: async () => [{ id: "swsh3", name: "Ténèbres Embrasées" }, { id: "sv03.5", name: "151", cardCount: { official: 165, total: 207 } }],
  });
  await syncSet(sql, client, "fr", "swsh3");
  await syncSet(sql, client, "fr", "base1");
});

let keySeq = 0;
interface CallOptions { body?: unknown; key?: string | null; token?: string | null; headers?: Record<string, string> }

/** Requête JSON authentifiée ; une clé d'idempotence neuve est jointe à chaque POST sauf `key: null`. */
async function call(method: string, path: string, opts: CallOptions = {}) {
  const headers: Record<string, string> = { ...opts.headers };
  if (opts.token !== null) headers.Authorization = `Bearer ${opts.token ?? TOKEN}`;
  if (method === "POST" && opts.key !== null) headers["Idempotency-Key"] = opts.key ?? `test-key-${++keySeq}`;
  let body: RequestInit["body"];
  if (opts.body instanceof Uint8Array || opts.body instanceof FormData || typeof opts.body === "string") body = opts.body as RequestInit["body"];
  else if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.body);
  }
  const res = await app.request(path, { method, headers, body });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: res.status, headers: res.headers, json: (await res.json()) as any };
}

const scan = (opts: CallOptions = {}) =>
  call("POST", "/api/scans", { body: new Uint8Array([0xff, 0xd8, 0xff]), headers: { "Content-Type": "image/jpeg" }, key: null, ...opts });

async function fouinarReverse(): Promise<string> {
  const { json } = await scan();
  return json.suggestedVariantId as string;
}

/** Accès anticipé du compte d'installation : Achats et les autres fonctionnalités en test (#97) s'ouvrent avec. */
const setBeta = (beta: boolean) =>
  sql`insert into account_progress (account_id, beta) values (${OWNER_ACCOUNT_ID}, ${beta}) on conflict (account_id) do update set beta = excluded.beta`;

const count = async (table: string) => (await sql.unsafe<{ n: number }[]>(`select count(*)::int as n from ${table}`))[0]!.n;

describe("country and currency of the account (#219)", () => {
  const market = (body: Record<string, unknown>) => call("PUT", "/api/account/market", { body });

  it("starts in France and in euros; the country changes freely, another currency opens with early access", async () => {
    expect((await call("GET", "/api/account")).json).toMatchObject({ country: "FR", currency: "EUR" });
    expect((await call("GET", "/api/account/market")).json).toMatchObject({ country: "FR", currency: "EUR", currencyLocked: false });
    expect((await market({ country: "DE" })).json).toMatchObject({ country: "DE", currency: "EUR" });
    expect((await market({ country: "XX" })).status).toBe(400);
    expect((await market({ currency: "XXX" })).status).toBe(400);
    expect((await market({ currency: "usd" })).status).toBe(400);
    expect((await market({ country: "US", currency: "USD", extra: 1 })).status).toBe(400);

    const refused = await market({ country: "US", currency: "USD" });
    expect([refused.status, refused.json.error.code, refused.json.error.details.feature]).toEqual([403, "BETA_ONLY", "currencies"]);
    expect((await call("GET", "/api/account")).json).toMatchObject({ country: "DE", currency: "EUR" });

    await setBeta(true);
    expect((await market({ country: "US", currency: "USD" })).json).toMatchObject({ country: "US", currency: "USD" });
    expect((await call("GET", "/api/account")).json).toMatchObject({ country: "US", currency: "USD" });
    // Revenir à l'euro ne demande pas l'accès anticipé.
    await setBeta(false);
    expect((await market({ currency: "EUR" })).json).toMatchObject({ country: "US", currency: "EUR" });
  });

  it("keeps the currency once the account has prices, costs or sales, and still lets the country change", async () => {
    await setBeta(true);
    const variantId = await fouinarReverse();
    await call("POST", "/api/locations", { body: { code: "BOX-01" } });
    const received = (await call("POST", "/api/inventory/receive", { body: { variantId, condition: "NM", quantity: 2, locationCode: "BOX-01", unitCostCents: 0 } })).json;
    // Une carte en stock sans coût ni prix ne fige rien.
    await sql`update offers set target_price_cents = null`;
    expect((await market({ country: "GB", currency: "GBP" })).json).toMatchObject({ country: "GB", currency: "GBP" });

    await sql`update offers set target_price_cents = 1250 where id = ${received.offer.id}`;
    expect((await call("GET", "/api/account/market")).json).toMatchObject({ country: "GB", currency: "GBP", currencyLocked: true });
    const locked = await market({ country: "US", currency: "USD" });
    expect([locked.status, locked.json.error.code]).toEqual([409, "CURRENCY_LOCKED"]);
    expect((await call("GET", "/api/account")).json).toMatchObject({ country: "GB", currency: "GBP" });
    expect((await market({ country: "IE" })).json).toMatchObject({ country: "IE", currency: "GBP" });
    expect((await market({ country: "IE", currency: "GBP" })).status).toBe(200);

    await sql`update offers set target_price_cents = null`;
    await sql`update stock_items set unit_cost_cents = 40`;
    expect((await market({ currency: "EUR" })).json.error.code).toBe("CURRENCY_LOCKED");
    await sql`update stock_items set unit_cost_cents = 0`;
    expect((await market({ currency: "USD" })).json).toMatchObject({ country: "IE", currency: "USD" });

    // Une vente se compte dans la devise du compte au moment où elle est faite, puis la fige.
    const sale = await call("POST", "/api/orders", { body: { lines: [{ offerId: received.offer.id, qty: 1, unitPriceCents: 500 }], shippingMode: "HAND_DELIVERY" } });
    expect(sale.status).toBe(201);
    expect((await sql<{ currency: string }[]>`select currency from orders`)[0]!.currency).toBe("USD");
    expect((await market({ currency: "EUR" })).json.error.code).toBe("CURRENCY_LOCKED");
  });
});

describe("price reference of the account (#220)", () => {
  const market = (body: Record<string, unknown>) => call("PUT", "/api/account/market", { body });
  const tcgplayer = (variantId: string, cents: number) => sql`
    insert into price_snapshots (variant_id, source, quote_type, currency, amount_cents, observed_at)
    values (${variantId}, 'tcgplayer_via_tcgdex', 'MARKET', 'USD', ${cents}, now() - interval '1 day')`;
  const cardmarket = (variantId: string, cents: number) => sql`
    insert into price_snapshots (variant_id, source, quote_type, currency, amount_cents, observed_at)
    values (${variantId}, 'cardmarket_via_tcgdex', 'SOLD_AVG_30D', 'EUR', ${cents}, now() - interval '1 hour')`;

  it("reads Cardmarket in euros by default; TCGplayer and its dollars open with early access", async () => {
    expect((await call("GET", "/api/account/market")).json).toEqual({
      country: "FR", currency: "EUR", currencyLocked: false, priceSource: "cardmarket", priceSourceByDefault: true, priceSourceCurrency: "EUR", rate: 1, rateDay: null,
    });
    expect((await call("GET", "/api/account")).json).toMatchObject({ priceSource: "cardmarket" });
    expect((await market({ priceSource: "ebay" })).status).toBe(400);
    const refused = await market({ priceSource: "tcgplayer" });
    expect([refused.status, refused.json.error.code, refused.json.error.details.feature]).toEqual([403, "BETA_ONLY", "currencies"]);
    // Choisir Cardmarket, ou revenir à la source du pays, ne demande rien.
    expect((await market({ priceSource: "cardmarket" })).json).toMatchObject({ priceSource: "cardmarket", priceSourceByDefault: false });
    expect((await market({ priceSource: null })).json).toMatchObject({ priceSource: "cardmarket", priceSourceByDefault: true });

    // Un compte en euros qui lit TCGplayer : les taux, encore inconnus de l'installation, sont relevés tout de suite.
    await setBeta(true);
    expect((await market({ priceSource: "tcgplayer" })).json).toMatchObject({
      currency: "EUR", priceSource: "tcgplayer", priceSourceByDefault: false, priceSourceCurrency: "USD", rate: 0.8, rateDay: "2026-12-03",
    });
    expect(await count("exchange_rates")).toBe(2);
    // Aux États-Unis, TCGplayer est la source du pays.
    expect((await market({ country: "US", currency: "USD", priceSource: null })).json).toMatchObject({
      country: "US", currency: "USD", priceSource: "tcgplayer", priceSourceByDefault: true, priceSourceCurrency: "USD", rate: 1, rateDay: null,
    });
    expect((await call("GET", "/api/account")).json).toMatchObject({ priceSource: "tcgplayer" });
    expect((await market({ priceSource: "cardmarket" })).json).toMatchObject({ priceSource: "cardmarket", priceSourceCurrency: "EUR", rate: 1.25, rateDay: "2026-12-03" });
  });

  it("suggests prices in the currency of the account from its source, and reprices when the source changes", async () => {
    await setBeta(true);
    const variantId = await fouinarReverse();
    await sql`delete from price_snapshots where variant_id = ${variantId}`;
    await cardmarket(variantId, 4000);
    await tcgplayer(variantId, 5600);
    await call("POST", "/api/locations", { body: { code: "BOX-01" } });
    const received = (await call("POST", "/api/inventory/receive", { body: { variantId, condition: "NM", quantity: 1, locationCode: "BOX-01", unitCostCents: 0 } })).json;
    const offer = async () => (await call("GET", "/api/pricing/offers")).json.items.find((o: { offerId: string }) => o.offerId === received.offer.id);
    expect(await offer()).toMatchObject({ targetPriceCents: 4000, priceSource: "AUTO", reference: { amountCents: 4000, source: "cardmarket", rateDay: null } });

    // Le compte passe à la livre : le prix suggéré, pas encore repris à la main, suit au taux relevé à ce moment-là.
    await sql`update offers set target_price_cents = null`;
    expect((await market({ country: "GB", currency: "GBP" })).json).toMatchObject({ priceSource: "cardmarket", rate: 0.8, rateDay: "2026-12-03" });
    expect(await offer()).toMatchObject({ targetPriceCents: 3200, reference: { amountCents: 3200, source: "cardmarket", rateDay: "2026-12-03" } });
    const quoted = (await call("GET", `/api/pricing/variants/${variantId}?condition=NM`)).json;
    expect(quoted).toMatchObject({ suggestedCents: 3200, reference: { source: "cardmarket", rateDay: "2026-12-03" } });
    const history = (await call("GET", `/api/pricing/variants/${variantId}/history?days=30`)).json;
    expect(history).toMatchObject({ source: "cardmarket", rateDay: "2026-12-03", series: [{ quoteType: "SOLD_AVG_30D", points: [{ cents: 3200 }] }] });

    // Il choisit TCGplayer : 56 $ à 0,64 £ le dollar. Le prix déjà posé ne bouge pas tout seul, le prix suggéré suit.
    expect((await market({ priceSource: "tcgplayer" })).json).toMatchObject({ priceSource: "tcgplayer", rate: 0.64 });
    expect(await offer()).toMatchObject({ targetPriceCents: 3200, suggestedPriceCents: 3600, reference: { amountCents: 3584, source: "tcgplayer", rateDay: "2026-12-03" } });

    // Le relevé quotidien des cotes apporte celle de TCGplayer pour cette carte, lue au même taux.
    expect((await call("POST", "/api/prices/refresh")).json.pricesInserted).toBeGreaterThan(0);
    const usd = (await sql<{ usd: number }[]>`
      select amount_cents as usd from price_snapshots where variant_id = ${variantId} and source = 'tcgplayer_via_tcgdex' order by observed_at desc limit 1`)[0]!.usd;
    expect(await offer()).toMatchObject({ targetPriceCents: 3200, reference: { amountCents: Math.round(usd * 0.64), source: "tcgplayer", rateDay: "2026-12-03" } });
    // Le lendemain, un nouveau taux : les prix suggérés sont recalculés même sans nouvelle cote.
    rates = async () => ({ day: "2026-12-04", rates: { USD: 1.25, GBP: 1 } });
    expect((await call("POST", "/api/system/rates/refresh")).json).toEqual({ day: "2026-12-04", currencies: 2 });
    // La tâche quotidienne donne au relevé un délai tiré du temps qui lui reste (#271) ; un délai hors bornes est refusé.
    expect((await call("POST", "/api/prices/refresh?deadlineMs=150000")).json).toMatchObject({ pricesInserted: 0, repriced: 1 });
    expect((await call("POST", "/api/prices/refresh?deadlineMs=10")).status).toBe(400);
    expect(await offer()).toMatchObject({ targetPriceCents: 3200, reference: { amountCents: Math.round(usd * 0.8), source: "tcgplayer", rateDay: "2026-12-04" } });
    // Le relevé des taux n'est jamais relayé depuis un navigateur.
    expect((await call("POST", "/api/system/rates/refresh", { headers: { "X-Dexlane-Browser": "1" } })).status).toBeGreaterThanOrEqual(401);
  });

  it("reads the rate of the fallback source as soon as a dollar account opens", async () => {
    await setBeta(true);
    expect(await count("exchange_rates")).toBe(0);
    expect((await market({ country: "US", currency: "USD" })).json).toMatchObject({ priceSource: "tcgplayer", rate: 1, rateDay: null });
    // Sans ce relevé, une carte que TCGplayer ne cote pas attendrait le lendemain pour lire Cardmarket en dollars.
    expect(await count("exchange_rates")).toBe(2);
    const variantId = await fouinarReverse();
    await sql`delete from price_snapshots where variant_id = ${variantId}`;
    await cardmarket(variantId, 4000);
    const quoted = (await call("GET", `/api/pricing/variants/${variantId}?condition=NM`)).json;
    expect(quoted).toMatchObject({ suggestedCents: 5000, reference: { source: "cardmarket", rateDay: "2026-12-03" } });
  });

  it("serves the public catalog in the currency of the visitor's country, with the source of its quotes (#247)", async () => {
    const card = (query = "") => call("GET", `/api/public/catalog/sets/swsh3/cards/136${query}`);
    const prices = (json: { variants: { finish: string; price: { trendCents: number; source: string } | null }[] }) =>
      json.variants.map((v) => [v.finish, v.price?.trendCents, v.price?.source]);
    // Sans pays : la tendance Cardmarket en euros, comme avant.
    const plain = (await card()).json;
    expect(plain.market).toEqual({ country: "FR", currency: "EUR", source: { source: "cardmarket", sourceCurrency: "EUR", rate: 1, rateDay: null }, fallback: null });
    expect(prices(plain)).toEqual([["normal", 9, "cardmarket"], ["reverse", 28, "cardmarket"]]);
    // Tant qu'aucun taux n'est relevé, un visiteur britannique lit les cotes dans la devise de leur source : l'euro.
    expect((await card("?country=GB")).json.market).toMatchObject({ country: "GB", currency: "EUR", source: { source: "cardmarket", rate: 1 } });

    await call("POST", "/api/system/rates/refresh");
    // États-Unis : le prix du marché de TCGplayer, en dollars ; Cardmarket en relais, au taux du jour.
    const us = (await card("?country=us")).json;
    expect(us.market).toEqual({
      country: "US", currency: "USD", source: { source: "tcgplayer", sourceCurrency: "USD", rate: 1, rateDay: null },
      fallback: { source: "cardmarket", sourceCurrency: "EUR", rate: 1.25, rateDay: "2026-12-03" },
    });
    expect(prices(us)).toEqual([["normal", 26, "tcgplayer"], ["reverse", 40, "tcgplayer"]]);
    // Royaume-Uni : la tendance Cardmarket, convertie en livres.
    const gb = (await card("?country=GB")).json;
    expect(gb.market).toMatchObject({ currency: "GBP", source: { source: "cardmarket", sourceCurrency: "EUR", rate: 0.8, rateDay: "2026-12-03" }, fallback: null });
    expect(prices(gb)).toEqual([["normal", 7, "cardmarket"], ["reverse", 22, "cardmarket"]]);
    // La série, la liste des séries et le plan du site suivent le même marché.
    const set = (await call("GET", "/api/public/catalog/sets/swsh3?country=US")).json;
    expect([set.market.currency, set.cards[0].fromCents]).toEqual(["USD", 26]);
    expect((await call("GET", "/api/public/catalog/sets?country=US")).json.market.currency).toBe("USD");
    expect((await call("GET", "/api/public/catalog/sitemap?country=US")).json.market.currency).toBe("USD");
    expect((await card("?country=Mars")).status).toBe(400);
  });

  it("serves the cards of each Pokémon by its Pokédex number (#328)", async () => {
    const pokedex = (await call("GET", "/api/public/catalog/pokedex")).json;
    expect(pokedex.pokemon).toContainEqual(expect.objectContaining({ dexId: 162, cards: 1, pricedCards: 1 }));
    expect(pokedex.market.currency).toBe("EUR");
    const fouinar = (await call("GET", "/api/public/catalog/pokedex/162")).json;
    expect(fouinar.cards).toEqual([expect.objectContaining({ setId: "swsh3", localNumber: "136", name: "Fouinar", fromCents: 9 })]);
    expect((await call("GET", "/api/public/catalog/pokedex/151")).status).toBe(404);
    expect((await call("GET", "/api/public/catalog/pokedex/dracaufeu")).status).toBe(400);
  });

  it("ranks the cards by quote at a date (#336)", async () => {
    const now = (await call("GET", "/api/public/catalog/rankings?valuable=3")).json;
    expect(now).toMatchObject({ windowDays: 30, market: { currency: "EUR" }, risers: [], fallers: [] });
    expect(now.mostValuable).toContainEqual(expect.objectContaining({ setId: "swsh3", name: "Fouinar", cents: 28 }));
    expect((await call("GET", "/api/public/catalog/rankings?asOf=2020-01-01")).json.mostValuable).toEqual([]);
    expect((await call("GET", "/api/public/catalog/rankings?asOf=hier")).status).toBe(400);
    expect((await call("GET", "/api/public/catalog/rankings?window=0")).status).toBe(400);
  });

  it("sorts the sales into price bands at the scale of the currency", async () => {
    await setBeta(true);
    expect((await market({ country: "SE", currency: "SEK" })).json).toMatchObject({ currency: "SEK" });
    const variantId = await fouinarReverse();
    await call("POST", "/api/locations", { body: { code: "BOX-01" } });
    const received = (await call("POST", "/api/inventory/receive", { body: { variantId, condition: "NM", quantity: 1, locationCode: "BOX-01", unitCostCents: 0 } })).json;
    // 30 couronnes : la tranche « 10 à 50 kr », celle de « 1 à 5 € », pas celle de « 20 à 50 ».
    expect((await call("POST", "/api/orders", { body: { lines: [{ offerId: received.offer.id, qty: 1, unitPriceCents: 3000 }], shippingMode: "HAND_DELIVERY" } })).status).toBe(201);
    const { json } = await call("GET", "/api/stats/sales?days=30");
    expect(json.byPriceBand.filter((b: { cards: number }) => b.cards > 0).map((b: { key: string }) => b.key)).toEqual(["1-5"]);
  });

  it("leaves the prices waiting when the rates cannot be read, and says so to the installation", async () => {
    await setBeta(true);
    rates = async () => { throw new Error("rates offline"); };
    const variantId = await fouinarReverse();
    await sql`delete from price_snapshots where variant_id = ${variantId}`;
    await cardmarket(variantId, 4000);
    expect((await market({ country: "GB", currency: "GBP" })).json).toMatchObject({ currency: "GBP", priceSource: "cardmarket", rate: null, rateDay: null });
    expect(errors).toHaveLength(1);
    const quoted = (await call("GET", `/api/pricing/variants/${variantId}?condition=NM`)).json;
    expect(quoted).toMatchObject({ suggestedCents: null, reasons: ["NO_REFERENCE"] });
    expect((await call("POST", "/api/system/rates/refresh")).status).toBe(500);
  });
});

describe("phone notifications", () => {
  it("subscribes a device, sends a test, drops vanished devices, and sends the morning digest once per alert", async () => {
    const sent: { endpoint: string; body: string; url: string }[] = [];
    const vanished = new Set<string>();
    const pushApp = createApp({
      sql, token: TOKEN, entitlements: testLimits, recognizer: () => ({ recognize: (image) => recognize(image) }), photos: createMemoryPhotoStore(), tcgdex: () => tcgdex, onError: (e) => errors.push(e),
      push: async (subscription, message) => {
        if (vanished.has(subscription.endpoint)) return "gone";
        sent.push({ endpoint: subscription.endpoint, body: message.body.replace(/[\u00a0\u202f]/g, " "), url: message.url });
        return "sent";
      },
    });
    const pcall = async (method: string, path: string, body?: unknown) => {
      const res = await pushApp.request(path, { method, headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: res.status, json: (await res.json()) as any }; // eslint-disable-line @typescript-eslint/no-explicit-any
    };

    const info = await pcall("GET", "/api/notifications");
    expect(info.json).toMatchObject({ devices: 0, preferences: { sales: true, watched: true, publications: true } });
    expect(info.json.publicKey).toMatch(/^[A-Za-z0-9_-]{80,}$/);
    expect((await pcall("GET", "/api/notifications")).json.publicKey).toBe(info.json.publicKey); // clés créées une seule fois

    const phone = { endpoint: "https://push.example/phone", keys: { p256dh: "p".repeat(87), auth: "a".repeat(22) }, locale: "fr" };
    const laptop = { endpoint: "https://push.example/laptop", keys: { p256dh: "q".repeat(87), auth: "b".repeat(22) }, locale: "en" };
    expect((await pcall("POST", "/api/notifications/subscriptions", phone)).json).toEqual({ devices: 1 });
    expect((await pcall("POST", "/api/notifications/subscriptions", phone)).json).toEqual({ devices: 1 }); // même appareil
    expect((await pcall("POST", "/api/notifications/subscriptions", laptop)).json).toEqual({ devices: 2 });
    expect((await pcall("POST", "/api/notifications/subscriptions", { endpoint: "pas une adresse", keys: phone.keys })).status).toBe(400);

    expect((await pcall("POST", "/api/notifications/test")).json).toEqual({ sent: 2, removed: 0, failed: 0 });
    expect(sent.map((m) => m.body)).toEqual(["Les notifications sont activées sur cet appareil.", "Notifications are on for this device."]);
    // Un appareil dans une autre langue de l'interface reçoit ses notifications dans cette langue (#225).
    const tablet = { endpoint: "https://push.example/tablet", keys: { p256dh: "r".repeat(87), auth: "c".repeat(22) }, locale: "de" };
    expect((await pcall("POST", "/api/notifications/subscriptions", tablet)).json).toEqual({ devices: 3 });
    expect((await pcall("POST", "/api/notifications/subscriptions", { ...tablet, locale: "xx" })).status).toBe(400);
    sent.length = 0;
    await pcall("POST", "/api/notifications/test");
    expect(sent.map((m) => m.body)).toContain("Benachrichtigungen sind auf diesem Gerät aktiviert.");
    expect((await pcall("POST", "/api/notifications/subscriptions/remove", { endpoint: tablet.endpoint })).json).toEqual({ devices: 2 });

    // Rien de nouveau : pas de notification.
    sent.length = 0;
    expect((await pcall("POST", "/api/notifications/digest")).json).toMatchObject({ sent: 0 });

    // Une carte suivie passe sous le prix cible : le résumé la signale, dans la langue de chaque appareil, une seule fois.
    tcgdex = fakeClient(["sv03.5-151"].map(card));
    await call("POST", "/api/catalog/sets/sv03.5/sync", { body: {}, key: null });
    const variantId = (await call("GET", "/api/catalog/cards?name=mew")).json.candidates[0].variants[0].id as string;
    await setBeta(true); // Achats est en test (#185)
    await call("POST", "/api/watchlist", { body: { variantId, targetCents: 500 }, key: null });
    // Sans accès anticipé, les cartes suivies ne notifient rien.
    await setBeta(false);
    expect((await pcall("POST", "/api/notifications/digest")).json).toMatchObject({ sent: 0 });
    await setBeta(true);
    vanished.add(laptop.endpoint);
    const digest = (await pcall("POST", "/api/notifications/digest")).json;
    expect(digest).toMatchObject({ sent: 1, removed: 1, digest: { targets: [{ name: "Mew-ex", cents: 298 }] } });
    expect(sent).toEqual([{ endpoint: phone.endpoint, body: "Mew-ex est sous votre prix cible (2,98 €)", url: "/buying" }]);
    expect((await pcall("GET", "/api/notifications")).json.devices).toBe(1);
    sent.length = 0;
    expect((await pcall("POST", "/api/notifications/digest")).json).toMatchObject({ sent: 0 });

    // Préférence coupée : plus d'alerte de carte suivie.
    await call("PUT", "/api/app-settings", { body: { notifications: { sales: true, watched: false, publications: true } } });
    expect((await pcall("GET", "/api/notifications")).json.preferences.watched).toBe(false);

    expect((await pcall("POST", "/api/notifications/subscriptions/remove", { endpoint: phone.endpoint })).json).toEqual({ devices: 0 });
  });
});

describe("supplies", () => {
  it("counts supplies out at each handover, by card or by postal shipment, and alerts once when one reaches its reorder point", async () => {
    const sent: { body: string; url: string }[] = [];
    const pushApp = createApp({
      sql, token: TOKEN, entitlements: testLimits, recognizer: () => ({ recognize: (image) => recognize(image) }), photos: createMemoryPhotoStore(), tcgdex: () => tcgdex, onError: (e) => errors.push(e),
      push: async (_subscription, message) => {
        sent.push({ body: message.body.replace(/[\u00a0\u202f]/g, " "), url: message.url });
        return "sent";
      },
    });
    const pcall = async (method: string, path: string, body?: unknown) => {
      const res = await pushApp.request(path, { method, headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: res.status, json: (res.status === 204 ? null : await res.json()) as any }; // eslint-disable-line @typescript-eslint/no-explicit-any
    };
    await pcall("POST", "/api/notifications/subscriptions", { endpoint: "https://push.example/phone", keys: { p256dh: "p".repeat(87), auth: "a".repeat(22) }, locale: "fr" });

    const sleeves = (await pcall("POST", "/api/supplies", { name: "Sleeves", usage: "PER_CARD", onHand: 5, reorderPoint: 2, reorderQuantity: 100 })).json;
    expect(sleeves).toMatchObject({ name: "Sleeves", perUse: 1, onHand: 5, status: "OK", daysLeft: null, modes: ["LETTER_UNTRACKED", "LETTER_TRACKED", "PARCEL_TRACKED", "HAND_DELIVERY"] });
    const envelopes = (await pcall("POST", "/api/supplies", { name: "Enveloppes", usage: "PER_SHIPMENT", modes: ["LETTER_UNTRACKED", "LETTER_TRACKED"], onHand: 10, reorderPoint: 3 })).json;
    expect((await pcall("POST", "/api/supplies", { name: "", usage: "PER_CARD" })).status).toBe(400);
    expect((await pcall("POST", "/api/supplies", { name: "Scotch", usage: "MANUAL", modes: [] })).status).toBe(400);

    await call("POST", "/api/locations", { body: { code: "BOX-01" } });
    const variantId = await fouinarReverse();
    const received = (await call("POST", "/api/inventory/receive", { body: { variantId, condition: "NM", quantity: 5, locationCode: "BOX-01", unitCostCents: 20 } })).json;
    const number = String(Number((received.stockItem.unitSku as string).slice(3)));
    const sell = async (qty: number, shippingMode: string) => {
      const order = (await pcall("POST", "/api/orders", { lines: [{ offerId: received.offer.id, qty, unitPriceCents: 100 }], shippingMode })).json;
      await pcall("POST", `/api/orders/${order.id}/pick`, { allocationId: order.lines[0].allocations[0].id, unitSku: number });
      await pcall("POST", `/api/orders/${order.id}/pack`);
      return pcall("POST", `/api/orders/${order.id}/handover`, {});
    };

    // Remise en main propre de 2 cartes : 2 sleeves, pas d'enveloppe.
    expect((await sell(2, "HAND_DELIVERY")).json.stage).toBe("SHIPPED");
    expect((await pcall("GET", `/api/supplies/${sleeves.id}`)).json).toMatchObject({ onHand: 3, used30Days: 2, status: "OK", movements: [{ kind: "CONSUME", qtyDelta: -2 }, { kind: "RECEIVE", qtyDelta: 5, note: "initial" }] });
    expect((await pcall("GET", `/api/supplies/${envelopes.id}`)).json.onHand).toBe(10);
    expect(sent).toEqual([]);

    // Lettre de 1 carte : 1 sleeve, 1 enveloppe ; les sleeves atteignent leur seuil, une alerte part.
    await sell(1, "LETTER_UNTRACKED");
    expect((await pcall("GET", `/api/supplies/${envelopes.id}`)).json.onHand).toBe(9);
    const list = (await pcall("GET", "/api/supplies")).json;
    expect(list.toReorder).toBe(1);
    expect(list.supplies[0]).toMatchObject({ name: "Sleeves", onHand: 2, status: "LOW" });
    expect(sent).toEqual([{ body: "Sleeves : plus que 2. Pensez à recommander.", url: "/stock?section=supplies" }]);

    // Plus de sleeves que le stock : il reste à zéro, sans bloquer la remise, et l'alerte n'est pas répétée.
    expect((await sell(2, "HAND_DELIVERY")).json.stage).toBe("SHIPPED");
    expect((await pcall("GET", `/api/supplies/${sleeves.id}`)).json).toMatchObject({ onHand: 0, status: "OUT" });
    expect(sent).toHaveLength(1);

    // Commandées : plus « à commander » ; reçues : stock refait, alerte réarmée.
    expect((await pcall("POST", `/api/supplies/${sleeves.id}/ordered`, { ordered: true })).json.orderedAt).toEqual(expect.any(String));
    expect((await pcall("GET", "/api/supplies")).json.toReorder).toBe(0);
    expect((await pcall("POST", `/api/supplies/${sleeves.id}/receive`, { quantity: 100 })).json).toMatchObject({ onHand: 100, orderedAt: null, status: "OK" });
    expect((await pcall("POST", `/api/supplies/${sleeves.id}/count`, { onHand: 1, note: "inventaire" })).json).toMatchObject({ onHand: 1, status: "LOW" });
    expect(sent).toHaveLength(2);
    expect((await pcall("POST", `/api/supplies/${sleeves.id}/receive`, { quantity: 0 })).status).toBe(400);

    // Seuil relevé par modification ; puis retirée de la liste.
    expect((await pcall("PATCH", `/api/supplies/${envelopes.id}`, { reorderPoint: 9, supplierUrl: "https://shop.example/enveloppes" })).json).toMatchObject({ status: "LOW", supplierUrl: "https://shop.example/enveloppes" });
    expect(sent.at(-1)).toEqual({ body: "Enveloppes : plus que 9. Pensez à recommander.", url: "/stock?section=supplies" });
    expect((await pcall("DELETE", `/api/supplies/${envelopes.id}`)).status).toBe(204);
    expect((await pcall("GET", "/api/supplies")).json.supplies.map((x: { name: string }) => x.name)).toEqual(["Sleeves"]);
    expect((await pcall("POST", "/api/notifications/digest")).json.digest.suppliesToReorder).toBe(1);
  });
});

describe("supply costs in the margin", () => {
  it("counts supplies at their stock unit cost once one is priced, per card or per shipment for the modes that use them", async () => {
    await call("PUT", "/api/shipping-costs", { body: { postage: { LETTER_UNTRACKED: 100, LETTER_TRACKED: null, PARCEL_TRACKED: null }, supplies: { sleeveCents: 10, toploaderCents: 10, envelopeCents: 10 } } });
    await call("POST", "/api/locations", { body: { code: "BOX-01" } });
    const variantId = await fouinarReverse();
    const offerId = (await call("POST", "/api/inventory/receive", { body: { variantId, condition: "NM", quantity: 6, locationCode: "BOX-01", unitCostCents: 20 } })).json.offer.id as string;
    const sale = async (qty: number, shippingMode: string) =>
      (await call("POST", "/api/orders", { body: { lines: [{ offerId, qty, unitPriceCents: 100 }], shippingMode } })).json;

    // Sans prix dans le stock : les frais d'envoi (2 × 20 + 10).
    expect((await call("GET", "/api/shipping-costs")).json.stock).toBeNull();
    expect((await sale(2, "LETTER_UNTRACKED")).totals).toMatchObject({ suppliesCents: 50, estimated: true });

    // Un prix dans le stock : les fournitures du stock, chacune pour ses modes ; une fourniture sans prix compte 0.
    await call("POST", "/api/supplies", { body: { name: "Sleeves", usage: "PER_CARD", unitCostCents: 3 }, key: null });
    await call("POST", "/api/supplies", { body: { name: "Top-loaders", usage: "PER_CARD" }, key: null });
    await call("POST", "/api/supplies", { body: { name: "Enveloppes", usage: "PER_SHIPMENT", modes: ["LETTER_UNTRACKED", "LETTER_TRACKED"], unitCostCents: 20 }, key: null });
    await call("POST", "/api/supplies", { body: { name: "Scotch", usage: "MANUAL", unitCostCents: 500 }, key: null });
    const costs = (await call("GET", "/api/shipping-costs")).json;
    expect(costs.stock).toMatchObject({ perCardCents: 3, perShipmentCents: { LETTER_UNTRACKED: 20, HAND_DELIVERY: 0, PARCEL_TRACKED: 0 } });
    expect(costs.stock.items.map((x: { name: string }) => x.name)).toEqual(["Enveloppes", "Sleeves", "Top-loaders"]);

    const letter = await sale(2, "LETTER_UNTRACKED");
    expect(letter.totals.suppliesCents).toBe(2 * 3 + 20);
    const hand = await sale(1, "HAND_DELIVERY");
    expect(hand.totals.suppliesCents).toBe(3);

    // Figé à la remise : changer le prix ensuite ne réécrit pas la vente.
    const allocation = hand.lines[0].allocations[0];
    await call("POST", `/api/orders/${hand.id}/pick`, { body: { allocationId: allocation.id, unitSku: allocation.unitSku }, key: null });
    await call("POST", `/api/orders/${hand.id}/pack`, { key: null });
    expect((await call("POST", `/api/orders/${hand.id}/handover`, { body: {}, key: null })).json.totals).toMatchObject({ suppliesCents: 3, estimated: false });
    const sleeves = (await call("GET", "/api/supplies")).json.supplies.find((x: { name: string }) => x.name === "Sleeves");
    await call("PATCH", `/api/supplies/${sleeves.id}`, { body: { unitCostCents: 9 } });
    expect((await call("GET", `/api/orders/${hand.id}`)).json.totals.suppliesCents).toBe(3);
    expect((await call("GET", `/api/orders/${letter.id}`)).json.totals.suppliesCents).toBe(2 * 9 + 20);
  });
});

describe("delivery tracking and reviews", () => {
  it("follows shipments with the carrier, notes deliveries, and reminds once to ask for a review 24 h after delivery", async () => {
    const sent: { body: string; url: string }[] = [];
    const answers = new Map<string, { status: "IN_TRANSIT" | "DELIVERED"; event: string; eventAt: Date | null; deliveredAt: Date | null } | null>();
    const asked: string[] = [];
    const trackApp = createApp({
      sql, token: TOKEN, entitlements: testLimits, recognizer: () => ({ recognize: (image) => recognize(image) }), photos: createMemoryPhotoStore(), tcgdex: () => tcgdex, onError: (e) => errors.push(e),
      push: async (_s, message) => { sent.push({ body: message.body.replace(/[\u00a0\u202f]/g, " "), url: message.url }); return "sent"; },
      tracking: { LA_POSTE: async (sh) => { asked.push(sh.tracking); return answers.get(sh.tracking) ?? null; } },
    });
    const tcall = async (method: string, path: string, body?: unknown) => {
      const res = await trackApp.request(path, { method, headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: res.status, json: (await res.json()) as any }; // eslint-disable-line @typescript-eslint/no-explicit-any
    };
    await tcall("POST", "/api/notifications/subscriptions", { endpoint: "https://push.example/phone", keys: { p256dh: "p".repeat(87), auth: "a".repeat(22) }, locale: "fr" });
    expect((await tcall("GET", "/api/shipments/tracking")).json).toEqual({ carriers: { LA_POSTE: true, MONDIAL_RELAY: false } });

    await call("POST", "/api/locations", { body: { code: "BOX-01" } });
    const variantId = await fouinarReverse();
    const received = (await call("POST", "/api/inventory/receive", { body: { variantId, condition: "NM", quantity: 5, locationCode: "BOX-01", unitCostCents: 20 } })).json;
    const sell = async (shippingMode: string, buyerName: string, handover: Record<string, string>) => {
      const order = (await tcall("POST", "/api/orders", { lines: [{ offerId: received.offer.id, qty: 1, unitPriceCents: 100 }], shippingMode, buyerName })).json;
      await tcall("POST", `/api/orders/${order.id}/pick`, { allocationId: order.lines[0].allocations[0].id, unitSku: order.lines[0].allocations[0].unitSku });
      await tcall("POST", `/api/orders/${order.id}/pack`);
      return (await tcall("POST", `/api/orders/${order.id}/handover`, handover)).json;
    };

    // Lettre suivie : le transporteur se déduit du numéro, saisi avec des espaces.
    const letter = await sell("LETTER_TRACKED", "Léa", { tracking: "6a 1234 5678 901" });
    expect(letter.delivery).toMatchObject({ carrier: "LA_POSTE", tracking: "6A12345678901", status: "HANDED_OVER", deliveredAt: null, reviewDue: false });
    // Remise en main propre : livrée sur-le-champ, avis dû 24 h plus tard.
    const hand = await sell("HAND_DELIVERY", "Hugo", {});
    expect(hand.delivery).toMatchObject({ status: "DELIVERED", reviewDue: false });
    expect(hand.delivery.deliveredAt).toEqual(expect.any(String));

    // Pas encore connu du transporteur, puis en route, puis livré il y a deux jours.
    expect((await tcall("POST", "/api/shipments/tracking/refresh")).json).toEqual({ checked: 1, delivered: 0, failed: 0 });
    expect((await tcall("POST", "/api/shipments/tracking/refresh")).json.checked).toBe(0); // vu il y a moins de 3 h
    answers.set("6A12345678901", { status: "IN_TRANSIT", event: "Votre colis est en cours d'acheminement.", eventAt: new Date(), deliveredAt: null });
    await tcall("POST", "/api/shipments/tracking/refresh?force=true");
    expect((await tcall("GET", `/api/orders/${letter.id}`)).json.shipment).toMatchObject({ status: "IN_TRANSIT", trackingEvent: "Votre colis est en cours d'acheminement." });
    const twoDaysAgo = new Date(Date.now() - 48 * 3600 * 1000);
    answers.set("6A12345678901", { status: "DELIVERED", event: "Votre colis est livré.", eventAt: twoDaysAgo, deliveredAt: twoDaysAgo });
    expect((await tcall("POST", "/api/shipments/tracking/refresh?force=true")).json).toEqual({ checked: 1, delivered: 1, failed: 0 });
    expect(asked).toEqual(["6A12345678901", "6A12345678901", "6A12345678901"]);
    expect((await tcall("POST", "/api/shipments/tracking/refresh?force=true")).json.checked).toBe(0); // livré : plus suivi

    // Livrée depuis plus de 24 h : avis à demander, rappelé une seule fois ; la remise en main propre d'il y a une heure, pas encore.
    const due = (await tcall("GET", "/api/orders?review=DUE")).json;
    expect(due.items.map((o: { buyerName: string }) => o.buyerName)).toEqual(["Léa"]);
    expect(due.counts.REVIEW_DUE).toBe(1);
    expect((await tcall("POST", "/api/sales/reviews/remind")).json).toEqual({ reminded: 1, sent: 1 });
    expect(sent.at(-1)).toEqual({ body: "Léa a reçu sa commande hier : c'est le moment de demander un avis.", url: `/sales/${letter.id}` });
    expect((await tcall("POST", "/api/sales/reviews/remind")).json).toEqual({ reminded: 0, sent: 0 });

    // Demande faite : la vente sort de la liste ; annulée : elle y revient (sans nouveau rappel).
    expect((await tcall("POST", `/api/orders/${letter.id}/review`, { requested: true })).json.delivery).toMatchObject({ reviewDue: false, reviewRequestedAt: expect.any(String) });
    expect((await tcall("GET", "/api/orders?review=DUE")).json.items).toHaveLength(0);
    await tcall("POST", `/api/orders/${letter.id}/review`, { requested: false });
    expect((await tcall("GET", "/api/orders?review=DUE")).json.items).toHaveLength(1);

    // Lettre sans suivi automatique (Mondial Relay non configuré) : numéro corrigé, puis livraison notée à la main.
    const relay = await sell("PARCEL_TRACKED", "Inès", { tracking: "12345678" });
    expect(relay.delivery).toMatchObject({ carrier: "MONDIAL_RELAY" });
    expect((await tcall("PATCH", `/api/orders/${relay.id}/tracking`, { tracking: "LA123456789FR" })).json.delivery).toMatchObject({ carrier: "LA_POSTE", tracking: "LA123456789FR" });
    expect((await tcall("POST", `/api/orders/${relay.id}/delivered`)).json.delivery).toMatchObject({ status: "DELIVERED" });
    const pending = (await tcall("POST", "/api/orders", { lines: [{ offerId: received.offer.id, qty: 1, unitPriceCents: 100 }], shippingMode: "LETTER_TRACKED" })).json;
    expect((await tcall("POST", `/api/orders/${pending.id}/delivered`)).json.error.code).toBe("NOT_SHIPPED");

    // Une vente directe n'a pas de messagerie : son message d'avis se copie (#201).
    const refused = await tcall("POST", `/api/orders/${letter.id}/review-request`, { message: "Merci !" });
    expect([refused.status, refused.json.error.code]).toEqual([409, "REVIEW_NOT_SENDABLE"]);
  });

  it("recognises the carrier of a tracking number from the country of the account (#222)", async () => {
    await call("POST", "/api/locations", { body: { code: "BOX-01" } });
    const variantId = await fouinarReverse();
    const received = (await call("POST", "/api/inventory/receive", { body: { variantId, condition: "NM", quantity: 6, locationCode: "BOX-01", unitCostCents: 20 } })).json;
    const sell = async (handover: Record<string, string>) => {
      const order = (await call("POST", "/api/orders", { body: { lines: [{ offerId: received.offer.id, qty: 1, unitPriceCents: 100 }], shippingMode: "PARCEL_TRACKED" } })).json;
      await call("POST", `/api/orders/${order.id}/pick`, { body: { allocationId: order.lines[0].allocations[0].id, unitSku: order.lines[0].allocations[0].unitSku } });
      await call("POST", `/api/orders/${order.id}/pack`);
      return (await call("POST", `/api/orders/${order.id}/handover`, { body: handover })).json;
    };
    const market = (country: string) => call("PUT", "/api/account/market", { body: { country } });

    // Douze chiffres : Mondial Relay en France, FedEx aux États-Unis, à choisir au Royaume-Uni.
    expect((await sell({ tracking: "123456789012" })).delivery).toMatchObject({ carrier: "MONDIAL_RELAY" });
    expect((await market("US")).status).toBe(200);
    expect((await sell({ tracking: "123456789012" })).delivery).toMatchObject({ carrier: "FEDEX" });
    const usps = await sell({ tracking: "9400 1118 9922 3344 5566 77" });
    expect(usps.delivery).toMatchObject({ carrier: "USPS", tracking: "9400111899223344556677", status: "HANDED_OVER" });
    expect((await market("GB")).status).toBe(200);
    const royal = await sell({ tracking: "rr 1234 5678 5gb" });
    expect(royal.delivery).toMatchObject({ carrier: "ROYAL_MAIL", tracking: "RR123456785GB" });
    const unknown = await sell({ tracking: "123456789012" });
    expect(unknown.delivery).toMatchObject({ carrier: null, tracking: "123456789012" });

    // Le numéro corrigé désigne un autre transporteur ; le vendeur peut aussi le choisir lui-même.
    expect((await call("PATCH", `/api/orders/${unknown.id}/tracking`, { body: { tracking: "1234567890123456" } })).json.delivery).toMatchObject({ carrier: "EVRI" });
    expect((await call("PATCH", `/api/orders/${unknown.id}/tracking`, { body: { carrier: "DHL" } })).json.delivery).toMatchObject({ carrier: "DHL", tracking: "1234567890123456" });
    expect((await sell({ tracking: "X1", carrier: "AUSTRALIA_POST" })).delivery).toMatchObject({ carrier: "AUSTRALIA_POST" });
    expect((await call("PATCH", `/api/orders/${unknown.id}/tracking`, { body: { carrier: "PONY_EXPRESS" } })).status).toBe(400);
    // La livraison de ces transporteurs se note à la main : aucun n'est suivi automatiquement.
    expect((await call("POST", `/api/orders/${royal.id}/delivered`)).json.delivery).toMatchObject({ status: "DELIVERED", carrier: "ROYAL_MAIL" });
  });

  it("sends the review request to an eBay buyer through the channel, once, and notes nothing when eBay refuses (#201)", async () => {
    const messages: { orderExternalId: string; subject: string; body: string }[] = [];
    let refuse = true;
    await call("POST", "/api/locations", { body: { code: "BOX-01" } });
    const variantId = await fouinarReverse();
    const received = (await call("POST", "/api/inventory/receive", { body: { variantId, condition: "NM", quantity: 2, locationCode: "BOX-01", unitCostCents: 20 } })).json;
    const ebayApp = createApp({
      sql, token: TOKEN, entitlements: testLimits, recognizer: () => ({ recognize: (image) => recognize(image) }), photos: createMemoryPhotoStore(), tcgdex: () => tcgdex, onError: (e) => errors.push(e),
      channels: {
        ebay: {
          publish: async () => ({ externalId: "EB-1", url: null }), setQuantity: async () => undefined, end: async () => undefined,
          fetchOrders: async () => [{
            externalId: "12-34567-89012", orderedAt: new Date(), buyerName: "Camille Martin", buyerUsername: "buyer1", shippingChargedCents: 0,
            shippingMode: "LETTER_TRACKED", lines: [{ externalLineId: "L1", offerSku: received.offer.offerSku, qty: 1, unitPriceCents: 900 }],
          }],
          messageBuyer: async (m) => {
            if (refuse) throw new DomainError("EBAY_REJECTED", "eBay : Vous ne pouvez plus contacter ce membre. (erreur 21919)");
            messages.push(m);
          },
        },
      },
    });
    const ecall = async (method: string, path: string, body?: unknown) => {
      const res = await ebayApp.request(path, { method, headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: res.status, json: (await res.json()) as any }; // eslint-disable-line @typescript-eslint/no-explicit-any
    };
    await ecall("PUT", "/api/channels/ebay", { mode: "LIVE" });
    expect((await ecall("POST", "/api/channels/sync")).json.orders).toBe(1);
    const order = (await ecall("GET", "/api/orders")).json.items.find((o: { externalId: string }) => o.externalId === "12-34567-89012");
    const detail = (await ecall("GET", `/api/orders/${order.id}`)).json;
    await ecall("POST", `/api/orders/${order.id}/pick`, { allocationId: detail.lines[0].allocations[0].id, unitSku: detail.lines[0].allocations[0].unitSku });
    await ecall("POST", `/api/orders/${order.id}/pack`);
    await ecall("POST", `/api/orders/${order.id}/handover`, { tracking: "6A12345678901" });

    // Pas encore livrée : rien ne part.
    expect((await ecall("POST", `/api/orders/${order.id}/review-request`, { message: "Merci !" })).json.error.code).toBe("NOT_DELIVERED");
    await ecall("POST", `/api/orders/${order.id}/delivered`);
    // eBay refuse : son message est rapporté, et la demande n'est pas notée.
    const rejected = await ecall("POST", `/api/orders/${order.id}/review-request`, { message: "Merci !" });
    expect([rejected.status, rejected.json.error]).toEqual([422, { code: "EBAY_REJECTED", message: "eBay : Vous ne pouvez plus contacter ce membre. (erreur 21919)" }]);
    expect((await ecall("GET", `/api/orders/${order.id}`)).json.shipment.reviewRequestedAt).toBeNull();
    expect((await ecall("POST", `/api/orders/${order.id}/review-request`, { message: "x".repeat(2001) })).status).toBe(400);

    refuse = false;
    const done = await ecall("POST", `/api/orders/${order.id}/review-request`, { message: "  Bonjour Camille,\n\nUn petit avis ?  ", subject: "Votre commande" });
    expect(done.status).toBe(200);
    expect(done.json).toMatchObject({ reviewRequest: { simulated: false }, shipment: { reviewRequestedAt: expect.any(String) } });
    expect(messages).toEqual([{ orderExternalId: "12-34567-89012", subject: "Votre commande", body: "Bonjour Camille,\n\nUn petit avis ?" }]);
    // Jamais deux fois.
    const again = await ecall("POST", `/api/orders/${order.id}/review-request`, { message: "Merci !" });
    expect([again.status, again.json.error.code]).toEqual([409, "REVIEW_ALREADY_REQUESTED"]);
    expect(messages).toHaveLength(1);
  });
});

describe("full catalog import", () => {
  it("imports the missing sets newest first, batch by batch, and sets aside the ones without cards for a week", async () => {
    tcgdex = fakeClient(["swsh3-136", "base1-4", "sv03.5-151"].map(card), {
      listSets: async () => [
        { id: "base1", name: "Set de Base" }, { id: "swsh3", name: "Ténèbres Embrasées" },
        { id: "sv03.5", name: "151" }, { id: "vide1", name: "Série vide" },
      ] as never,
    });
    const before = (await call("GET", "/api/catalog/import?language=fr")).json;
    // Deux séries déjà importées à la main (jeu de départ des tests).
    expect(before).toMatchObject({ language: "fr", total: 2, imported: 2, cards: 2, listComplete: false });

    const run = (await call("POST", "/api/catalog/import/next", { body: { language: "fr", budgetSeconds: 30 }, key: null })).json;
    expect(run.imported.map((x: { setId: string }) => x.setId)).toEqual(["vide1", "sv03.5"]);
    expect(run.imported[0]).toMatchObject({ setId: "vide1", cards: 0 });
    expect(run.status).toMatchObject({ total: 4, imported: 3, remaining: 0, skipped: 1, cards: 3, listComplete: true });

    // Rien de plus à importer : la série vide attend une semaine avant d'être retentée.
    expect((await call("POST", "/api/catalog/import/next", { body: { language: "fr", budgetSeconds: 30 }, key: null })).json.imported).toEqual([]);
    expect((await call("POST", "/api/catalog/import/next", { body: { language: "fr", budgetSeconds: 1 }, key: null })).status).toBe(400);
  });

  it("works in the card language of the account's country when none is given (#223)", async () => {
    const asked: string[] = [];
    tcgdex = fakeClient(["sv03.5-151"].map(card), {
      listSets: async (language) => { asked.push(language); return [{ id: "sv03.5", name: "151" }] as never; },
    });
    const ids = (r: { json: { candidates: { name: string }[] } }) => r.json.candidates.map((c) => c.name);
    // Un compte français : le français, comme avant.
    expect((await call("GET", "/api/catalog/import")).json).toMatchObject({ language: "fr", imported: 2 });
    expect(ids(await call("GET", "/api/catalog/cards?name=Fouinar"))).toContain("Fouinar");

    // Aux États-Unis : l'anglais, pour la recherche, les lots de scan et l'import du catalogue.
    expect((await call("PUT", "/api/account/market", { body: { country: "US" } })).status).toBe(200);
    expect((await call("GET", "/api/catalog/import")).json).toMatchObject({ language: "en", imported: 0 });
    expect(ids(await call("GET", "/api/catalog/cards?name=Fouinar"))).toEqual([]);
    expect(ids(await call("GET", "/api/catalog/cards?name=Fouinar&language=fr"))).toContain("Fouinar");
    expect((await call("GET", "/api/catalog/sets")).json.sets).toEqual([]);
    await call("POST", "/api/locations", { body: { code: "BOX-EN" } });
    expect((await call("POST", "/api/scan-batches", { body: { locationCode: "BOX-EN" } })).json).toMatchObject({ language: "en" });
    expect((await call("POST", "/api/scan-batches", { body: { locationCode: "BOX-EN", language: "ja" } })).json).toMatchObject({ language: "ja" });

    // La tâche planifiée ne nomme pas de langue : elle importe celle des cartes de la boutique.
    const run = (await call("POST", "/api/catalog/import/next", { body: { budgetSeconds: 30 }, key: null })).json;
    expect(run.languages[0]).toBe("en");
    expect(run.status).toMatchObject({ language: "en", total: 1, imported: 1, listComplete: true });
    expect(run.imported.map((x: { setId: string }) => x.setId)).toContain("sv03.5");
    expect(asked[0]).toBe("en");
    expect((await call("GET", "/api/catalog/sets")).json.sets.map((x: { id: string }) => x.id)).toEqual(["sv03.5"]);
  });
});

describe("set codes", () => {
  it("shows the usual set code in the stock, finds cards by it however it is typed, and lets it be corrected per set", async () => {
    await call("POST", "/api/locations", { body: { code: "BOX-01" } });
    const variantId = await fouinarReverse();
    await call("POST", "/api/inventory/receive", { body: { variantId, condition: "NM", quantity: 1, locationCode: "BOX-01", unitCostCents: 20 } });
    const search = async (q: string) => (await call("GET", `/api/stock?q=${encodeURIComponent(q)}`)).json.items.map((r: { setCode: string }) => r.setCode);

    // swsh3 en français : Épée et Bouclier 3 → « EB03 ».
    expect(await search("")).toEqual(["EB03"]);
    expect(await search("eb 3")).toEqual(["EB03"]);
    expect(await search("EB03")).toEqual(["EB03"]);
    expect(await search("ev03")).toEqual([]);
    expect((await call("GET", "/api/stock/facets")).json.sets[0].name).toBe("EB03 · Ténèbres Embrasées");
    expect((await call("GET", "/api/catalog/sets/swsh3?language=fr")).json.set).toMatchObject({ code: "EB03", codeOverride: null });

    // Corrigé à la main pour la série, puis rendu au code déduit.
    expect((await call("PUT", "/api/catalog/sets/swsh3/code", { body: { language: "fr", code: "teb" } })).json).toEqual({ code: "TEB", codeOverride: "TEB" });
    expect(await search("teb")).toEqual(["TEB"]);
    expect((await call("PUT", "/api/catalog/sets/swsh3/code", { body: { language: "fr", code: "pas ça !" } })).status).toBe(422);
    expect((await call("PUT", "/api/catalog/sets/inconnue/code", { body: { language: "fr", code: "X1" } })).status).toBe(404);
    expect((await call("PUT", "/api/catalog/sets/swsh3/code", { body: { language: "fr", code: null } })).json).toEqual({ code: "EB03", codeOverride: null });
  });
});

describe("stock journal", () => {
  it("lists card and supply movements together, newest first, with filters, pages and a summary", async () => {
    await call("POST", "/api/locations", { body: { code: "BOX-01" } });
    await call("POST", "/api/locations", { body: { code: "ETAGERE-1" } });
    const variantId = await fouinarReverse();
    const received = (await call("POST", "/api/inventory/receive", { body: { variantId, condition: "NM", quantity: 3, locationCode: "BOX-01", unitCostCents: 20 } })).json;
    await call("POST", `/api/inventory/${received.stockItem.id}/adjust`, { body: { countedOnHand: 2, reason: "carte abîmée" } });
    await call("POST", `/api/inventory/${received.stockItem.id}/move`, { body: { locationCode: "ETAGERE-1" } });

    const sleeves = (await call("POST", "/api/supplies", { body: { name: "Sleeves", usage: "PER_CARD", onHand: 10, unitCostCents: 2, reference: "SLV-100", locationCode: "etagere-1" }, key: null })).json;
    expect(sleeves).toMatchObject({ reference: "SLV-100", unitCostCents: 2, locationCode: "ETAGERE-1", valueCents: 20 });
    expect((await call("POST", "/api/supplies", { body: { name: "Scotch", usage: "MANUAL", locationCode: "NULLE-PART" }, key: null })).json.error.code).toBe("LOCATION_NOT_FOUND");
    await call("POST", `/api/supplies/${sleeves.id}/receive`, { body: { quantity: 5, note: "commande 42" }, key: null });
    expect((await call("PATCH", `/api/supplies/${sleeves.id}`, { body: { locationCode: null, unitCostCents: 3 } })).json).toMatchObject({ locationCode: null, valueCents: 45 });
    expect((await call("GET", "/api/supplies")).json.totals).toEqual({ items: 1, units: 15, valueCents: 45 });

    const all = (await call("GET", "/api/stock-movements")).json;
    expect(all.movements.map((m: { category: string; kind: string; qtyDelta: number }) => [m.category, m.kind, m.qtyDelta])).toEqual([
      ["SUPPLY", "IN", 5], ["SUPPLY", "IN", 10], ["CARD", "MOVE", 0], ["CARD", "ADJUST", -1], ["CARD", "IN", 3],
    ]);
    expect(all.movements[0]).toMatchObject({ name: "Sleeves", detail: "SLV-100", reason: "commande 42", supplyId: sleeves.id, actor: "owner" });
    expect(all.movements[2]).toMatchObject({ name: "Fouinar", fromLocation: "BOX-01", toLocation: "ETAGERE-1", unitSku: received.stockItem.unitSku, offerId: received.offer.id });
    expect(all.movements[3]).toMatchObject({ type: "ADJUST", reason: "carte abîmée" });
    expect(all.movements[4].detail).toMatch(/· 136 · NM$/);
    expect(all.summary).toEqual({ days: 30, in: 18, out: 0, adjusted: -1, moves: 1 });
    expect(all.next).toBeNull();

    expect((await call("GET", "/api/stock-movements?category=CARD&kind=IN")).json.movements).toHaveLength(1);
    expect((await call("GET", `/api/stock-movements?offerId=${received.offer.id}`)).json.summary).toMatchObject({ in: 3, adjusted: -1, moves: 1 });
    const first = (await call("GET", "/api/stock-movements?limit=2")).json;
    const second = (await call("GET", `/api/stock-movements?limit=2&before=${first.next}`)).json;
    const third = (await call("GET", `/api/stock-movements?limit=2&before=${second.next}`)).json;
    expect([...first.movements, ...second.movements, ...third.movements].map((m: { id: string }) => m.id)).toEqual(all.movements.map((m: { id: string }) => m.id));
    expect(third.next).toBeNull();
    expect((await call("GET", "/api/stock-movements?before=nimporte")).status).toBe(422);
  });
});

describe("agents (MCP server)", () => {
  it("lets an agent token use the MCP tools only, on behalf of the agent, until it is revoked", async () => {
    const created = await call("POST", "/api/agent-tokens", { body: { name: "Airth" }, key: null });
    expect(created.status).toBe(201);
    const token = created.json.token as string;
    expect(token).toMatch(/^dxl_[A-Za-z0-9_-]{43}$/);
    expect((await call("GET", "/api/agent-tokens")).json.tokens).toEqual([expect.objectContaining({ name: "Airth", prefix: token.slice(0, 10), lastUsedAt: null })]);
    expect(JSON.stringify((await call("GET", "/api/agent-tokens")).json)).not.toContain(token);

    let id = 0;
    const mcp = async (method: string, params: unknown = {}, bearer = token) => {
      const res = await app.request("/api/mcp", {
        method: "POST",
        headers: { Authorization: `Bearer ${bearer}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
      });
      return { status: res.status, json: (await res.json()) as any }; // eslint-disable-line @typescript-eslint/no-explicit-any
    };
    const tool = async (name: string, args: unknown = {}) => {
      const { json } = await mcp("tools/call", { name, arguments: args });
      return { isError: json.result.isError === true, data: JSON.parse(json.result.content[0].text) };
    };

    const init = await mcp("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    expect(init.status).toBe(200);
    expect(init.json.result).toMatchObject({ serverInfo: { name: "dexlane" }, capabilities: { tools: {} } });
    expect(init.json.result.instructions).toContain("minor unit of that currency");
    const tools = (await mcp("tools/list")).json.result.tools as { name: string; annotations: { readOnlyHint: boolean } }[];
    expect(tools.map((t) => t.name)).toEqual(expect.arrayContaining(["get_business_overview", "search_stock", "set_offer_price", "record_direct_sale", "list_supplies", "mark_supply_ordered"]));
    expect(tools.find((t) => t.name === "search_stock")!.annotations.readOnlyHint).toBe(true);

    // Un peu d'activité : une carte en stock, une fourniture sous son seuil.
    await call("POST", "/api/locations", { body: { code: "BOX-01" } });
    const variantId = await fouinarReverse();
    const offerId = (await call("POST", "/api/inventory/receive", { body: { variantId, condition: "NM", quantity: 3, locationCode: "BOX-01", unitCostCents: 20 } })).json.offer.id as string;
    const sleeves = (await call("POST", "/api/supplies", { body: { name: "Sleeves", usage: "PER_CARD", onHand: 3, reorderPoint: 10 }, key: null })).json;

    const overview = await tool("get_business_overview");
    expect(overview.isError).toBe(false);
    expect(overview.data).toMatchObject({ currency: "EUR", country: "FR", supplies: { toReorder: 1, items: [{ name: "Sleeves", status: "LOW", ordered: false }] }, last30Days: { cardsSold: 0 } });
    expect((await tool("search_stock", { query: "fouinar" })).data.items[0]).toMatchObject({ offerId });

    // Actions, journalisées au nom de l'agent.
    expect((await tool("set_offer_price", { offerId, targetPriceCents: 250 })).isError).toBe(false);
    const sale = await tool("record_direct_sale", { lines: [{ offerId, qty: 1, unitPriceCents: 250 }], shippingMode: "HAND_DELIVERY", buyerName: "Léa", idempotencyKey: "agent-sale-0001" });
    expect(sale.data).toMatchObject({ stage: "TO_PREPARE", buyerName: "Léa" });
    expect((await tool("record_direct_sale", { lines: [{ offerId, qty: 1, unitPriceCents: 250 }], shippingMode: "HAND_DELIVERY", buyerName: "Léa", idempotencyKey: "agent-sale-0001" })).data.id).toBe(sale.data.id);
    expect((await tool("mark_supply_ordered", { supplyId: sleeves.id, ordered: true })).data.orderedAt).toEqual(expect.any(String));
    const [audit] = await sql<{ actor: string }[]>`select actor from audit_events where action = 'agent_token_created' or actor like 'agent:%' order by id desc limit 1`;
    expect(audit!.actor).toBe("agent:Airth");

    // Refus métier : résultat en erreur, lisible par l'agent.
    const refused = await tool("record_direct_sale", { lines: [{ offerId, qty: 50, unitPriceCents: 250 }], shippingMode: "HAND_DELIVERY" });
    expect(refused).toMatchObject({ isError: true, data: { error: { code: "INSUFFICIENT_STOCK" } } });
    // Arguments invalides : refusés par le serveur MCP.
    expect((await mcp("tools/call", { name: "set_offer_price", arguments: { offerId: "x", targetPriceCents: -1 } })).json.result.isError).toBe(true);

    // Le jeton d'agent n'ouvre rien d'autre ; une méthode autre que POST est refusée ; un jeton révoqué non plus.
    expect((await app.request("/api/stock", { headers: { Authorization: `Bearer ${token}` } })).status).toBe(401);
    expect((await app.request("/api/mcp", { headers: { Authorization: `Bearer ${token}` } })).status).toBe(405);
    expect((await call("GET", "/api/agent-tokens")).json.tokens[0].lastUsedAt).toEqual(expect.any(String));
    expect((await app.request(`/api/agent-tokens/${created.json.id}`, { method: "DELETE", headers: { Authorization: `Bearer ${TOKEN}` } })).status).toBe(204);
    expect((await mcp("tools/list")).status).toBe(401);
    expect((await mcp("tools/list", {}, "dxl_" + "x".repeat(43))).status).toBe(401);
  });
});

describe("database outages", () => {
  /** Base factice : les `failures` premiers appels échouent comme une connexion qui n'aboutit pas. */
  function flakySql(failures: number) {
    let calls = 0;
    const fake = ((strings: TemplateStringsArray, ...values: unknown[]) => {
      calls++;
      if (calls <= failures) return Promise.reject(Object.assign(new Error("write CONNECT_TIMEOUT"), { code: "CONNECT_TIMEOUT" }));
      return sql(strings, ...(values as never[]));
    }) as unknown as typeof sql;
    return { fake, calls: () => calls };
  }

  it("retries a read when the database does not answer, then reports it as unavailable", async () => {
    const once = flakySql(1);
    const recovering = createApp({ sql: once.fake, token: TOKEN, recognizer: () => ({ recognize: (image) => recognize(image) }), photos: createMemoryPhotoStore(), onError: () => undefined });
    const ok = await recovering.request("/api/health");
    expect([ok.status, once.calls()]).toEqual([200, 2]);

    const down = flakySql(Infinity);
    const outage = createApp({ sql: down.fake, token: TOKEN, recognizer: () => ({ recognize: (image) => recognize(image) }), photos: createMemoryPhotoStore(), onError: () => undefined });
    const failed = await outage.request("/api/health");
    expect(failed.status).toBe(503);
    expect(((await failed.json()) as { error: { code: string } }).error.code).toBe("DATABASE_UNAVAILABLE");
    expect(down.calls()).toBe(3); // la lecture et deux nouvelles tentatives
  });
});

describe("authentication", () => {
  it("leaves only the health check open", async () => {
    expect((await call("GET", "/api/health", { token: null })).json).toEqual({ status: "ok" });
    for (const token of [null, "wrong", `${TOKEN}x`]) {
      const res = await call("GET", "/api/inventory", { token });
      expect(res.status).toBe(401);
      expect(res.json.error.code).toBe("UNAUTHORIZED");
    }
    expect((await call("GET", "/api/inventory")).status).toBe(200);
    expect((await call("GET", "/api/nope")).status).toBe(404);
  });
});

describe("Parcours A — scan, confirmation, entrée en stock", () => {
  it("goes from a photo to a located, sellable position", async () => {
    const scanned = await scan();
    expect(scanned.status).toBe(200);
    expect(scanned.json).toMatchObject({
      requiresReview: false, language: "fr", reading: { name: "Fouinar" },
      model: { servedBy: "claude-opus-5-5" }, usage: { costUsd: 0.008 },
    });
    expect(scanned.json.candidates[0]).toMatchObject({ setId: "swsh3", localNumber: "136", name: "Fouinar" });
    const variantId = scanned.json.suggestedVariantId;
    expect(scanned.json.candidates[0].variants.find((v: { id: string }) => v.id === variantId).finish).toBe("reverse");

    expect((await call("POST", "/api/locations", { body: { code: "box-03/row-12/slot-04" } })).status).toBe(201);
    const lot = await call("POST", "/api/acquisition-lots", {
      body: { sourceType: "collection personnelle", purchaseDate: "2026-11-01", totalCostCents: 4000 },
    });
    expect(lot.json).toMatchObject({ purchaseDate: "2026-11-01", totalCostCents: 4000 });

    const received = await call("POST", "/api/inventory/receive", {
      body: { variantId, condition: "NM", quantity: 2, locationCode: "BOX-03/ROW-12/SLOT-04", unitCostCents: 150, acquisitionLotId: lot.json.id },
    });
    expect(received.status).toBe(201);
    expect(received.json).toMatchObject({
      offer: { offerSku: "OF-SWSH3-136-FR-R-NM", created: true },
      stockItem: { kind: "FUNGIBLE", onHand: 2, lifecycle: "ACTIVE" },
      locationCode: "BOX-03/ROW-12/SLOT-04",
    });
    const { id, unitSku } = received.json.stockItem;

    const found = await call("GET", `/api/inventory?q=fouinar&location=BOX-03`);
    expect(found.json).toMatchObject({ total: 1, items: [{ unitSku, availableToSell: 2, card: { name: "Fouinar" } }] });

    await call("POST", "/api/locations", { body: { code: "BOX-04" } });
    const moved = await call("POST", `/api/inventory/${id}/move`, { body: { locationCode: "BOX-04" }, key: null });
    expect(moved.json).toMatchObject({ locationCode: "BOX-04", movements: [{ movementType: "MOVE", actor: "owner" }, { movementType: "RECEIVE" }] });

    const adjusted = await call("POST", `/api/inventory/${id}/adjust`, { body: { countedOnHand: 1, reason: "une carte abîmée retirée" } });
    expect(adjusted.json).toMatchObject({ onHand: 1, movements: [{ movementType: "ADJUST", qtyDelta: -1 }, {}, {}] });

    expect((await call("GET", "/api/inventory/summary")).json).toEqual({
      positions: 1, cards: 1, bulkCards: 0, sellable: 1, reserved: 0, drafts: 0, costCents: 150,
      marketValueCents: expect.any(Number), unpricedCards: expect.any(Number),
    });

    const detail = await call("GET", `/api/inventory/${unitSku}`);
    expect(detail.json).toMatchObject({ id, onHand: 1, locationCode: "BOX-04" });
    expect(detail.json.movements).toHaveLength(3);
  });

  it("validates a draft position once, idempotently", async () => {
    await call("POST", "/api/locations", { body: { code: "BOX-01" } });
    const received = await call("POST", "/api/inventory/receive", {
      body: { variantId: await fouinarReverse(), condition: "EX", quantity: 1, locationCode: "BOX-01", unitCostCents: 0, draft: true },
    });
    const id = received.json.stockItem.id;
    expect(received.json.stockItem.lifecycle).toBe("DRAFT");
    for (let i = 0; i < 2; i++) {
      const res = await call("POST", `/api/inventory/${id}/activate`, { key: null });
      expect([res.status, res.json.lifecycle]).toEqual([200, "ACTIVE"]);
    }
    expect(await count("audit_events")).toBe(1);
  });

  it("finds catalog cards manually when the scan is not usable", async () => {
    const byName = await call("GET", "/api/catalog/cards?name=dracaufeu");
    expect(byName.json.candidates[0]).toMatchObject({ setId: "base1", localNumber: "4" });
    expect(byName.json.candidates[0].variants.length).toBeGreaterThan(0);
    expect((await call("GET", "/api/catalog/cards?number=136&set=SWSH3")).json.candidates[0]).toMatchObject({ name: "Fouinar" });
    expect((await call("GET", "/api/catalog/cards?language=fr")).status).toBe(400);
  });
});

describe("catalog synchronisation", () => {
  it("lists sets, refreshes the list and imports a set on demand", async () => {
    const before = await call("GET", "/api/catalog/sets");
    expect(before.json.sets.map((x: { id: string }) => x.id).sort()).toEqual(["base1", "swsh3"]);
    expect(before.json.sets.find((x: { id: string }) => x.id === "swsh3")).toMatchObject({ name: "Ténèbres Embrasées", cardsSynced: 1 });

    expect((await call("POST", "/api/catalog/sets/refresh", { body: {}, key: null })).json).toEqual({ count: 2 });
    const listed = await call("GET", "/api/catalog/sets?language=fr");
    expect(listed.json.sets.find((x: { id: string }) => x.id === "sv03.5")).toMatchObject({ name: "151", cardsSynced: 0, cardCountTotal: 207 });
    expect((await call("GET", "/api/catalog/cards?name=mew")).json.candidates).toEqual([]);

    const synced = await call("POST", "/api/catalog/sets/SV03.5/sync", { body: { language: "fr" }, key: null });
    expect([synced.status, synced.json]).toMatchObject([200, { setId: "sv03.5", cards: 1, errorCount: 0 }]);
    expect((await call("GET", "/api/catalog/cards?name=mew")).json.candidates[0]).toMatchObject({ name: "Mew-ex", setId: "sv03.5" });

    await call("POST", "/api/locations", { body: { code: "BOX-01" } });
    const mew = (await call("GET", "/api/catalog/cards?name=mew")).json.candidates[0];
    await call("POST", "/api/inventory/receive", {
      body: { variantId: mew.variants[0].id, condition: "NM", quantity: 3, locationCode: "BOX-01", unitCostCents: 0 },
    });
    const detail = await call("GET", "/api/catalog/sets/sv03.5?language=fr");
    expect(detail.json.set).toMatchObject({ id: "sv03.5", name: "151", cardsSynced: 1 });
    expect(detail.json.cards).toHaveLength(1);
    expect(detail.json.cards[0]).toMatchObject({ name: "Mew-ex", localNumber: "151", owned: 3 });
    expect(detail.json.cards[0].variants[0]).toMatchObject({ id: mew.variants[0].id, finish: "holo" });
    expect(detail.json.cards[0].variants[0].trendCents).toBeGreaterThan(0);
    // Mew-ex se vend 7,88 € sur la semaine et 7,32 € sur le mois : estimation d'après les ventes à 7,60 €, fiable.
    expect(detail.json.cards[0].variants[0].estimate).toMatchObject({
      cents: 760, variantAmbiguous: false,
      sales: { cents: 760, confidence: "HIGH", sales: [{ quoteType: "SOLD_AVG_7D", amountCents: 788 }, { quoteType: "SOLD_AVG_30D", amountCents: 732 }, { quoteType: "SOLD_AVG_1D", amountCents: 720 }] },
    });
    expect((await call("GET", "/api/catalog/sets/inconnue")).status).toBe(404);

    // Rejouer n'ajoute rien.
    await call("POST", "/api/catalog/sets/sv03.5/sync", { body: {}, key: null });
    const after = await call("GET", "/api/catalog/sets");
    expect(after.json.sets.find((x: { id: string }) => x.id === "sv03.5").cardsSynced).toBe(1);
    expect(after.json.sets[0].cardsSynced).toBeGreaterThan(0); // séries synchronisées en tête
  });

  it("reports an unknown set and an unreachable source distinctly", async () => {
    tcgdex = fakeClient([], {
      getSet: async (_lang, id) => {
        throw new Error(id === "nope" ? "TCGdex /fr/sets/nope → HTTP 404" : "fetch failed");
      },
      listSets: async () => {
        throw new Error("fetch failed");
      },
    });
    const unknown = await call("POST", "/api/catalog/sets/nope/sync", { body: {}, key: null });
    expect([unknown.status, unknown.json.error.code]).toEqual([404, "CATALOG_SET_NOT_FOUND"]);
    const down = await call("POST", "/api/catalog/sets/swsh3/sync", { body: {}, key: null });
    expect([down.status, down.json.error.code]).toEqual([502, "CATALOG_SOURCE_UNAVAILABLE"]);
    expect((await call("POST", "/api/catalog/sets/refresh", { body: {}, key: null })).status).toBe(502);
    expect((await call("POST", "/api/catalog/sets/bad id!/sync", { body: {}, key: null })).status).toBe(400);
  });
});

describe("pricing", () => {
  it("counts eBay fees and a sale's supplies in the minimum price of a single card (#162)", async () => {
    const settings = (await call("GET", "/api/pricing/settings")).json;
    expect(settings).toMatchObject({ sellerStatus: "PROFESSIONAL", feeBasisPoints: 1122, feePerSaleCents: 42, feePerListingCents: 0 });
    // Fournitures d'une vente : sleeve, top-loader et enveloppe d'une lettre.
    expect((await call("GET", "/api/pricing/sale-cost")).json).toEqual({ saleCostCents: 0 });
    await call("PUT", "/api/shipping-costs", { body: { postage: { LETTER_UNTRACKED: 100, LETTER_TRACKED: null, PARCEL_TRACKED: null }, supplies: { sleeveCents: 5, toploaderCents: 15, envelopeCents: 20 } } });
    expect((await call("GET", "/api/pricing/sale-cost")).json).toEqual({ saleCostCents: 40 });
    // Particulier : sans frais ; des frais impossibles sont refusés.
    const saved = await call("PUT", "/api/pricing/settings", { body: { ...settings, sellerStatus: "PRIVATE", feeBasisPoints: 0, feePerSaleCents: 0 } });
    expect(saved.json.settings).toMatchObject({ sellerStatus: "PRIVATE", feeBasisPoints: 0, feePerSaleCents: 0 });
    expect((await call("PUT", "/api/pricing/settings", { body: { ...settings, feeBasisPoints: 9000 } })).status).toBe(400);
    // Un client qui n'envoie pas les frais garde ceux d'un professionnel.
    const { sellerStatus: _s, feeBasisPoints: _f, feePerSaleCents: _p, feePerListingCents: _l, ...older } = settings;
    expect((await call("PUT", "/api/pricing/settings", { body: older })).json.settings).toMatchObject({ sellerStatus: "PROFESSIONAL", feeBasisPoints: 1122 });
  });

  it("prices a card at intake from the imported quote, lists it, and records a manual decision", async () => {
    tcgdex = fakeClient(["sv03.5-151"].map(card));
    await call("POST", "/api/catalog/sets/sv03.5/sync", { body: {}, key: null });
    const mew = (await call("GET", "/api/catalog/cards?name=mew")).json.candidates[0];
    const variantId = mew.variants[0].id as string;

    // Une cotation ancienne donne une estimation, mais qui part en revue.
    await sql`update price_snapshots set observed_at = now() - interval '40 days'`;
    const preview = await call("GET", `/api/pricing/variants/${variantId}?condition=EX`);
    expect(preview.json.reasons).toContain("STALE_REFERENCE");
    expect(preview.json.suggestedCents).toBeGreaterThan(0);
    await sql`update price_snapshots set observed_at = now() - interval '1 day'`;
    const fresh = (await call("GET", `/api/pricing/variants/${variantId}?condition=NM`)).json;
    // Le prix part des ventes réussies : 7,88 € sur la semaine, 7,32 € sur le mois.
    expect(fresh).toMatchObject({
      reasons: [], category: "SINGLE", suggestedCents: 760,
      reference: { quoteType: "SOLD_ESTIMATE", amountCents: 760 }, sales: { cents: 760, confidence: "HIGH" },
    });
    // Il se place dans la fourchette des ventes, entre ce qui part tout de suite et le plus haut soutenu.
    expect(fresh.market.liquidCents).toBeLessThanOrEqual(fresh.suggestedCents);
    expect(fresh.suggestedCents).toBeLessThanOrEqual(fresh.market.richCents);

    await call("POST", "/api/locations", { body: { code: "BOX-01" } });
    const received = await call("POST", "/api/inventory/receive", {
      body: { variantId, condition: "NM", quantity: 2, locationCode: "BOX-01", unitCostCents: 200 },
    });
    // Rien ne fait douter : le prix est posé d'office à l'entrée en stock.
    expect(received.json.pricing).toMatchObject({ category: "SINGLE", targetPriceCents: fresh.suggestedCents, priceSource: "AUTO", reasons: [], onHand: 2 });

    const queue = await call("GET", "/api/pricing/offers?status=ALL");
    expect(queue.json).toMatchObject({ reviewCount: 0, allCount: 1, items: [{ offerId: received.json.offer.id, card: { name: "Mew-ex" } }] });
    expect((await call("GET", "/api/inventory/summary")).json).toMatchObject({ marketValueCents: 2 * fresh.suggestedCents, unpricedCards: 0 });

    const decided = await call("POST", `/api/pricing/offers/${received.json.offer.id}/price`, { body: { targetPriceCents: 900, category: "SINGLE" }, key: null });
    expect(decided.json).toMatchObject({ targetPriceCents: 900, floorPriceCents: 720, category: "SINGLE", priceSource: "MANUAL", reasons: [] });
    expect((await call("GET", "/api/pricing/offers?status=REVIEW")).json.reviewCount).toBe(0);
    expect((await call("GET", `/api/inventory/${received.json.stockItem.id}`)).json.offer).toMatchObject({ targetPriceCents: 900, floorPriceCents: 720, priceSource: "MANUAL" });
    expect((await call("GET", "/api/inventory/summary")).json.marketValueCents).toBe(1800);

    const bad = await call("POST", `/api/pricing/offers/${received.json.offer.id}/price`, { body: { targetPriceCents: 500, floorPriceCents: 600, category: "LOT" }, key: null });
    expect([bad.status, bad.json.error.code]).toEqual([422, "FLOOR_ABOVE_TARGET"]);
  });

  it("reads and replaces the rules, repricing existing offers", async () => {
    const settings = (await call("GET", "/api/pricing/settings")).json;
    expect(settings).toMatchObject({ strategy: "BALANCED", singleFromCents: 1500, conditionPercent: { EX: 80 }, roundFromCents: 1000, roundStepCents: 100 });
    const saved = await call("PUT", "/api/pricing/settings", { body: { ...settings, maxAgeDays: 30, strategy: "FAST" } });
    expect(saved.json).toMatchObject({ settings: { maxAgeDays: 30, strategy: "FAST" }, repriced: 0 });
    expect((await call("PUT", "/api/pricing/settings", { body: { ...settings, strategy: "YOLO" } })).status).toBe(400);
    const invalid = await call("PUT", "/api/pricing/settings", { body: { ...settings, lotBelowCents: 1 } });
    expect([invalid.status, invalid.json.error.code]).toEqual([422, "INVALID_PRICING_SETTINGS"]);
    expect(typeof invalid.json.error.details.reason).toBe("string");
    expect((await call("PUT", "/api/pricing/settings", { body: { basis: "LISTED_TREND" } })).status).toBe(400);
    expect((await call("POST", "/api/pricing/recompute", { key: null })).json).toEqual({ repriced: 0 });
  });
});

describe("photos", () => {
  it("keeps the scan photo and attaches front and back to the position created from it", async () => {
    await call("POST", "/api/locations", { body: { code: "BOX-01" } });
    const scanned = await scan();
    expect(scanned.json.photo).toMatchObject({ kind: "SCAN_FRONT", url: expect.stringMatching(/^data:image\/jpeg;base64,/) });
    const back = await call("POST", "/api/photos?kind=SCAN_BACK", { body: new Uint8Array([0xff, 0xd8, 0xff, 0x00]), headers: { "Content-Type": "image/jpeg" }, key: null });
    expect([back.status, back.json.kind]).toEqual([201, "SCAN_BACK"]);

    const body = { variantId: scanned.json.suggestedVariantId, condition: "NM", quantity: 1, locationCode: "BOX-01", unitCostCents: 0 };
    const received = await call("POST", "/api/inventory/receive", { body: { ...body, photoIds: [scanned.json.photo.id, back.json.id] } });
    const detail = await call("GET", `/api/inventory/${received.json.stockItem.id}`);
    expect(detail.json.photos.map((p: { kind: string }) => p.kind)).toEqual(["SCAN_BACK", "SCAN_FRONT"]);
    expect(detail.json.photos[1]).toMatchObject({ id: scanned.json.photo.id, offerId: received.json.offer.id });

    // Une photo déjà rattachée ne suit pas une autre entrée en stock.
    const second = await call("POST", "/api/inventory/receive", { body: { ...body, photoIds: [scanned.json.photo.id] } });
    expect((await call("GET", `/api/inventory/${second.json.stockItem.id}`)).json.photos).toEqual([]);
    expect((await call("POST", "/api/photos", { body: new Uint8Array(0), headers: { "Content-Type": "image/jpeg" }, key: null })).status).toBe(400);
    expect((await call("POST", "/api/photos", { body: new Uint8Array(4), headers: { "Content-Type": "application/pdf" }, key: null })).status).toBe(415);
  });
});

describe("listings", () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0x01]);
  const upload = (query: string, body = jpeg) => call("POST", `/api/photos?${query}`, { body, headers: { "Content-Type": "image/jpeg" }, key: null });

  it("renders the listing of a sellable offer and composes one listing photo per scan", async () => {
    await call("POST", "/api/locations", { body: { code: "BOX-01" } });
    const scanned = await scan();
    const received = await call("POST", "/api/inventory/receive", {
      body: { variantId: scanned.json.suggestedVariantId, condition: "NM", quantity: 1, locationCode: "BOX-01", unitCostCents: 0, photoIds: [scanned.json.photo.id] },
    });

    const settings = await call("GET", "/api/listings/settings");
    expect(settings.json.titleTemplate).toContain("{nom}");
    const saved = await call("PUT", "/api/listings/settings", { body: { ...settings.json, titleTemplate: "{nom} {numero} {etat} | {variante}" } });
    expect(saved.status).toBe(200);
    expect((await call("PUT", "/api/listings/settings", { body: { ...settings.json, titleTemplate: "" } })).status).toBe(422);
    expect((await call("PUT", "/api/listings/settings", { body: { ...settings.json, extra: true } })).status).toBe(400);

    // Le visuel d'annonce hérite de l'offre du scan ; le recomposer remplace le précédent.
    expect((await upload("kind=LISTING")).status).toBe(400);
    expect((await upload(`kind=LISTING&source=${crypto.randomUUID()}`)).status).toBe(404);
    const first = await upload(`kind=LISTING&source=${scanned.json.photo.id}`);
    expect(first.json).toMatchObject({ kind: "LISTING", offerId: received.json.offer.id, sourcePhotoId: scanned.json.photo.id });
    const second = await upload(`kind=LISTING&source=${scanned.json.photo.id}`, new Uint8Array([0xff, 0xd8, 0xff, 0x02]));
    const content = await app.request(`/api/photos/${second.json.id}/content`, { headers: { Authorization: `Bearer ${TOKEN}` } });
    expect([content.status, content.headers.get("content-type")]).toEqual([200, "image/jpeg"]);
    expect([...new Uint8Array(await content.arrayBuffer())]).toEqual([0xff, 0xd8, 0xff, 0x02]);

    const offers = await call("GET", "/api/listings/offers");
    expect(offers.json.total).toBe(1);
    expect(offers.json.items[0].text.title).toBe("Fouinar 136/189 NM | Reverse");
    expect(offers.json.items[0].photos.map((p: { kind: string; id: string }) => [p.kind, p.id])).toEqual([["LISTING", second.json.id], ["SCAN_FRONT", scanned.json.photo.id]]);
  });

  it("stores a background image and accepts it in the photo style", async () => {
    const background = await upload("kind=BACKGROUND");
    expect([background.status, background.json.kind]).toEqual([201, "BACKGROUND"]);
    const settings = (await call("GET", "/api/listings/settings")).json;
    const saved = await call("PUT", "/api/listings/settings", {
      body: { ...settings, photo: { ...settings.photo, background: { type: "image", photoId: background.json.id } } },
    });
    expect(saved.json.photo.background).toEqual({ type: "image", photoId: background.json.id });
  });
});

describe("scan batches", () => {
  const jpeg = (byte: number) => new Uint8Array([0xff, 0xd8, 0xff, byte]);
  const upload = (path: string, byte = 1) => call("POST", path, { body: jpeg(byte), headers: { "Content-Type": "image/jpeg" }, key: null });

  it("stores each scanned card at its rank, lets the review fix it, then receives the batch in order", async () => {
    await call("POST", "/api/locations", { body: { code: "BOITE-07" } });
    expect((await call("POST", "/api/scan-batches", { body: { locationCode: "NOPE" } })).status).toBe(404);
    const batch = (await call("POST", "/api/scan-batches", { body: { locationCode: "BOITE-07", unitCostCents: 10 } })).json;

    const first = await upload(`/api/scan-batches/${batch.id}/items?position=1&fileName=scan_1.jpg`);
    expect([first.status, first.json.sure, first.json.card.name, first.json.frontPhoto.url.slice(0, 15)]).toEqual([201, true, "Fouinar", "data:image/jpeg"]);
    // Le même rang renvoyé (page rechargée) : pas de nouvelle lecture, pas de doublon.
    const replay = await upload(`/api/scan-batches/${batch.id}/items?position=1&fileName=scan_1.jpg`, 9);
    expect([replay.status, replay.json.id]).toEqual([200, first.json.id]);
    expect((await upload(`/api/scan-items/${first.json.id}/back`, 2)).json.backPhoto).not.toBeNull();

    // Lecture en panne : la carte est gardée à son rang, à identifier à la main.
    recognize = async () => { throw new Error("vision down"); };
    const second = await upload(`/api/scan-batches/${batch.id}/items?position=2&fileName=scan_2.jpg`);
    expect([second.status, second.json.card, second.json.scanError]).toEqual([201, null, "SCAN_UNAVAILABLE"]);

    expect((await call("POST", `/api/scan-batches/${batch.id}/receive`)).json.error).toMatchObject({ code: "BATCH_NOT_READY", details: { positions: [1, 2] } });
    await call("PATCH", `/api/scan-batches/${batch.id}`, { body: { defaultCondition: "NM" } });
    const fixed = await call("PATCH", `/api/scan-items/${second.json.id}`, { body: { catalogCardId: first.json.card.id, variantId: first.json.card.variants[0].id, condition: "GD" } });
    expect(fixed.json).toMatchObject({ ready: true, condition: "GD" });

    const received = await call("POST", `/api/scan-batches/${batch.id}/receive`);
    expect(received.json).toMatchObject({ received: 2, batch: { counts: { items: 2, received: 2, toReview: 0 } } });
    const detail = await call("GET", `/api/scan-batches/${batch.id}`);
    expect(detail.json.items.map((i: { unitSku: string }) => i.unitSku)).toEqual([received.json.firstSku, received.json.lastSku]);
    const position = await call("GET", `/api/inventory/${received.json.firstSku}`);
    expect(position.json).toMatchObject({ locationCode: "BOITE-07", unitCostCents: 10 });
    expect(position.json.photos).toHaveLength(2);
    expect(position.json.offer.suggestedPriceCents).not.toBeNull(); // tarifée à l'entrée
    expect((await call("GET", "/api/scan-batches")).json.batches[0].receivedAt).not.toBeNull();
  });
});

describe("stock bulk actions", () => {
  it("validates drafts, moves every position and accepts suggested prices for a selection, leaving the rest alone", async () => {
    for (const code of ["BOX-01", "BOX-02"]) await call("POST", "/api/locations", { body: { code } });
    const fouinar = await fouinarReverse();
    const dracaufeu = (await call("GET", "/api/catalog/cards?name=dracaufeu")).json.candidates[0].variants[0].id as string;
    const draft = await call("POST", "/api/inventory/receive", { body: { variantId: fouinar, condition: "EX", quantity: 1, locationCode: "BOX-01", unitCostCents: 0, draft: true } });
    const active = await call("POST", "/api/inventory/receive", { body: { variantId: dracaufeu, condition: "NM", quantity: 2, locationCode: "BOX-01", unitCostCents: 0 } });
    const offerIds = [draft.json.offer.id, active.json.offer.id] as string[];
    const bulk = (body: unknown) => call("POST", "/api/stock/bulk", { body });

    expect((await bulk({ action: "ACTIVATE", offerIds })).json).toEqual({ affected: 1 });
    expect((await bulk({ action: "ACTIVATE", offerIds })).json).toEqual({ affected: 0 });

    expect((await bulk({ action: "MOVE", offerIds, locationCode: "BOX-02" })).json).toEqual({ affected: 2 });
    expect((await bulk({ action: "MOVE", offerIds, locationCode: "BOX-02" })).json).toEqual({ affected: 0 });
    const stock = (await call("GET", "/api/stock")).json.items as { locations: string[]; draft: number }[];
    expect(stock.map((r) => [r.locations, r.draft])).toEqual([[["BOX-02"], 0], [["BOX-02"], 0]]);

    await sql`update offers set target_price_cents = null where id in ${sql(offerIds)}`;
    const suggested = await sql<{ n: number }[]>`select count(*)::int as n from offers where id in ${sql(offerIds)} and suggested_price_cents is not null`;
    expect((await bulk({ action: "ACCEPT_PRICE", offerIds })).json).toEqual({ affected: suggested[0]!.n });
    const priced = await sql<{ target: number | null; suggested: number | null }[]>`
      select target_price_cents as target, suggested_price_cents as suggested from offers where id in ${sql(offerIds)}`;
    for (const o of priced) expect(o.target).toBe(o.suggested);

    expect((await bulk({ action: "MOVE", offerIds })).status).toBe(400);
    expect((await bulk({ action: "MOVE", offerIds, locationCode: "NOWHERE" })).status).toBe(404);
  });
});

describe("variant confirmed by the seller", () => {
  it("lets a card of a recent set, whose variant the catalogue cannot confirm yet, be confirmed card in hand and listed (#164)", async () => {
    await call("POST", "/api/locations", { body: { code: "BOX-01" } });
    const { candidates } = (await call("GET", "/api/catalog/cards?name=fouinar")).json;
    const variantId = candidates[0].variants[0].id;
    // Série récente : TCGdex n'a pas encore publié ses finitions.
    await sql`update card_variants set incomplete = true where id = ${variantId}`;
    const scanned = await scan();
    const received = await call("POST", "/api/inventory/receive", {
      body: { variantId, condition: "NM", quantity: 1, locationCode: "BOX-01", unitCostCents: 0, photoIds: [scanned.json.photo.id] },
    });
    const offerId = received.json.offer.id;
    await call("PUT", "/api/channels/ebay", { body: { mode: "SIMULATION" } });

    const before = (await call("GET", `/api/stock/${offerId}`)).json;
    expect(before.missing).toContain("VARIANT");
    expect(before.priceReasons).toContain("VARIANT_INCOMPLETE");
    expect((await call("POST", `/api/listings/offers/${offerId}/publish`, { body: { channel: "ebay" } })).json.error.code).toBe("LISTING_NOT_READY");

    const confirmed = await call("POST", `/api/stock/${offerId}/variant/confirm`, { key: null });
    expect(confirmed.json.missing).toEqual([]);
    expect(confirmed.json.priceReasons).not.toContain("VARIANT_INCOMPLETE");
    expect((await call("POST", `/api/listings/offers/${offerId}/publish`, { body: { channel: "ebay" } })).json.status).toBe("ACTIVE");
    // Le catalogue commun n'est pas touché ; la confirmation est tracée.
    expect((await sql<{ incomplete: boolean }[]>`select incomplete from card_variants where id = ${variantId}`)[0]!.incomplete).toBe(true);
    expect(await sql`select 1 from audit_events where action = 'offer_variant_confirmed' and entity_id = ${offerId}`).toHaveLength(1);
    expect((await call("POST", `/api/stock/${crypto.randomUUID()}/variant/confirm`, { key: null })).status).toBe(404);
  });
});

describe("photos added after the fact", () => {
  it("lets a card that entered stock without a photo get one later, which unblocks its listing, and removes it again", async () => {
    await call("POST", "/api/locations", { body: { code: "BOX-01" } });
    const { candidates } = (await call("GET", "/api/catalog/cards?name=fouinar")).json;
    const received = await call("POST", "/api/inventory/receive", {
      body: { variantId: candidates[0].variants[0].id, condition: "NM", quantity: 1, locationCode: "BOX-01", unitCostCents: 0 },
    });
    const offerId = received.json.offer.id;
    await call("PUT", "/api/channels/ebay", { body: { mode: "SIMULATION" } });
    const jpeg = { body: new Uint8Array([0xff, 0xd8, 0xff, 5]), headers: { "Content-Type": "image/jpeg" }, key: null };

    expect((await call("GET", `/api/stock/${offerId}`)).json.missing).toEqual(["PHOTO"]);
    expect((await call("POST", `/api/listings/offers/${offerId}/publish`, { body: { channel: "ebay" } })).json.error.code).toBe("LISTING_NOT_READY");
    expect((await call("POST", `/api/stock/${crypto.randomUUID()}/photos`, jpeg)).status).toBe(404);

    const added = await call("POST", `/api/stock/${offerId}/photos?kind=SCAN_FRONT`, jpeg);
    expect([added.status, added.json.kind, added.json.offerId, added.json.stockItemId]).toEqual([201, "SCAN_FRONT", offerId, received.json.stockItem.id]);
    const detail = (await call("GET", `/api/stock/${offerId}`)).json;
    expect([detail.missing, detail.photos.length, detail.photoUrl]).toEqual([[], 1, added.json.url]);
    expect((await call("POST", `/api/listings/offers/${offerId}/publish`, { body: { channel: "ebay" } })).json.status).toBe("ACTIVE");

    // Le visuel d'annonce tiré de la photo part avec elle.
    await call("POST", `/api/photos?kind=LISTING&source=${added.json.id}`, jpeg);
    expect((await call("DELETE", `/api/photos/${added.json.id}`, { key: null })).status).toBe(200);
    expect((await call("GET", `/api/stock/${offerId}`)).json).toMatchObject({ photos: [], missing: ["PHOTO"] });
    expect((await call("DELETE", `/api/photos/${added.json.id}`, { key: null })).status).toBe(404);
  });
});

describe("purchases", () => {
  it("watches a card with a target price, lists it with each platform's price, and finds deals", async () => {
    tcgdex = fakeClient(["sv03.5-151"].map(card));
    await call("POST", "/api/catalog/sets/sv03.5/sync", { body: {}, key: null });
    const mew = (await call("GET", "/api/catalog/cards?name=mew")).json.candidates[0];
    const variantId = mew.variants[0].id as string;

    // Achats est en test (#185) : sans accès anticipé, ses routes répondent 403 BETA_ONLY ; la fiche d'une carte reste ouverte.
    expect((await call("GET", "/api/watchlist")).json.error.code).toBe("BETA_ONLY");
    expect((await call("POST", "/api/watchlist", { body: { variantId }, key: null })).status).toBe(403);
    expect((await call("PATCH", `/api/watchlist/${crypto.randomUUID()}`, { body: { targetCents: null }, key: null })).status).toBe(403);
    expect((await call("DELETE", `/api/watchlist/${crypto.randomUUID()}`, { key: null })).status).toBe(403);
    expect((await call("GET", "/api/deals")).status).toBe(403);
    expect((await call("GET", "/api/catalog/search?q=mew")).status).toBe(403);
    expect((await call("GET", "/api/purchases/trending")).status).toBe(403);
    expect((await call("GET", `/api/cards/${mew.catalogCardId}`)).json.variants[0].watched).toBeNull();
    await setBeta(true);

    const watched = await call("POST", "/api/watchlist", { body: { variantId, targetCents: 500 }, key: null });
    expect(watched.status).toBe(201);
    const list = (await call("GET", "/api/watchlist")).json;
    // Mew-ex : ventes 7,88 € / 7,32 €, annonce la moins chère 2,98 €, TCGplayer 6,79 $.
    expect(list.items[0]).toMatchObject({
      targetCents: 500, card: { name: "Mew-ex" },
      cardmarket: { sales: { cents: 760 }, lowCents: 298 }, tcgplayer: { marketCents: 679 }, alerts: ["TARGET_REACHED"],
    });
    expect(list.alerts).toBe(1);
    expect((await call("PATCH", `/api/watchlist/${watched.json.id}`, { body: { targetCents: null }, key: null })).status).toBe(200);
    expect((await call("POST", "/api/watchlist", { body: { variantId, targetCents: -1 }, key: null })).status).toBe(400);

    // Relevé de la veille (synchronisé par le test) : 7,60 € vendu, annonce à 2,98 € — sous 10 € par défaut, visible à partir de 5 €.
    await sql`update price_snapshots set observed_at = now() - interval '1 day'`;
    const isMew = (d: { variantId: string }) => d.variantId === variantId;
    expect((await call("GET", "/api/deals")).json.deals.some(isMew)).toBe(false);
    const deals = (await call("GET", "/api/deals?minCents=500")).json;
    expect(deals.deals.find(isMew)).toMatchObject({ estimateCents: 760, lowCents: 298, discountPercent: 61, watchedId: watched.json.id });
    expect((await call("GET", "/api/deals?minDiscount=200")).status).toBe(400);

    // Recherche libre : une ligne par variante, avec son prix et son suivi ; les plus grosses cartes du moment.
    const found = (await call("GET", "/api/catalog/search?q=mew%20151")).json.results;
    expect(found).toMatchObject([{ variantId, name: "Mew-ex", estimate: { cents: 760 }, watchedId: watched.json.id }]);
    expect((await call("GET", "/api/catalog/search?q=m")).json.results).toEqual([]);
    // Cartes demandées : Dracaufeu (Set de Base) s'est vendu la veille, 454 € sur la semaine contre 410 € sur le mois : +11 %.
    const trending = (await call("GET", "/api/purchases/trending?limit=5")).json.cards;
    expect(trending[0]).toMatchObject({ card: { name: "Dracaufeu" }, trendPercent: 11 });
    expect(trending.map((t: { card: { name: string } }) => t.card.name)).not.toContain("Mew-ex"); // moins de 10 €

    // Fiche de la carte : variantes avec leurs prix sur chaque plateforme et leur suivi.
    const page = (await call("GET", `/api/cards/${mew.catalogCardId}`)).json;
    expect(page.card).toMatchObject({ name: "Mew-ex", setName: "151", localNumber: "151" });
    expect(page.variants).toMatchObject([{ id: variantId, prices: { cardmarket: { sales: { cents: 760 }, lowCents: 298 }, tcgplayer: { marketCents: 679 } }, watched: { id: watched.json.id } }]);
    expect(page).toMatchObject({ offers: [], copies: [], sales: [], totals: { copies: 0 } });
    expect((await call("GET", `/api/cards/${crypto.randomUUID()}`)).status).toBe(404);

    expect((await call("DELETE", `/api/watchlist/${watched.json.id}`, { key: null })).status).toBe(200);
    expect((await call("DELETE", `/api/watchlist/${watched.json.id}`, { key: null })).status).toBe(404);
  });
});

describe("application settings", () => {
  it("remembers the onboarding progress and the way cards come in", async () => {
    const blank = { slipPaper: "ROLL_80", seller: { name: "", address: "", legal: "" }, notifications: { sales: true, watched: true, publications: true, supplies: true, reviews: true }, reviewMessage: "", ebayDeals: { discountPercent: 20 }, slipFooter: true };
    expect((await call("GET", "/api/app-settings")).json).toEqual({ onboardingDone: false, intakeMode: null, ...blank });
    expect((await call("PUT", "/api/app-settings", { body: { intakeMode: "CAMERA" } })).json).toEqual({ onboardingDone: false, intakeMode: "CAMERA", ...blank });
    expect((await call("PUT", "/api/app-settings", { body: { onboardingDone: true } })).json).toEqual({ onboardingDone: true, intakeMode: "CAMERA", ...blank });
    expect((await call("PUT", "/api/app-settings", { body: { intakeMode: "FAX" } })).status).toBe(400);
    // Papier de l'imprimante et en-tête des bons de livraison.
    const seller = { name: "Cartes du Rhône", address: "3 quai Victor Augagneur\n69003 Lyon", legal: "SIRET 000 000 000 00000" };
    expect((await call("PUT", "/api/app-settings", { body: { slipPaper: "LABEL_100X150", seller } })).json).toMatchObject({ intakeMode: "CAMERA", slipPaper: "LABEL_100X150", seller });
    expect((await call("PUT", "/api/app-settings", { body: { slipPaper: "A5" } })).status).toBe(400);
    // Encart de l'édition au pied des bons (#306) : le vendeur le retire, la préparation des envois le suit.
    expect((await call("PUT", "/api/app-settings", { body: { slipFooter: false } })).json).toMatchObject({ slipFooter: false, seller });
    expect((await call("GET", "/api/orders/preparation")).json).toMatchObject({ slipFooter: false });
  });
});

describe("scheduled publications", () => {
  it("plans ready offers day by day, publishes what is due with the promo image last, and cancels the rest", async () => {
    await call("POST", "/api/locations", { body: { code: "BOX-01" } });
    const scanned = await scan();
    const received = await call("POST", "/api/inventory/receive", {
      body: { variantId: scanned.json.suggestedVariantId, condition: "NM", quantity: 1, locationCode: "BOX-01", unitCostCents: 0, photoIds: [scanned.json.photo.id] },
    });
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());

    expect((await call("POST", "/api/publications/plan", { body: { channel: "ebay", startOn: today, perDay: 10 } })).status).toBe(409);
    await call("PUT", "/api/channels/ebay", { body: { mode: "SIMULATION" } });
    expect((await call("POST", "/api/publications/plan", { body: { channel: "ebay", startOn: "2020-01-01", perDay: 10 } })).status).toBe(422);

    const promo = await call("POST", "/api/photos?kind=PROMO", { body: new Uint8Array([0xff, 0xd8, 0xff, 7]), headers: { "Content-Type": "image/jpeg" }, key: null });
    const settings = (await call("GET", "/api/listings/settings")).json;
    expect(settings.promoPhotoId).toBeNull();
    expect((await call("PUT", "/api/listings/settings", { body: { ...settings, promoPhotoId: promo.json.id } })).json.promoPhotoId).toBe(promo.json.id);
    expect((await call("PUT", "/api/listings/settings", { body: { ...settings, promoPhotoId: scanned.json.photo.id } })).status).toBe(422);

    // La carte de test vaut 0,35 € : trop peu pour une vente seule, frais compris, la mise en ligne planifiée la laisse
    // de côté (#162). Un prix décidé à la main la remet dans le plan.
    expect((await call("POST", "/api/publications/plan", { body: { channel: "ebay", startOn: today, perDay: 10 } })).json).toMatchObject({ planned: 0 });
    await call("POST", `/api/pricing/offers/${received.json.offer.id}/price`, { body: { targetPriceCents: 1000 }, key: null });
    const plan = await call("POST", "/api/publications/plan", { body: { channel: "ebay", startOn: today, perDay: 10 } });
    expect(plan.json).toMatchObject({ planned: 1, days: 1, firstDay: today });
    expect((await call("GET", "/api/publications")).json).toMatchObject({ pending: 1, days: [{ plannedOn: today, count: 1, cardNames: ["Fouinar"] }] });
    expect((await call("GET", "/api/stock")).json.items[0].planned).toMatchObject({ channel: "ebay", plannedOn: today });

    expect((await call("POST", "/api/publications/run")).json).toEqual({ published: 1, failed: 0, postponed: 0, packsAdded: 0 });
    const stock = (await call("GET", "/api/stock")).json.items[0];
    expect([stock.status, stock.planned, stock.offerId]).toEqual(["LISTED", null, received.json.offer.id]);
    expect((await call("POST", "/api/publications/cancel", { body: {} })).json).toEqual({ cancelled: 0 });
  });

  it("publishes a selection right away, planned or not: a planned publication is done today, the rest is reported card by card (#184)", async () => {
    await call("POST", "/api/locations", { body: { code: "BOX-01" } });
    const offers: string[] = [];
    for (const condition of ["NM", "EX", "GD"]) {
      const scanned = await scan();
      // La troisième entre en stock sans photo : elle ne peut pas être publiée.
      const photoIds = condition === "GD" ? [] : [scanned.json.photo.id];
      offers.push((await call("POST", "/api/inventory/receive", {
        body: { variantId: scanned.json.suggestedVariantId, condition, quantity: 1, locationCode: "BOX-01", unitCostCents: 0, photoIds },
      })).json.offer.id);
    }
    const [planned, free, nophoto] = offers as [string, string, string];
    for (const id of [planned, free]) await call("POST", `/api/pricing/offers/${id}/price`, { body: { targetPriceCents: 1000 }, key: null });
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
    const later = (() => { const d = new Date(`${today}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 5); return d.toISOString().slice(0, 10); })();

    // Canal coupé : la sélection est refusée d'emblée.
    expect((await call("POST", "/api/publications/publish", { body: { offerIds: [planned, free], channel: "ebay" } })).json.error.code).toBe("CHANNEL_DISABLED");
    await call("PUT", "/api/channels/ebay", { body: { mode: "SIMULATION" } });
    expect((await call("POST", "/api/publications/plan", { body: { offerIds: [planned], channel: "ebay", startOn: later, perDay: 10 } })).json).toMatchObject({ planned: 1 });

    // Les cartes prêtes sans mise en ligne planifiée, et leur nombre.
    const ready = (await call("GET", "/api/stock?status=READY&planned=false")).json;
    expect([ready.items.map((r: { offerId: string }) => r.offerId).sort(), ready.total, ready.counts.READY]).toEqual([[free, nophoto].sort(), 2, 2]);
    expect((await call("GET", "/api/stock?status=READY&planned=true")).json.items.map((r: { offerId: string }) => r.offerId)).toEqual([planned]);

    // Une carte sans photo ne passe pas ; les autres partent, celle qui était planifiée est faite aujourd'hui.
    const run = await call("POST", "/api/publications/publish", { body: { offerIds: [planned, free, nophoto, free], channel: "ebay" } });
    expect(run.json).toEqual({ published: 2, postponed: 0, failed: [{ offerId: nophoto, code: "LISTING_NOT_READY", message: expect.any(String) }], packsAdded: 0 });
    expect((await call("GET", "/api/publications")).json).toMatchObject({ pending: 0, days: [] });
    const day = (await call("GET", `/api/publications/day/${today}`)).json.entries as { offerId: string; status: string }[];
    expect(day.map((e) => [e.offerId, e.status]).sort()).toEqual([[planned, "DONE"], [free, "PUBLISHED"]].sort());
    expect((await call("GET", `/api/publications/calendar?from=${today}&to=${later}`)).json.days).toEqual([{ date: today, planned: {}, published: 2, failed: 0 }]);

    // Une carte seule : l'erreur telle quelle, comme depuis la fiche.
    const one = await call("POST", "/api/publications/publish", { body: { offerIds: [nophoto], channel: "ebay" } });
    expect([one.status, one.json.error.code]).toEqual([422, "LISTING_NOT_READY"]);
    expect((await call("POST", "/api/publications/publish", { body: { offerIds: [], channel: "ebay" } })).status).toBe(400);
  });
});

describe("publication calendar", () => {
  it("shows planned, published and failed publications day by day, card by card, and moves or replans one", async () => {
    await call("POST", "/api/locations", { body: { code: "BOX-01" } });
    const offers: string[] = [];
    for (const condition of ["NM", "EX"]) {
      const scanned = await scan();
      offers.push((await call("POST", "/api/inventory/receive", {
        body: { variantId: scanned.json.suggestedVariantId, condition, quantity: 1, locationCode: "BOX-01", unitCostCents: 0, photoIds: [scanned.json.photo.id] },
      })).json.offer.id);
    }
    await call("PUT", "/api/channels/ebay", { body: { mode: "SIMULATION" } });
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
    const plus = (n: number) => { const d = new Date(`${today}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
    // Prix décidés à la main : la carte de test, à 0,35 €, ne se publierait pas seule (#162).
    for (const id of offers) await call("POST", `/api/pricing/offers/${id}/price`, { body: { targetPriceCents: 1000 }, key: null });
    expect((await call("POST", "/api/publications/plan", { body: { channel: "ebay", startOn: today, perDay: 1 } })).json).toMatchObject({ planned: 2, days: 2 });

    const calendar = async () => (await call("GET", `/api/publications/calendar?from=${today}&to=${plus(7)}`)).json.days;
    expect(await calendar()).toEqual([
      { date: today, planned: { ebay: 1 }, published: 0, failed: 0 },
      { date: plus(1), planned: { ebay: 1 }, published: 0, failed: 0 },
    ]);
    const tomorrow = (await call("GET", `/api/publications/day/${plus(1)}`)).json;
    expect(tomorrow.entries).toEqual([expect.objectContaining({ status: "PENDING", channel: "ebay", cardName: "Fouinar", setCode: "EB03", priceCents: expect.any(Number), photoUrl: expect.any(String) })]);

    // Avancée à aujourd'hui ; une date passée est refusée.
    const id = tomorrow.entries[0].id as string;
    expect((await call("PATCH", `/api/publications/${id}`, { body: { plannedOn: "2020-01-01" } })).status).toBe(422);
    expect((await call("PATCH", `/api/publications/${id}`, { body: { plannedOn: today } })).json).toEqual({ ok: true });
    expect(await calendar()).toEqual([{ date: today, planned: { ebay: 2 }, published: 0, failed: 0 }]);

    // Publiées : le jour les montre publiées ; un échec se replanifie.
    expect((await call("POST", "/api/publications/run")).json).toEqual({ published: 2, failed: 0, postponed: 0, packsAdded: 0 });
    expect(await calendar()).toEqual([{ date: today, planned: {}, published: 2, failed: 0 }]);
    expect((await call("GET", `/api/publications/day/${today}`)).json.entries.map((e: { status: string }) => e.status)).toEqual(["DONE", "DONE"]);
    expect((await call("PATCH", `/api/publications/${id}`, { body: { plannedOn: plus(2) } })).json.error.code).toBe("PUBLICATION_DONE");
    const [failed] = await sql<{ id: string }[]>`
      insert into scheduled_publications (offer_id, channel, planned_on, status, error_code, done_at)
      values (${offers[0]!}, 'ebay', ${today}, 'FAILED', 'LISTING_NOT_READY', now()) returning id`;
    expect((await calendar())[0]).toMatchObject({ failed: 1 });
    await call("PATCH", `/api/publications/${failed!.id}`, { body: { plannedOn: plus(3) } });
    expect((await calendar()).find((d: { date: string }) => d.date === plus(3))).toMatchObject({ planned: { ebay: 1 } });
    expect((await call("GET", `/api/publications/calendar?from=${plus(1)}&to=${today}`)).status).toBe(400);
  });
});

describe("statistics and price alerts", () => {
  it("refreshes the quotes of owned cards, exposes the dashboard and the price moves, and saves alert thresholds", async () => {
    await call("POST", "/api/locations", { body: { code: "BOX-01" } });
    const scanned = await scan();
    await call("POST", "/api/inventory/receive", { body: { variantId: scanned.json.suggestedVariantId, condition: "NM", quantity: 2, locationCode: "BOX-01", unitCostCents: 10 } });

    // Sont relevées la carte détenue et les « grosses » cartes du catalogue (Dracaufeu, coté plus de 10 €), pas les autres ;
    // la cotation du jour étant déjà connue, rien n'est ajouté en double.
    const refreshed = await call("POST", "/api/prices/refresh");
    expect(refreshed.json).toMatchObject({ cards: 2, pricesInserted: 0, errors: 0, remaining: 0, repriced: 0 });

    // Une cote plus ancienne et plus basse : la variation apparaît, et devient une alerte une fois le seuil abaissé.
    await sql`
      insert into price_snapshots (variant_id, source, quote_type, currency, amount_cents, observed_at)
      select variant_id, source, quote_type, currency, greatest(amount_cents - 5, 1), observed_at - interval '10 days'
        from price_snapshots where variant_id = ${scanned.json.suggestedVariantId} and quote_type = 'LISTED_TREND'`;
    const moves = await call("GET", "/api/stats/price-moves");
    expect(moves.json).toMatchObject({ alerts: 0, ownedVariants: 1, trackedVariants: 1, settings: { windowDays: 7, percent: 15, minChangeCents: 100 } });
    expect(moves.json.moves[0]).toMatchObject({ cardName: "Fouinar", quantity: 2, deltaCents: 5, alert: false });
    expect(moves.json.moves[0].series).toHaveLength(2);

    expect((await call("PUT", "/api/stats/alert-settings", { body: { windowDays: 0, percent: 5, minChangeCents: 1 } })).status).toBe(422);
    expect((await call("PUT", "/api/stats/alert-settings", { body: { windowDays: 7, percent: 5, minChangeCents: 1 } })).status).toBe(200);
    expect((await call("GET", "/api/stats/price-moves?alerts=true")).json).toMatchObject({ alerts: 1, moves: [{ cardName: "Fouinar", alert: true }] });

    const dashboard = await call("GET", "/api/stats/dashboard");
    expect(dashboard.json).toMatchObject({ stock: { cards: 2, costCents: 20 }, openOrders: 0, byChannel: [] });
    expect(dashboard.json.months).toHaveLength(6);
    expect(dashboard.json.topOffers[0]).toMatchObject({ cardName: "Fouinar", quantity: 2 });
  });
});

describe("what sells", () => {
  it("breaks recent sales down by set, price band, condition, delay and top cards, without cancelled sales", async () => {
    await call("POST", "/api/locations", { body: { code: "BOX-01" } });
    const fouinar = await fouinarReverse();
    const dracaufeu = (await call("GET", "/api/catalog/cards?name=dracaufeu")).json.candidates[0].variants[0].id as string;
    const receive = async (variantId: string, quantity: number, unitCostCents: number) =>
      (await call("POST", "/api/inventory/receive", { body: { variantId, condition: "NM", quantity, locationCode: "BOX-01", unitCostCents } })).json.offer.id as string;
    const cheap = await receive(fouinar, 3, 20);
    const rare = await receive(dracaufeu, 2, 5000);
    const sell = (offerId: string, qty: number, unitPriceCents: number) =>
      call("POST", "/api/orders", { body: { lines: [{ offerId, qty, unitPriceCents }], shippingMode: "HAND_DELIVERY" } });
    await sell(cheap, 2, 80);
    await sell(rare, 1, 12000);
    const cancelled = (await sell(cheap, 1, 80)).json.id as string;
    await call("POST", `/api/orders/${cancelled}/cancel`, { body: { reason: "Acheteur absent" } });

    const { status, json } = await call("GET", "/api/stats/sales?days=30");
    expect(status).toBe(200);
    expect(json.days).toBe(30);
    expect(json.totals).toMatchObject({
      orders: 2, cards: 3, revenueCents: 12160, marginCents: 12160 - 40 - 5000, averageCardCents: 4053, averageOrderCents: 6080, medianDaysToSell: 0,
    });
    // 3 vendues, 1 Fouinar et 1 Dracaufeu encore en stock (l'annulée est revenue) : 3 / 5.
    expect(json.totals.sellThroughPercent).toBe(60);
    expect(json.byPriceBand.map((b: { key: string; cards: number }) => [b.key, b.cards])).toEqual([["lt1", 2], ["1-5", 0], ["5-10", 0], ["10-20", 0], ["20-50", 0], ["gte50", 1]]);
    expect(json.byCondition).toEqual([{ key: "NM", label: "Near Mint", cards: 3, revenueCents: 12160 }]);
    expect(json.bySet.map((x: { key: string; cards: number; inStock: number }) => [x.key, x.cards, x.inStock])).toEqual([["swsh3", 2, 1], ["base1", 1, 1]]);
    expect(json.topCards[0]).toMatchObject({ name: "Fouinar", cards: 2, averageCents: 80 });
    expect(json.daysToSell[0]).toMatchObject({ key: "lt7", cards: 3 });
    expect(json.byWeekday).toHaveLength(7);
    expect(json.months).toHaveLength(12);
    // Jamais passées en ligne mais vendues en direct : les deux positions comptent comme mises en vente (3 + 2).
    expect(json.totals.listed).toBe(5);
    expect(json.months.at(-1)).toMatchObject({ cards: 3, revenueCents: 12160, listed: 5 });
    expect(json.previous).toEqual({ orders: 0, cards: 0, revenueCents: 0, listed: 0 });
    // Une carte reçue puis mise en ligne compte à sa mise en ligne ; une carte seulement en stock, pas encore.
    const listedLater = await receive(fouinar, 4, 20);
    await call("POST", "/api/inventory/receive", { body: { variantId: dracaufeu, condition: "LP", quantity: 1, locationCode: "BOX-01", unitCostCents: 100 } });
    await sql`insert into listings (offer_id, channel, price_cents, status) values (${listedLater}, 'ebay', 100, 'ACTIVE')`;
    expect((await call("GET", "/api/stats/sales?days=30")).json.totals.listed).toBe(9);
    expect((await call("GET", "/api/stats/sales?days=3")).status).toBe(400);
  });

  it("counts a sale on the weekday of the account's time zone (#218)", async () => {
    await call("POST", "/api/locations", { body: { code: "BOX-01" } });
    const offerId = (await call("POST", "/api/inventory/receive", { body: { variantId: await fouinarReverse(), condition: "NM", quantity: 1, locationCode: "BOX-01", unitCostCents: 20 } })).json.offer.id as string;
    const order = (await call("POST", "/api/orders", { body: { lines: [{ offerId, qty: 1, unitPriceCents: 80 }], shippingMode: "HAND_DELIVERY" } })).json.id as string;
    // Vendue à 3 h UTC : le matin à Paris, la veille au soir à New York.
    const at = new Date();
    at.setUTCHours(3, 0, 0, 0);
    if (at > new Date()) at.setUTCDate(at.getUTCDate() - 1);
    await sql`update orders set ordered_at = ${at} where id = ${order}`;
    const isoDay = at.getUTCDay() || 7;
    const weekdays = async () => ((await call("GET", "/api/stats/sales?days=30")).json.byWeekday as { weekday: number; orders: number }[]).filter((d) => d.orders > 0).map((d) => d.weekday);
    expect(await weekdays()).toEqual([isoDay]);
    await setTestTimezone(sql, "America/New_York");
    expect(await weekdays()).toEqual([isoDay === 1 ? 7 : isoDay - 1]);

    // De même pour les mois : vendue le 1er à 3 h UTC, elle compte dans le mois d'avant à New York.
    const first = new Date();
    first.setUTCDate(1);
    first.setUTCHours(3, 0, 0, 0);
    if (first > new Date()) first.setUTCMonth(first.getUTCMonth() - 1);
    await sql`update orders set ordered_at = ${first} where id = ${order}`;
    const before = new Date(first.getTime() - 86_400_000);
    const month = (d: Date) => d.toISOString().slice(0, 7);
    const months = async () => ((await call("GET", "/api/stats/sales?days=90")).json.months as { month: string; cards: number }[]).filter((m) => m.cards > 0).map((m) => m.month);
    expect(await months()).toEqual([month(before)]);
    await sql`update user_preferences set timezone = 'Europe/Paris'`;
    expect(await months()).toEqual([month(first)]);
  });
});

describe("sales channels", () => {
  it("runs the whole marketplace circuit in simulation: publish, direct sale lowers the listing, simulated order, end", async () => {
    await call("POST", "/api/locations", { body: { code: "BOX-01" } });
    const scanned = await scan();
    const received = await call("POST", "/api/inventory/receive", {
      body: { variantId: scanned.json.suggestedVariantId, condition: "NM", quantity: 3, locationCode: "BOX-01", unitCostCents: 0, photoIds: [scanned.json.photo.id] },
    });
    const offerId = received.json.offer.id;
    const listing = async () => (await call("GET", "/api/listings/offers")).json.items[0].listings[0];

    expect((await call("GET", "/api/channels")).json.channels.map((c: { id: string; mode: string }) => [c.id, c.mode])).toEqual([["ebay", "OFF"], ["cardtrader", "OFF"]]);
    expect((await call("POST", `/api/listings/offers/${offerId}/publish`, { body: { channel: "ebay" } })).status).toBe(409);
    expect((await call("PUT", "/api/channels/ebay", { body: { mode: "LIVE" } })).json.error.code).toBe("CHANNEL_NOT_CONFIGURED");
    expect((await call("PUT", "/api/channels/vinted", { body: { mode: "SIMULATION" } })).status).toBe(400);
    expect((await call("PUT", "/api/channels/ebay", { body: { mode: "SIMULATION" } })).json.channels[0].mode).toBe("SIMULATION");

    const published = await call("POST", `/api/listings/offers/${offerId}/publish`, { body: { channel: "ebay" } });
    expect(published.json).toMatchObject({ status: "ACTIVE", simulated: true, quantitySent: 3 });

    // Une vente directe retire aussitôt la carte de l'annonce.
    await call("POST", "/api/orders", { body: { lines: [{ offerId, qty: 1, unitPriceCents: 100 }], shippingMode: "HAND_DELIVERY" } });
    expect(await listing()).toMatchObject({ quantitySent: 2, status: "ACTIVE" });

    const order = await call("POST", `/api/listings/${published.json.id}/simulate-order`, { body: { qty: 2 } });
    expect([order.status, order.json.channel, order.json.stage, order.json.oversold, order.json.country]).toEqual([201, "ebay", "TO_PREPARE", false, null]);
    // Un acheteur fictif d'un autre pays : le pays de livraison suit la commande, pour ses documents (#227).
    expect((await call("POST", `/api/listings/${published.json.id}/simulate-order`, { body: { qty: 1, country: "Allemagne" } })).status).toBe(400);
    expect(await listing()).toMatchObject({ quantitySent: 0, status: "PAUSED" });
    expect((await call("GET", "/api/orders")).json.counts.TO_PREPARE).toBe(2);

    expect((await call("POST", `/api/listings/${published.json.id}/end`)).status).toBe(200);
    expect((await call("POST", `/api/listings/${published.json.id}/end`)).status).toBe(404);
    expect(await call("POST", "/api/channels/sync")).toMatchObject({ status: 200, json: { orders: 0, updated: 0, errors: 0 } });
  });

  it("says when the eBay application keys are missing, and keeps the eBay settings", async () => {
    expect((await call("GET", "/api/channels/ebay/connection")).json).toMatchObject({
      configured: false, account: null, missing: ["FULFILLMENT_POLICY", "PAYMENT_POLICY", "RETURN_POLICY", "LOCATION"],
    });
    expect((await call("POST", "/api/channels/ebay/connect")).json.error.code).toBe("CHANNEL_NOT_CONFIGURED");
    expect((await call("GET", "/api/channels/ebay/options")).status).toBe(409);
    const saved = await call("PUT", "/api/channels/ebay/settings", { body: { marketplaceId: "EBAY_DE", paymentPolicyId: "P1" } });
    expect(saved.json.settings).toMatchObject({ marketplaceId: "EBAY_DE", paymentPolicyId: "P1", categoryId: "183454" });
    expect((await call("PUT", "/api/channels/ebay/settings", { body: { marketplaceId: "EBAY_XX" } })).status).toBe(400);
    // Les réglages eBay ne changent rien au mode du canal.
    expect((await call("GET", "/api/channels")).json.channels[0]).toMatchObject({ mode: "OFF", liveAvailable: false, liveBlocker: null });
  });

  it("keeps the seller's eBay profile: read when the account connects, shown with the connection, read again on demand (#283)", async () => {
    // Faux eBay, compte et boutique fictifs.
    let score = 1234;
    let down = false;
    const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname === "/identity/v1/oauth2/token") return Response.json({ access_token: "access-1", expires_in: 7200, refresh_token: "refresh-1", refresh_token_expires_in: 47_304_000 });
      if (down) return new Response("", { status: 503 });
      if (url.pathname === "/commerce/identity/v1/user/") {
        return Response.json({ username: "cartes-de-sam", accountType: "BUSINESS", registrationMarketplaceId: "EBAY_FR", businessAccount: { name: "Cartes de Sam SARL" } });
      }
      const trading = new Headers(init?.headers).get("x-ebay-api-call-name");
      if (trading === "GetUser") {
        return new Response(`<GetUserResponse><Ack>Success</Ack><User><FeedbackScore>${score}</FeedbackScore><PositiveFeedbackPercent>99.8</PositiveFeedbackPercent>`
          + "<RegistrationDate>2015-03-14T09:26:53.000Z</RegistrationDate><UserID>cartes-de-sam</UserID>"
          + "<SellerInfo><StoreOwner>true</StoreOwner><StoreURL>https://www.ebay.fr/str/cartesdesam</StoreURL></SellerInfo></User></GetUserResponse>");
      }
      if (trading === "GetStore") {
        return new Response("<GetStoreResponse><Ack>Success</Ack><Store><Name>Les Cartes de Sam</Name><URL>https://www.ebay.fr/str/cartesdesam</URL>"
          + "<Logo><URL>https://i.ebayimg.com/images/g/demo/s-l140.png</URL></Logo></Store></GetStoreResponse>");
      }
      return new Response("{}", { status: 404 });
    }) as typeof fetch;
    const ebayApp = createApp({
      sql, token: TOKEN, entitlements: testLimits, recognizer: () => ({ recognize: (image) => recognize(image) }), photos: createMemoryPhotoStore(), tcgdex: () => tcgdex, onError: (e) => errors.push(e),
      ebay: new EbayClient(sql, { environment: "production", clientId: "app-id", clientSecret: "cert-id", ruName: "Dexlane-RuName" }, fetcher),
    });
    const ecall = async (method: string, path: string, body?: unknown) => {
      const res = await ebayApp.request(path, { method, headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: res.status, json: (await res.json()) as any }; // eslint-disable-line @typescript-eslint/no-explicit-any
    };

    // Pas de compte connecté : pas de profil, et rien à relire.
    expect((await ecall("GET", "/api/channels/ebay/connection")).json).toMatchObject({ configured: true, account: null, profile: null });
    expect(await ecall("POST", "/api/channels/ebay/profile/refresh")).toMatchObject({ status: 200, json: { refreshed: false, account: null, profile: null } });

    // Le profil est lu à la fin de la connexion.
    const consent = new URL((await ecall("POST", "/api/channels/ebay/connect")).json.url);
    const connected = await ecall("POST", "/api/channels/ebay/connect/complete", { state: consent.searchParams.get("state"), code: "auth-code" });
    const profile = {
      username: "cartes-de-sam", accountType: "BUSINESS", businessName: "Cartes de Sam SARL", registrationMarketplaceId: "EBAY_FR",
      feedbackScore: 1234, positiveFeedbackPercent: 99.8, registeredAt: "2015-03-14T09:26:53.000Z",
      store: { name: "Les Cartes de Sam", url: "https://www.ebay.fr/str/cartesdesam", logoUrl: "https://i.ebayimg.com/images/g/demo/s-l140.png", description: null },
      missing: [], url: "https://www.ebay.fr/str/cartesdesam", fetchedAt: expect.any(String),
    };
    expect(connected).toMatchObject({ status: 200, json: { account: { username: "cartes-de-sam" }, profile } });
    expect((await ecall("GET", "/api/channels/ebay/connection")).json.profile).toEqual(profile);

    // À la demande : ce qu'eBay dit maintenant.
    score = 1250;
    const refreshed = await ecall("POST", "/api/channels/ebay/profile/refresh");
    expect(refreshed).toMatchObject({ status: 200, json: { refreshed: true, profile: { ...profile, feedbackScore: 1250 } } });
    // eBay en panne : pas d'erreur (la tâche quotidienne passe par ici), le profil gardé reste.
    down = true;
    const kept = await ecall("POST", "/api/channels/ebay/profile/refresh");
    expect(kept).toMatchObject({ status: 200, json: { refreshed: false, profile: { feedbackScore: 1250, fetchedAt: refreshed.json.profile.fetchedAt } } });
    expect(errors).toEqual([]);

    // Sans les clés de l'application (eBay en simulation), pas de profil ; déconnecté, plus de profil.
    expect((await call("GET", "/api/channels/ebay/connection")).json).toMatchObject({ configured: false, profile: null });
    expect(await call("POST", "/api/channels/ebay/profile/refresh")).toMatchObject({ status: 200, json: { refreshed: false, profile: null } });
    expect((await ecall("DELETE", "/api/channels/ebay/connection")).json).toMatchObject({ account: null, profile: null });
  });

  it("offers the eBay sites of the account: those in euros, the others with early access or in its currency (#221)", async () => {
    const connection = async () => (await call("GET", "/api/channels/ebay/connection")).json;
    const sites = async () => (await connection()).marketplaces.map((m: { id: string }) => m.id);
    const choose = (marketplaceId: string) => call("PUT", "/api/channels/ebay/settings", { body: { marketplaceId } });
    expect(await connection()).toMatchObject({
      settings: { marketplaceId: "EBAY_FR" }, site: { label: "eBay.fr", currency: "EUR", returnDays: [14, 30, 60] }, currency: "EUR", currencyMismatch: false,
    });
    expect(await sites()).toEqual(["EBAY_FR", "EBAY_DE", "EBAY_IT", "EBAY_ES"]);
    const refused = await choose("EBAY_US");
    expect([refused.status, refused.json.error.code, refused.json.error.details.feature]).toEqual([403, "BETA_ONLY", "currencies"]);
    expect((await call("GET", "/api/pricing/fee-presets")).json).toEqual({
      site: { id: "EBAY_FR", label: "eBay.fr", country: "FR" }, own: false,
      presets: { PROFESSIONAL: { feeBasisPoints: 1122, feePerSaleCents: 42, feePerListingCents: 0 }, PRIVATE: { feeBasisPoints: 0, feePerSaleCents: 0, feePerListingCents: 0 } },
    });

    // Avec l'accès anticipé, tous les sites ; un site dans une autre devise que celle du compte est signalé.
    await setBeta(true);
    expect(await sites()).toEqual(["EBAY_FR", "EBAY_DE", "EBAY_IT", "EBAY_ES", "EBAY_US", "EBAY_GB", "EBAY_CA", "EBAY_AU"]);
    expect((await choose("EBAY_US")).json).toMatchObject({
      settings: { marketplaceId: "EBAY_US" }, site: { label: "eBay.com", currency: "USD", returnDays: [30, 60] }, currency: "EUR", currencyMismatch: true,
    });
    // Sans frais propres dans la devise du compte : ceux d'eBay.fr restent proposés.
    expect((await call("GET", "/api/pricing/fee-presets")).json).toMatchObject({ site: { id: "EBAY_US", country: "US" }, own: false, presets: { PROFESSIONAL: { feeBasisPoints: 1122 } } });

    // Un compte en livres : eBay.co.uk lui est proposé d'office, avec ses frais de départ, même sans accès anticipé ensuite.
    await sql`delete from channel_settings where channel = 'ebay'`;
    expect((await call("PUT", "/api/account/market", { body: { country: "GB", currency: "GBP" } })).status).toBe(200);
    await setBeta(false);
    expect(await connection()).toMatchObject({ settings: { marketplaceId: "EBAY_GB" }, site: { label: "eBay.co.uk", currency: "GBP" }, currency: "GBP", currencyMismatch: false });
    expect(await sites()).toEqual(["EBAY_FR", "EBAY_DE", "EBAY_IT", "EBAY_ES", "EBAY_GB"]);
    expect((await choose("EBAY_GB")).status).toBe(200);
    expect((await choose("EBAY_AU")).status).toBe(403);
    expect((await call("GET", "/api/pricing/fee-presets")).json).toMatchObject({
      site: { id: "EBAY_GB", label: "eBay.co.uk", country: "GB" }, own: true, presets: { PROFESSIONAL: { feeBasisPoints: 1308, feePerSaleCents: 48 }, PRIVATE: { feeBasisPoints: 0 } },
    });
    expect((await call("GET", "/api/pricing/settings")).json).toMatchObject({ sellerStatus: "PROFESSIONAL", feeBasisPoints: 1308, feePerSaleCents: 48 });
  });
});

describe("direct sales", () => {
  it("sells from stock end to end: reservation, picking by SKU, packing, handover, margin", async () => {
    await call("POST", "/api/locations", { body: { code: "BOX-01/ROW-03" } });
    const variantId = await fouinarReverse();
    const received = (await call("POST", "/api/inventory/receive", {
      body: { variantId, condition: "NM", quantity: 3, locationCode: "BOX-01/ROW-03", unitCostCents: 20 },
    })).json;
    const offerId = received.offer.id as string;
    const number = String(Number((received.stockItem.unitSku as string).slice(3)));

    expect((await call("GET", "/api/offers/sellable?q=fouin")).json.offers).toMatchObject([{ offerId, availableToSell: 3, card: { name: "Fouinar" } }]);

    const body = { lines: [{ offerId, qty: 2, unitPriceCents: 150 }], shippingMode: "LETTER_UNTRACKED", shippingChargedCents: 200, buyerName: "Camille" };
    const created = await call("POST", "/api/orders", { body, key: "sale-key-0001" });
    expect(created.status).toBe(201);
    expect(created.json).toMatchObject({ stage: "TO_PREPARE", buyerName: "Camille", totals: { grossCents: 500, costCents: 40, marginCents: 460 } });
    const replay = await call("POST", "/api/orders", { body, key: "sale-key-0001" });
    expect(replay.json.id).toBe(created.json.id);
    expect((await call("GET", "/api/offers/sellable")).json.offers[0].availableToSell).toBe(1);

    const id = created.json.id as string;
    const allocation = created.json.lines[0].allocations[0];
    expect(allocation).toMatchObject({ locationCode: "BOX-01/ROW-03", unitSku: received.stockItem.unitSku, qty: 2 });

    const tooMany = await call("POST", "/api/orders", { body: { ...body, lines: [{ offerId, qty: 2, unitPriceCents: 150 }] } });
    expect([tooMany.status, tooMany.json.error.code]).toEqual([409, "INSUFFICIENT_STOCK"]);
    expect((await call("POST", `/api/orders/${id}/pack`, { key: null })).json.error.code).toBe("NOT_FULLY_PICKED");
    expect((await call("POST", `/api/orders/${id}/pick`, { body: { allocationId: allocation.id, unitSku: "999999" }, key: null })).json.error.code).toBe("UNKNOWN_SKU");

    // Préparation du jour : la commande, son prélèvement, puis la marque d'impression.
    const run = (await call("GET", "/api/orders/preparation")).json;
    expect(run).toMatchObject({ slipPaper: "ROLL_80", slipFooter: true, seller: { name: "" }, orders: [{ id, slipPrintedAt: null, addressLines: [], lines: [{ allocations: [{ locationCode: "BOX-01/ROW-03" }] }] }] });
    expect((await call("POST", "/api/orders/preparation/printed", { body: { orderIds: [id] }, key: null })).json).toEqual({ marked: 1 });
    expect((await call("GET", "/api/orders/preparation")).json.orders[0].slipPrintedAt).toEqual(expect.any(String));
    expect((await call("POST", "/api/orders/preparation/printed", { body: { orderIds: [] }, key: null })).status).toBe(400);

    // Lien du colis (#321) : un jeton aléatoire par commande ; la route publique ne rend que les cartes.
    const token = run.orders[0].parcelToken as string;
    expect(token).toMatch(/^[A-Za-z0-9_-]{22}$/);
    const parcel = await call("GET", `/api/public/parcels/${token}`, { key: null });
    expect(parcel.status).toBe(200);
    expect(parcel.json).toMatchObject({ count: 2, cards: [{ name: "Fouinar" }] });
    expect(parcel.json.cards).toHaveLength(1);
    expect(Object.keys(parcel.json.cards[0]).sort()).toEqual(["imageUrl", "language", "localNumber", "name", "setId", "setName"]);
    expect(JSON.stringify(parcel.json)).not.toMatch(/Camille|150|500/);
    expect((await call("GET", "/api/public/parcels/AAAAAAAAAAAAAAAAAAAAAA", { key: null })).json.error.code).toBe("PARCEL_NOT_FOUND");
    expect((await call("GET", "/api/public/parcels/x", { key: null })).status).toBe(404);

    const picked = await call("POST", `/api/orders/${id}/pick`, { body: { allocationId: allocation.id, unitSku: number }, key: null });
    expect(picked.json.lines[0].allocations[0].status).toBe("PICKED");
    expect((await call("POST", `/api/orders/${id}/pack`, { key: null })).json.stage).toBe("PACKED");
    const shipped = await call("POST", `/api/orders/${id}/handover`, { body: { postageCostCents: 129 }, key: null });
    expect(shipped.json).toMatchObject({ stage: "SHIPPED", totals: { postageCents: 129, marginCents: 331 }, shipment: { status: "HANDED_OVER" } });

    const list = (await call("GET", "/api/orders?stage=SHIPPED")).json;
    expect(list).toMatchObject({ counts: { SHIPPED: 1, TO_PREPARE: 0 }, last30Days: { orders: 1, grossCents: 500, marginCents: 331 } });
    expect(list.items[0]).toMatchObject({ externalId: created.json.externalId, cards: 2, cardNames: ["Fouinar"] });
    expect((await call("GET", `/api/inventory/${received.stockItem.id}`)).json).toMatchObject({ onHand: 1, reserved: 0 });
    expect((await call("POST", `/api/orders/${id}/cancel`, { body: { reason: "trop tard" }, key: null })).json.error.code).toBe("ALREADY_SHIPPED");
  });

  it("cancels a sale before handover and frees the cards", async () => {
    await call("POST", "/api/locations", { body: { code: "BOX-01" } });
    const received = (await call("POST", "/api/inventory/receive", {
      body: { variantId: await fouinarReverse(), condition: "NM", quantity: 1, locationCode: "BOX-01", unitCostCents: 0 },
    })).json;
    const created = await call("POST", "/api/orders", { body: { lines: [{ offerId: received.offer.id, qty: 1, unitPriceCents: 100 }], shippingMode: "HAND_DELIVERY" } });
    expect((await call("GET", "/api/offers/sellable")).json.offers).toEqual([]);
    const cancelled = await call("POST", `/api/orders/${created.json.id}/cancel`, { body: { reason: "acheteur désisté" }, key: null });
    expect(cancelled.json).toMatchObject({ stage: "CANCELLED", shipment: null });
    expect((await call("GET", "/api/offers/sellable")).json.offers[0].availableToSell).toBe(1);
    expect((await call("GET", "/api/orders/00000000-0000-4000-8000-000000000000")).status).toBe(404);
  });
});

describe("locations", () => {
  it("creates a series at once, edits a description, and only deletes unused leaves", async () => {
    const batch = await call("POST", "/api/locations/batch", { body: { codes: ["box-01/row-01", "BOX-01/ROW-02", "BOX-01/ROW-02"] }, key: null });
    expect(batch.status).toBe(201);
    expect(batch.json.created.map((l: { code: string }) => l.code)).toEqual(["BOX-01/ROW-01", "BOX-01/ROW-02"]);
    const again = await call("POST", "/api/locations/batch", { body: { codes: ["BOX-01/ROW-01", "BOX-01/ROW-03"] }, key: null });
    expect([again.json.created.length, again.json.existing.length]).toEqual([1, 1]);
    const invalid = await call("POST", "/api/locations/batch", { body: { codes: ["BOX-02", "BOX 03"] }, key: null });
    expect(invalid.json.error.code).toBe("INVALID_LOCATION_CODE");

    const { locations } = (await call("GET", "/api/locations")).json;
    expect(locations.map((l: { code: string }) => l.code)).toEqual(["BOX-01", "BOX-01/ROW-01", "BOX-01/ROW-02", "BOX-01/ROW-03"]);
    const id = (code: string) => locations.find((l: { code: string }) => l.code === code).id as string;

    const described = await call("PATCH", `/api/locations/${id("BOX-01")}`, { body: { description: "Étagère du haut" } });
    expect(described.json).toMatchObject({ code: "BOX-01", description: "Étagère du haut" });

    await call("POST", "/api/inventory/receive", {
      body: { variantId: await fouinarReverse(), condition: "NM", quantity: 1, locationCode: "BOX-01/ROW-01", unitCostCents: 0 },
    });
    expect((await call("DELETE", `/api/locations/${id("BOX-01")}`)).json.error.code).toBe("LOCATION_HAS_CHILDREN");
    const used = await call("DELETE", `/api/locations/${id("BOX-01/ROW-01")}`);
    expect([used.status, used.json.error.code]).toEqual([409, "LOCATION_IN_USE"]);
    expect((await call("DELETE", `/api/locations/${id("BOX-01/ROW-03")}`)).status).toBe(200);
    expect((await call("DELETE", `/api/locations/${id("BOX-01/ROW-03")}`)).status).toBe(404);
    expect(await count("locations")).toBe(3);
  });
});

describe("idempotency", () => {
  const receiveBody = async () => {
    await call("POST", "/api/locations", { body: { code: "BOX-01" } });
    return { variantId: await fouinarReverse(), condition: "NM", quantity: 1, locationCode: "BOX-01", unitCostCents: 100 };
  };

  it("replays the original response instead of receiving the card twice", async () => {
    const body = await receiveBody();
    const first = await call("POST", "/api/inventory/receive", { body, key: "scan-session-42" });
    const second = await call("POST", "/api/inventory/receive", { body, key: "scan-session-42" });

    expect([first.status, second.status]).toEqual([201, 201]);
    expect(second.json).toEqual(first.json);
    expect([first.headers.get("Idempotent-Replay"), second.headers.get("Idempotent-Replay")]).toEqual([null, "true"]);
    expect(await count("stock_items")).toBe(1);
  });

  it("serializes simultaneous retries of the same request", async () => {
    const body = await receiveBody();
    const results = await Promise.all(
      Array.from({ length: 6 }, () => call("POST", "/api/inventory/receive", { body, key: "double-tap-0001" })),
    );
    expect(results.map((r) => r.status)).toEqual(Array(6).fill(201));
    expect(new Set(results.map((r) => r.json.stockItem.unitSku)).size).toBe(1);
    expect(await count("stock_items")).toBe(1);
  });

  it("requires a key and refuses to reuse one for a different request", async () => {
    const body = await receiveBody();
    const missing = await call("POST", "/api/inventory/receive", { body, key: null });
    expect([missing.status, missing.json.error.code]).toEqual([400, "IDEMPOTENCY_KEY_REQUIRED"]);

    await call("POST", "/api/inventory/receive", { body, key: "reused-key-01" });
    const reused = await call("POST", "/api/inventory/receive", { body: { ...body, quantity: 5 }, key: "reused-key-01" });
    expect([reused.status, reused.json.error.code]).toEqual([422, "IDEMPOTENCY_KEY_REUSED"]);
    expect(await count("stock_items")).toBe(1);
  });

  it("does not burn the key when the request fails", async () => {
    const body = { ...(await receiveBody()), locationCode: "BOX-77" };
    const failed = await call("POST", "/api/inventory/receive", { body, key: "retry-after-fix" });
    expect([failed.status, failed.json.error.code]).toEqual([404, "LOCATION_NOT_FOUND"]);
    expect(await count("idempotency_keys")).toBe(await count("stock_items") + (await count("acquisition_lots")));

    await call("POST", "/api/locations", { body: { code: "BOX-77" } });
    expect((await call("POST", "/api/inventory/receive", { body, key: "retry-after-fix" })).status).toBe(201);
  });
});

describe("vrac (Parcours B)", () => {
  it("receives a bulk lot and extracts identified cards from it", async () => {
    await call("POST", "/api/locations", { body: { code: "BOX-VRAC" } });
    const bulk = await call("POST", "/api/inventory/bulk", {
      body: { descriptor: { setId: "swsh3", cardType: "communes", language: "fr" }, quantity: 1000, locationCode: "BOX-VRAC", totalCostCents: 2000 },
    });
    expect(bulk.status).toBe(201);
    expect(bulk.json).toMatchObject({ stockItem: { kind: "BULK", onHand: 1000, unitCostCents: 2 }, descriptor: { label: "Communes · swsh3 · FR" } });

    const variantId = await fouinarReverse();
    const path = `/api/inventory/${bulk.json.stockItem.id}/extract`;
    const extracted = await call("POST", path, { body: { variantId, condition: "NM", quantity: 5, locationCode: "BOX-VRAC" } });
    expect(extracted.json).toMatchObject({ stockItem: { kind: "FUNGIBLE", onHand: 5, unitCostCents: 2 } });

    const tooMany = await call("POST", path, { body: { variantId, condition: "NM", quantity: 996, locationCode: "BOX-VRAC" } });
    expect([tooMany.status, tooMany.json.error]).toMatchObject([409, { code: "INSUFFICIENT_STOCK", details: { available: 995 } }]);
    expect((await call("GET", "/api/inventory?kind=BULK")).json.items[0]).toMatchObject({ onHand: 995 });
  });
});

describe("validation and errors", () => {
  it("rejects malformed bodies with the offending fields", async () => {
    const variantId = await fouinarReverse();
    const valid = { variantId, condition: "NM", quantity: 1, locationCode: "BOX-01", unitCostCents: 100 };
    const cases: [unknown, string][] = [
      [{ ...valid, condition: "MINT" }, "condition"],
      [{ ...valid, quantity: 1.5 }, "quantity"],
      [{ ...valid, unitCostCents: -1 }, "unitCostCents"],
      [{ ...valid, locationId: "00000000-0000-4000-8000-000000000000" }, "locationCode"],
      [{ ...valid, surprise: true }, ""],
      [{ ...valid, variantId: "abc" }, "variantId"],
    ];
    for (const [body, path] of cases) {
      const res = await call("POST", "/api/inventory/receive", { body });
      expect(res.status).toBe(400);
      expect(res.json.error).toMatchObject({ code: "VALIDATION_ERROR", details: [{ path }] });
    }
    const notJson = await call("POST", "/api/inventory/receive", { body: "{oops", headers: { "Content-Type": "application/json" } });
    expect(notJson.json.error.code).toBe("INVALID_JSON");
    expect((await call("GET", "/api/inventory?limit=5000")).status).toBe(400);
    expect((await call("POST", "/api/locations", { body: { code: "BOX 01" } })).json.error.code).toBe("INVALID_LOCATION_CODE");
    expect(await count("stock_items")).toBe(0);
  });

  it("maps unknown resources to 404", async () => {
    const missing = "00000000-0000-4000-8000-000000000000";
    await call("POST", "/api/locations", { body: { code: "BOX-01" } });
    const receive = await call("POST", "/api/inventory/receive", {
      body: { variantId: missing, condition: "NM", quantity: 1, locationCode: "BOX-01", unitCostCents: 0 },
    });
    expect([receive.status, receive.json.error.code]).toEqual([404, "VARIANT_NOT_FOUND"]);
    expect((await call("GET", `/api/inventory/${missing}`)).status).toBe(404);
    expect((await call("GET", "/api/inventory/SI-424242")).status).toBe(404);
    expect((await call("POST", `/api/inventory/${missing}/move`, { body: { locationCode: "BOX-01" } })).json.error.code).toBe("STOCK_ITEM_NOT_FOUND");
  });
});

describe("scan upload", () => {
  it("accepts a multipart upload and passes the image to the recognizer", async () => {
    let seen: { bytes: number; mediaType: string } | undefined;
    const base = recognize;
    recognize = async (image) => {
      seen = { bytes: image.data.byteLength, mediaType: image.mediaType };
      return base(image);
    };
    const form = new FormData();
    form.append("image", new File([new Uint8Array(1234)], "card.png", { type: "image/png" }));
    const res = await call("POST", "/api/scans?language=en", { body: form, key: null });
    expect(res.status).toBe(200);
    expect(seen).toEqual({ bytes: 1234, mediaType: "image/png" });
  });

  it("sends an uncertain reading to review with its reasons", async () => {
    recognize = async () => ({
      reading: { ...reading, name: null, name_legibility: "unreadable", language: null },
      model: "m", servedBy: "m", usage: { inputTokens: 1, outputTokens: 1, costUsd: null }, latencyMs: 1,
    });
    const res = await scan();
    expect(res.json).toMatchObject({ requiresReview: true, reviewReasons: ["name unreadable", "language not determined"] });
  });

  it("rejects unusable uploads before calling the model", async () => {
    let calls = 0;
    recognize = async () => {
      calls++;
      throw new Error("should not be called");
    };
    const big = new Uint8Array(5 * 1024 * 1024 + 1);
    expect((await scan({ headers: { "Content-Type": "application/pdf" } })).json.error.code).toBe("UNSUPPORTED_MEDIA_TYPE");
    expect((await scan({ body: big })).status).toBe(413);
    expect((await scan({ body: new Uint8Array(6 * 1024 * 1024) })).status).toBe(413);
    expect((await scan({ body: new Uint8Array(0) })).json.error.code).toBe("IMAGE_REQUIRED");
    expect((await call("POST", "/api/scans", { body: new FormData(), key: null })).status).toBe(400);
    expect(calls).toBe(0);
  });

  it("reports a recognition outage as 502 without leaking its cause", async () => {
    recognize = async () => {
      throw new Error("401 invalid x-api-key sk-secret");
    };
    const res = await scan();
    expect([res.status, res.json.error.code]).toEqual([502, "SCAN_UNAVAILABLE"]);
    expect(JSON.stringify(res.json)).not.toContain("sk-secret");
    expect(errors).toHaveLength(1);
  });
});

describe("accounts", () => {
  const mails: Mail[] = [];
  const BASE = "https://dexlane.test";
  const accountPhotos = createMemoryPhotoStore();
  const accountsApp = createApp({
    sql, token: TOKEN, entitlements: testLimits, recognizer: () => ({ recognize: (image) => recognize(image) }), tcgdex: () => tcgdex, photos: accountPhotos,
    databaseUrl: testDatabaseUrl("api"), baseUrl: BASE,
    mailer: { send: async (mail) => void mails.push(mail) }, onError: (e) => errors.push(e),
    now: () => clock ?? new Date(),
  });
  /** L'heure de la tâche de la file des e-mails, quand un test la fixe. */
  let clock: Date | null = null;
  let seq = 0;
  /** Requête du serveur web : pour un navigateur (`cookie`), ou en son nom propre. */
  async function req(method: string, path: string, opts: { body?: unknown; cookie?: string; account?: string } = {}) {
    const headers: Record<string, string> = { Authorization: `Bearer ${TOKEN}`, Origin: BASE };
    if (opts.cookie !== undefined) Object.assign(headers, { Cookie: opts.cookie, "X-Dexlane-Browser": "1" });
    if (opts.account) headers["X-Dexlane-Account"] = opts.account;
    if (method === "POST" && !path.startsWith("/api/auth/")) headers["Idempotency-Key"] = `acc-key-${++seq}`;
    if (opts.body !== undefined) headers["Content-Type"] = "application/json";
    const res = await accountsApp.request(path, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body), redirect: "manual" });
    const cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.status, cookie, location: res.headers.get("location"), json: (await res.json().catch(() => null)) as any };
  }
  const linkIn = (mail: Mail) => {
    const url = new URL(mail.text.match(/https:\/\/\S+/)![0]);
    return url.pathname + url.search;
  };
  beforeEach(() => void (mails.length = 0));

  /** Inscription complète : le lien reçu vérifie l'adresse et ouvre la session. */
  async function register(email: string, password = "un-bon-mot-de-passe", extra: Record<string, string> = {}): Promise<{ cookie: string; accountId: string }> {
    const signup = await req("POST", "/api/auth/sign-up/email", { body: { name: email.split("@")[0], email, password, callbackURL: "/signup/verify", ...extra } });
    expect(signup.status).toBe(200);
    const verified = await req("GET", linkIn(mails.at(-1)!));
    expect(verified.status).toBe(302);
    const account = await req("GET", "/api/account", { cookie: verified.cookie });
    expect(account.status).toBe(200);
    return { cookie: verified.cookie, accountId: account.json.accountId };
  }

  it("sets up the installation owner with the setup flow, as an administrator on the installation account", async () => {
    expect((await req("GET", "/api/setup/status")).json).toEqual({ passwordSet: false });
    expect((await req("POST", "/api/setup/owner", { body: { email: "proprio@example.com", password: "court" } })).json.error.code).toBe("WEAK_PASSWORD");
    expect((await req("POST", "/api/setup/owner", { body: { email: "Proprio@Example.com", password: "premier-secret" } })).json).toEqual({ ok: true });
    expect((await req("GET", "/api/setup/status")).json).toEqual({ passwordSet: true });
    expect(mails).toHaveLength(0);

    const signedIn = await req("POST", "/api/auth/sign-in/email", { body: { email: "proprio@example.com", password: "premier-secret" } });
    expect(signedIn.status).toBe(200);
    expect((await req("GET", "/api/account", { cookie: signedIn.cookie })).json).toMatchObject({
      accountId: OWNER_ACCOUNT_ID, email: "proprio@example.com", role: "admin", requestedPlan: null, isOwner: true,
      // Le compte d'installation n'a pas de limite.
      installation: true, limits: { plan: null, cardsPerMonth: null }, quota: { used: 0, limit: null, remaining: null },
    });
    expect((await req("POST", "/api/auth/sign-in/email", { body: { email: "proprio@example.com", password: "mauvais-secret" } })).status).toBe(401);

    // Clé de secours : le même flux remplace l'adresse et le mot de passe, et ferme les sessions ouvertes.
    expect((await req("POST", "/api/setup/owner", { body: { email: "nouveau@example.com", password: "deuxieme-secret" } })).status).toBe(200);
    expect((await req("GET", "/api/stock", { cookie: signedIn.cookie })).status).toBe(401);
    expect((await req("POST", "/api/auth/sign-in/email", { body: { email: "nouveau@example.com", password: "deuxieme-secret" } })).status).toBe(200);
    expect(await sql`select count(*)::int as n from auth_users`).toEqual([{ n: 1 }]);
    // Le navigateur ne peut pas appeler l'installation lui-même.
    expect((await req("POST", "/api/setup/owner", { body: { email: "x@example.com", password: "troisieme-secret" }, cookie: "" })).status).toBeGreaterThanOrEqual(401);
  });

  it("signs up with an email link, refuses to sign in before verification, and never reveals which emails exist", async () => {
    const signup = await req("POST", "/api/auth/sign-up/email", { body: { name: "Camille", email: "Camille@Example.com", password: "un-bon-mot-de-passe", callbackURL: "/signup/verify", plan: "solo", signupCode: "FLYER" } });
    expect(signup.status).toBe(200);
    expect(mails).toHaveLength(1);
    expect(mails[0]).toMatchObject({ to: "camille@example.com", subject: "Confirme ton adresse e-mail" });
    expect(mails[0]!.text).toContain(`${BASE}/api/auth/verify-email?token=`);

    // Avant la vérification : le bon mot de passe ne suffit pas, et un navigateur sans session n'a accès à rien.
    const early = await req("POST", "/api/auth/sign-in/email", { body: { email: "camille@example.com", password: "un-bon-mot-de-passe" } });
    expect([early.status, early.json.code]).toEqual([403, "EMAIL_NOT_VERIFIED"]);
    expect((await req("GET", "/api/stock", { cookie: "" })).json.error.code).toBe("SESSION_EXPIRED");

    // Le lien vérifie l'adresse, ouvre la session et renvoie vers le site.
    const verified = await req("GET", linkIn(mails[0]!));
    expect([verified.status, verified.location]).toEqual([302, "/signup/verify"]);
    const account = (await req("GET", "/api/account", { cookie: verified.cookie })).json;
    // Le forfait choisi sur le site est retenu ; le compte a les limites que donne l'édition (ici, 20 cartes par mois).
    expect(account).toMatchObject({
      accountId: expect.stringMatching(/^[0-9a-f-]{36}$/), email: "camille@example.com", role: "user", requestedPlan: "solo",
      installation: false, limits: { plan: { id: "decouverte" }, cardsPerMonth: 20 }, quota: { used: 0, limit: 20, remaining: 20 },
    });
    expect(account.accountId).not.toBe(OWNER_ACCOUNT_ID);

    const signedIn = await req("POST", "/api/auth/sign-in/email", { body: { email: "camille@example.com", password: "un-bon-mot-de-passe" } });
    expect(signedIn.status).toBe(200);
    expect((await req("GET", "/api/account", { cookie: signedIn.cookie })).json.accountId).toBe(account.accountId);
    expect((await req("POST", "/api/auth/sign-in/email", { body: { email: "camille@example.com", password: "mauvais-mot-de-passe" } })).status).toBe(401);
    expect((await req("POST", "/api/auth/sign-in/email", { body: { email: "inconnue@example.com", password: "un-bon-mot-de-passe" } })).status).toBe(401);

    // Adresse déjà inscrite : même réponse, un e-mail qui le dit à son propriétaire, et le mot de passe ne change pas.
    const again = await req("POST", "/api/auth/sign-up/email", { body: { name: "X", email: "camille@example.com", password: "un-autre-mot-de-passe", callbackURL: "/signup/verify" } });
    expect(again.status).toBe(200);
    expect(mails.at(-1)).toMatchObject({ subject: "Tu as déjà un compte Dexlane" });
    expect((await req("POST", "/api/auth/sign-in/email", { body: { email: "camille@example.com", password: "un-autre-mot-de-passe" } })).status).toBe(401);
    expect((await req("POST", "/api/auth/sign-up/email", { body: { name: "X", email: "court@example.com", password: "court" } })).status).toBe(400);
    // Déconnexion : la session ne vaut plus rien.
    expect((await req("POST", "/api/auth/sign-out", { body: {}, cookie: signedIn.cookie })).status).toBe(200);
    expect((await req("GET", "/api/stock", { cookie: signedIn.cookie })).status).toBe(401);
  });

  it("resets a forgotten password from an email link, which closes the older sessions", async () => {
    const lea = await register("lea@example.com");
    expect((await req("POST", "/api/auth/request-password-reset", { body: { email: "lea@example.com", redirectTo: "/reset-password" } })).status).toBe(200);
    expect(mails.at(-1)).toMatchObject({ subject: "Réinitialise ton mot de passe" });
    const count = mails.length;
    expect((await req("POST", "/api/auth/request-password-reset", { body: { email: "inconnue@example.com", redirectTo: "/reset-password" } })).status).toBe(200);
    expect(mails).toHaveLength(count);

    // Le lien renvoie vers la page du site avec son jeton.
    const followed = await req("GET", linkIn(mails.at(-1)!));
    expect(followed.status).toBe(302);
    const token = new URL(followed.location!, BASE).searchParams.get("token")!;
    expect(new URL(followed.location!, BASE).pathname).toBe("/reset-password");
    expect((await req("POST", "/api/auth/reset-password", { body: { token, newPassword: "nouveau-mot-de-passe" } })).status).toBe(200);
    expect((await req("POST", "/api/auth/sign-in/email", { body: { email: "lea@example.com", password: "un-bon-mot-de-passe" } })).status).toBe(401);
    expect((await req("POST", "/api/auth/sign-in/email", { body: { email: "lea@example.com", password: "nouveau-mot-de-passe" } })).status).toBe(200);
    expect((await req("GET", "/api/stock", { cookie: lea.cookie })).status).toBe(401);
    expect((await req("POST", "/api/auth/reset-password", { body: { token, newPassword: "encore-un-mot-de-passe" } })).status).toBe(400);
  });

  it("keeps each account's data apart: stock, locations, settings, sales and agents", async () => {
    const [alice, bob] = [await register("alice@example.com"), await register("bob@example.com")];
    expect((await req("GET", "/api/accounts/active")).json.accountIds).toEqual([alice.accountId, bob.accountId]);
    expect((await req("GET", "/api/accounts/active", { cookie: alice.cookie })).status).toBe(403);

    // Le même code d'emplacement et la même carte dans deux comptes : aucune collision.
    const variantId = await fouinarReverse();
    const stocked = new Map<string, string>();
    for (const [who, quantity] of [[alice, 3], [bob, 1]] as const) {
      expect((await req("POST", "/api/locations", { body: { code: "BOX-01" }, cookie: who.cookie })).status).toBe(201);
      const received = await req("POST", "/api/inventory/receive", { body: { variantId, condition: "NM", quantity, locationCode: "BOX-01", unitCostCents: 10 }, cookie: who.cookie });
      expect(received.status).toBe(201);
      stocked.set(who.accountId, received.json.offer.id);
    }
    const [aliceOffer, bobOffer] = [stocked.get(alice.accountId)!, stocked.get(bob.accountId)!];
    expect(aliceOffer).not.toBe(bobOffer);

    // La tâche horaire des commandes (#287) n'interroge que les comptes qui ont un canal réel et une annonce réelle en cours.
    expect((await req("GET", "/api/accounts/active?channels=live")).json.accountIds).toEqual([]);
    for (const who of [alice, bob]) {
      await sql`insert into channel_settings (account_id, channel, mode) values (${who.accountId}, 'ebay', 'LIVE')
                on conflict (account_id, channel) do update set mode = 'LIVE'`;
    }
    await sql`insert into listings (account_id, offer_id, channel, price_cents, status) values (${alice.accountId}, ${aliceOffer}, 'ebay', 100, 'ACTIVE')`;
    await sql`insert into listings (account_id, offer_id, channel, price_cents, status, simulated) values (${bob.accountId}, ${bobOffer}, 'ebay', 100, 'ACTIVE', true)`;
    expect((await req("GET", "/api/accounts/active?channels=live")).json.accountIds).toEqual([alice.accountId]);
    await sql`delete from listings where offer_id in (${aliceOffer}, ${bobOffer})`;
    await sql`delete from channel_settings where account_id in (${alice.accountId}, ${bob.accountId})`;
    const stockOf = async (opts: { cookie?: string }) => (await req("GET", "/api/stock", opts)).json.items.map((i: { offerId: string; onHand: number }) => [i.offerId, i.onHand]);
    expect(await stockOf(alice)).toEqual([[aliceOffer, 3]]);
    expect(await stockOf(bob)).toEqual([[bobOffer, 1]]);
    // Le compte d'installation ne voit rien de tout cela.
    expect(await stockOf({})).toEqual([]);
    // Un navigateur ne choisit pas son compte : l'en-tête est ignoré au profit de la session.
    expect((await req("GET", "/api/stock", { cookie: bob.cookie, account: alice.accountId })).json.items.map((i: { offerId: string }) => i.offerId)).toEqual([bobOffer]);

    // Une ressource d'un autre compte n'existe pas pour moi.
    expect((await req("GET", `/api/stock/${aliceOffer}`, { cookie: bob.cookie })).status).toBe(404);
    expect((await req("POST", "/api/orders", { body: { lines: [{ offerId: aliceOffer, qty: 1, unitPriceCents: 500 }], shippingMode: "HAND_DELIVERY" }, cookie: bob.cookie })).status).toBeGreaterThanOrEqual(400);
    expect(await stockOf(alice)).toEqual([[aliceOffer, 3]]);

    // Réglages : une ligne par compte.
    expect((await req("PUT", "/api/app-settings", { body: { onboardingDone: true }, cookie: alice.cookie })).status).toBe(200);
    expect((await req("GET", "/api/app-settings", { cookie: alice.cookie })).json.onboardingDone).toBe(true);
    expect((await req("GET", "/api/app-settings", { cookie: bob.cookie })).json.onboardingDone).toBe(false);
    expect((await req("PUT", "/api/channels/ebay", { body: { mode: "SIMULATION" }, cookie: alice.cookie })).status).toBe(200);
    const mode = async (who: { cookie: string }) => (await req("GET", "/api/channels", { cookie: who.cookie })).json.channels.find((ch: { id: string }) => ch.id === "ebay").mode;
    expect([await mode(alice), await mode(bob)]).toEqual(["SIMULATION", "OFF"]);

    // Une vente d'Alice n'apparaît que chez elle.
    expect((await req("POST", "/api/orders", { body: { lines: [{ offerId: aliceOffer, qty: 1, unitPriceCents: 500 }], shippingMode: "HAND_DELIVERY" }, cookie: alice.cookie })).status).toBe(201);
    expect((await req("GET", "/api/orders", { cookie: alice.cookie })).json.items).toHaveLength(1);
    expect((await req("GET", "/api/orders", { cookie: bob.cookie })).json.items).toHaveLength(0);

    // Un jeton d'agent n'ouvre que le stock du compte qui l'a créé.
    const created = await req("POST", "/api/agent-tokens", { body: { name: "Airth" }, cookie: bob.cookie });
    expect(created.status).toBe(201);
    const mcp = await accountsApp.request("/api/mcp", {
      method: "POST",
      headers: { Authorization: `Bearer ${created.json.token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "search_stock", arguments: {} } }),
    });
    const text = JSON.stringify(await mcp.json());
    expect(text).toContain(bobOffer);
    expect(text).not.toContain(aliceOffer);

    // En base, chaque ligne porte son compte.
    const owners = await sql<{ accountId: string; n: number }[]>`select account_id, count(*)::int as n from offers group by 1`;
    expect(owners).toHaveLength(2);
    expect(owners).toEqual(expect.arrayContaining([{ accountId: alice.accountId, n: 1 }, { accountId: bob.accountId, n: 1 }]));
    expect(errors).toEqual([]);
  });

  it("lets a Boutique owner invite teammates by email, who then work in the same stock, and remove them", async () => {
    const owner = await register("gerant@example.com");
    const clerk = await register("vendeur@example.com");
    // Sans l'équipe dans ses limites, pas d'invitation ; le verrou dit quel forfait l'ouvre.
    const refused = await req("POST", "/api/team/invitations", { body: { email: "vendeur@example.com" }, cookie: owner.cookie });
    expect([refused.status, refused.json.error.details.requiredPlan]).toEqual([403, "boutique"]);
    expect((await req("GET", "/api/account", { cookie: owner.cookie })).json.upgrades.team).toEqual({ id: "boutique", name: "Boutique" });
    testPlans.set(owner.accountId, "boutique");

    const invited = await req("POST", "/api/team/invitations", { body: { email: "Vendeur@Example.com" }, cookie: owner.cookie });
    expect(invited.status).toBe(201);
    expect(mails.at(-1)).toMatchObject({ to: "vendeur@example.com", subject: "Tu es invité sur Dexlane" });
    const token = new URL(mails.at(-1)!.text.match(/https:\/\/\S+/)![0]).searchParams.get("token")!;
    expect((await req("GET", "/api/team", { cookie: owner.cookie })).json.invitations).toEqual([expect.objectContaining({ email: "vendeur@example.com" })]);

    // Une autre adresse ne peut pas utiliser le lien.
    const intruder = await register("intrus@example.com");
    // L'interface redit l'erreur dans la langue de l'utilisateur d'après son code : l'adresse attendue vient avec (#224).
    expect((await req("POST", "/api/team/invitations/accept", { body: { token }, cookie: intruder.cookie })).json.error)
      .toMatchObject({ code: "INVITATION_OTHER_EMAIL", details: { email: "vendeur@example.com" } });
    expect((await req("POST", "/api/team/invitations/preview", { body: { token }, cookie: clerk.cookie })).json).toEqual({ email: "vendeur@example.com", invitedBy: "gerant@example.com", matches: true });
    expect((await req("POST", "/api/team/invitations/accept", { body: { token }, cookie: clerk.cookie })).json).toEqual({ ok: true, accountId: owner.accountId });
    expect((await req("POST", "/api/team/invitations/accept", { body: { token }, cookie: clerk.cookie })).status).toBe(404);

    // Le vendeur voit maintenant le stock de la boutique, et pas l'inverse.
    expect((await req("POST", "/api/locations", { body: { code: "VITRINE" }, cookie: owner.cookie })).status).toBe(201);
    expect((await req("GET", "/api/locations", { cookie: clerk.cookie })).json.locations.map((l: { code: string }) => l.code)).toContain("VITRINE");
    const team = (await req("GET", "/api/team", { cookie: clerk.cookie })).json;
    expect(team.members.map((m: { email: string; isOwner: boolean }) => [m.email, m.isOwner])).toEqual([["gerant@example.com", true], ["vendeur@example.com", false]]);
    expect(team.canManage).toBe(false);
    // Le pays et la devise du compte sont l'affaire du propriétaire (#219).
    expect((await req("PUT", "/api/account/market", { body: { country: "BE" }, cookie: clerk.cookie })).json.error.code).toBe("OWNER_ONLY");
    expect((await req("PUT", "/api/account/market", { body: { country: "BE" }, cookie: owner.cookie })).json).toMatchObject({ country: "BE", currency: "EUR" });
    expect((await req("GET", "/api/account", { cookie: clerk.cookie })).json).toMatchObject({ country: "BE", currency: "EUR" });

    // Retiré : ses sessions sont fermées et il repart sur un compte vide.
    const clerkId = team.members[1].id;
    expect((await req("DELETE", `/api/team/members/${clerkId}`, { cookie: owner.cookie })).status).toBe(200);
    expect((await req("GET", "/api/stock", { cookie: clerk.cookie })).status).toBe(401);
    const back = await req("POST", "/api/auth/sign-in/email", { body: { email: "vendeur@example.com", password: "un-bon-mot-de-passe" } });
    const fresh = (await req("GET", "/api/account", { cookie: back.cookie })).json.accountId;
    expect([fresh === owner.accountId, fresh === clerk.accountId]).toEqual([false, false]);
    expect((await req("GET", "/api/locations", { cookie: back.cookie })).json.locations).toEqual([]);
    expect(errors).toEqual([]);
  });

  it("counts scans against the plan, refuses the scan past the monthly cap or too fast, and keeps a batch card to identify by hand", async () => {
    const seller = await register("scanne@example.com");
    const as = (id: string) => ({ "Content-Type": "image/jpeg", "X-Dexlane-Account": id });
    // Le compte d'installation n'a pas de plafond.
    expect((await req("GET", "/api/account")).json.scans).toMatchObject({ limit: null, remaining: null });
    expect((await req("GET", "/api/account", { cookie: seller.cookie })).json.scans).toEqual({ used: 0, limit: 50, remaining: 50 });

    expect((await scan({ headers: as(seller.accountId) })).status).toBe(200);
    const [row] = await sql`select source, cost_usd::float as cost from scan_usage where account_id = ${seller.accountId}`;
    expect(row).toEqual({ source: "single", cost: 0.008 });

    // Plafond du mois atteint (Découverte : 50 scans).
    const month = (await req("GET", "/api/account", { cookie: seller.cookie })).json.quota.month;
    await sql`insert into scan_usage (account_id, month, source, created_at)
      select ${seller.accountId}, ${month}, 'single', now() - interval '1 hour' from generate_series(1, 49)`;
    const refused = await scan({ headers: as(seller.accountId) });
    expect([refused.status, refused.json.error.code]).toEqual([402, "SCAN_QUOTA_EXCEEDED"]);
    expect((await req("GET", "/api/account", { cookie: seller.cookie })).json.scans).toEqual({ used: 50, limit: 50, remaining: 0 });

    // Dans un lot, la carte est tout de même enregistrée avec sa photo, à identifier à la main.
    await call("POST", "/api/locations", { body: { code: "BAC-Q" }, headers: { "X-Dexlane-Account": seller.accountId } });
    const batch = (await call("POST", "/api/scan-batches", { body: { locationCode: "BAC-Q" }, headers: { "X-Dexlane-Account": seller.accountId } })).json;
    const item = await call("POST", `/api/scan-batches/${batch.id}/items?position=1&fileName=a.jpg`, { body: new Uint8Array([0xff, 0xd8, 0xff, 7]), headers: as(seller.accountId), key: null });
    expect(item.status).toBe(201);
    expect(JSON.stringify(item.json)).toContain("SCAN_QUOTA_EXCEEDED");

    // De plus larges limites, puis un pack, rouvrent le mois, scans compris.
    testPlans.set(seller.accountId, "solo");
    expect((await req("GET", "/api/account", { cookie: seller.cookie })).json.scans).toEqual({ used: 50, limit: 300, remaining: 250 });
    await addPack(seller.accountId, month);
    expect((await req("GET", "/api/account", { cookie: seller.cookie })).json.scans.limit).toBe(800);

    // Garde-fou de débit : 60 scans par minute, même avec du quota.
    await sql`insert into scan_usage (account_id, month, source) select ${seller.accountId}, ${month}, 'batch' from generate_series(1, 60)`;
    const fast = await scan({ headers: as(seller.accountId) });
    expect([fast.status, fast.json.error.code]).toEqual([429, "SCAN_RATE_LIMITED"]);

    // Une panne de lecture ne consomme pas de scan ; une lecture refusée par le modèle, payée, compte même si la requête échoue.
    await sql`delete from scan_usage where account_id = ${seller.accountId} and created_at > now() - interval '5 minutes'`;
    const before = (await req("GET", "/api/account", { cookie: seller.cookie })).json.scans.used;
    const ok = recognize;
    recognize = async () => { throw new Error("vision down"); };
    expect((await scan({ headers: as(seller.accountId) })).json.error.code).toBe("SCAN_UNAVAILABLE");
    expect((await req("GET", "/api/account", { cookie: seller.cookie })).json.scans.used).toBe(before);
    recognize = async () => { throw new RecognitionError("REFUSED", "refused"); };
    expect((await scan({ headers: as(seller.accountId) })).status).toBeGreaterThanOrEqual(400);
    expect((await req("GET", "/api/account", { cookie: seller.cookie })).json.scans.used).toBe(before + 1);
    errors.length = 0;

    // Des scans simultanés ne dépassent pas le plafond : il en reste 2, sur 5 envoyés en même temps, 2 passent.
    recognize = ok;
    const used = (await req("GET", "/api/account", { cookie: seller.cookie })).json.scans.used;
    await sql`insert into scan_usage (account_id, month, source, created_at)
      select ${seller.accountId}, ${month}, 'single', now() - interval '1 hour' from generate_series(1, ${800 - used - 2})`;
    const burst = await Promise.all(Array.from({ length: 5 }, () => scan({ headers: as(seller.accountId) })));
    expect(burst.map((r) => r.status).sort()).toEqual([200, 200, 402, 402, 402]);
    expect((await req("GET", "/api/account", { cookie: seller.cookie })).json.scans).toMatchObject({ used: 800, remaining: 0 });
  });

  it("exports a seller's data and erases the account with its journals, without touching another account", async () => {
    const seller = await register("efface@example.com");
    const other = await register("autre@example.com");
    expect((await req("POST", "/api/locations", { body: { code: "BOITE-1" }, cookie: seller.cookie })).status).toBe(201);
    expect((await req("POST", "/api/locations", { body: { code: "AUTRE" }, cookie: other.cookie })).status).toBe(201);
    // Une invitation écrit dans le journal d'audit, en ajout seul.
    testPlans.set(seller.accountId, "boutique");
    expect((await req("POST", "/api/team/invitations", { body: { email: "aide@example.com" }, cookie: seller.cookie })).status).toBe(201);

    // Portabilité : ses données à lui, sans secret.
    const exported = await req("GET", "/api/account/export", { cookie: seller.cookie });
    expect(exported.status).toBe(200);
    expect(exported.json).toMatchObject({ format: "dexlane-export/1", account: { id: seller.accountId }, users: [{ email: "efface@example.com" }] });
    expect(exported.json.data.locations.map((l: { code: string }) => l.code)).toEqual(["BOITE-1"]);
    expect(exported.json.data.audit_events.length).toBeGreaterThan(0);
    expect(JSON.stringify(exported.json)).not.toMatch(/password|token_hash|"AUTRE"/);

    // Effacement : le mot de passe et le mot « SUPPRIMER » sont exigés.
    expect((await req("POST", "/api/account/delete", { body: { password: "faux", confirm: "SUPPRIMER" }, cookie: seller.cookie })).json.error.code).toBe("WRONG_PASSWORD");
    expect((await req("POST", "/api/account/delete", { body: { password: "un-bon-mot-de-passe", confirm: "oui" }, cookie: seller.cookie })).status).toBe(400);
    const scheduled = await req("POST", "/api/account/delete", { body: { password: "un-bon-mot-de-passe", confirm: "SUPPRIMER" }, cookie: seller.cookie });
    expect(scheduled.json).toMatchObject({ ok: true, deleted: "scheduled" });
    // Délai de grâce (#156) : le compte reste ouvert d'ici là, et la suppression s'annule.
    expect((await req("GET", "/api/account", { cookie: seller.cookie })).json.deletionScheduledFor).toBe(scheduled.json.scheduledFor);
    expect(new Date(scheduled.json.scheduledFor).getTime() - Date.now()).toBeGreaterThan(6.9 * 86_400_000);
    expect((await req("POST", "/api/account/delete/cancel", { body: {}, cookie: seller.cookie })).json).toEqual({ ok: true, cancelled: true });
    expect((await req("GET", "/api/account", { cookie: seller.cookie })).json.deletionScheduledFor).toBeNull();
    expect((await req("POST", "/api/account/delete", { body: { password: "un-bon-mot-de-passe", confirm: "SUPPRIMER" }, cookie: seller.cookie })).status).toBe(200);
    // À la date prévue, la tâche de la file efface le compte, juste après l'e-mail qui le dit.
    mails.length = 0;
    clock = new Date(Date.now() + 8 * 86_400_000);
    const processed = await req("POST", "/api/emails/process");
    clock = null;
    expect(processed.json.deletions).toBe(1);
    expect(mails.map((m) => [m.to, m.subject])).toEqual([["efface@example.com", "Ton compte Dexlane a été supprimé"]]);
    expect((await req("GET", "/api/account", { cookie: seller.cookie })).status).toBe(401);
    expect((await req("POST", "/api/auth/sign-in/email", { body: { email: "efface@example.com", password: "un-bon-mot-de-passe" } })).status).toBe(401);
    for (const table of ["locations", "audit_events", "app_settings"]) {
      expect(await sql`select count(*)::int as n from ${sql(table)} where account_id = ${seller.accountId}`).toEqual([{ n: 0 }]);
    }
    expect(await sql`select count(*)::int as n from accounts where id = ${seller.accountId}`).toEqual([{ n: 0 }]);
    // Les journaux restent en ajout seul en dehors d'un effacement.
    await expect(sql`delete from audit_events where account_id = ${other.accountId}`).rejects.toThrow(/append-only/);
    // L'autre compte n'a rien perdu.
    expect((await req("GET", "/api/locations", { cookie: other.cookie })).json.locations.map((l: { code: string }) => l.code)).toEqual(["AUTRE"]);
    expect(errors).toEqual([]);
  });

  it("lets each user set, replace and remove their own profile photo, which only their team sees", async () => {
    const owner = await register("photo-gerant@example.com");
    const clerk = await register("photo-vendeur@example.com");
    const outsider = await register("photo-autre@example.com");
    const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 1, 2, 3]);
    const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 4, 5, 6]);
    /** Requête binaire du serveur web pour un navigateur (`cookie`), ou en son nom propre. */
    async function raw(method: string, path: string, opts: { cookie?: string; body?: Uint8Array; type?: string } = {}) {
      const headers: Record<string, string> = { Authorization: `Bearer ${TOKEN}`, Origin: BASE };
      if (opts.cookie !== undefined) Object.assign(headers, { Cookie: opts.cookie, "X-Dexlane-Browser": "1" });
      if (opts.body) headers["Content-Type"] = opts.type ?? "image/jpeg";
      const res = await accountsApp.request(path, { method, headers, body: opts.body as RequestInit["body"] });
      const bytes = new Uint8Array(await res.arrayBuffer());
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let json: any = null;
      try {
        json = JSON.parse(new TextDecoder().decode(bytes));
      } catch {
        // contenu binaire
      }
      return { status: res.status, type: res.headers.get("Content-Type"), bytes, json };
    }
    const avatarOf = async (who: { cookie: string }) => (await req("GET", "/api/account", { cookie: who.cookie })).json.avatar;
    expect(await avatarOf(owner)).toBeNull();

    // Envoi : l'adresse revient, et le compte la donne.
    const files = accountPhotos.count();
    const first = await raw("PUT", "/api/account/avatar", { cookie: owner.cookie, body: JPEG });
    expect(first.status).toBe(200);
    expect(first.json.avatar).toMatch(/^\/api\/users\/[^/]+\/avatar\?v=\d+$/);
    expect(await avatarOf(owner)).toBe(first.json.avatar);
    const content = await raw("GET", first.json.avatar, { cookie: owner.cookie });
    expect([content.status, content.type, [...content.bytes]]).toEqual([200, "image/jpeg", [...JPEG]]);

    // Le contenu est vérifié, pas seulement le type annoncé ; vide, trop lourde ou sans session : refusée.
    expect((await raw("PUT", "/api/account/avatar", { cookie: owner.cookie, body: new TextEncoder().encode("<svg onload=alert(1)>"), type: "image/png" })).json.error.code).toBe("UNSUPPORTED_MEDIA_TYPE");
    expect((await raw("PUT", "/api/account/avatar", { cookie: owner.cookie, body: new Uint8Array(0) })).status).toBe(400);
    const heavy = new Uint8Array(512 * 1024 + 1);
    heavy.set(JPEG);
    expect((await raw("PUT", "/api/account/avatar", { cookie: owner.cookie, body: heavy })).status).toBe(413);
    expect((await raw("PUT", "/api/account/avatar", { body: JPEG })).status).toBe(403);
    expect(await avatarOf(owner)).toBe(first.json.avatar);

    // Une nouvelle photo remplace l'ancienne, dont le fichier quitte le stockage. Le type retenu est celui du contenu.
    const second = await raw("PUT", "/api/account/avatar", { cookie: owner.cookie, body: PNG, type: "image/webp" });
    expect(second.status).toBe(200);
    expect(second.json.avatar).not.toBe(first.json.avatar);
    expect(accountPhotos.count()).toBe(files + 1);
    expect((await raw("GET", second.json.avatar, { cookie: owner.cookie })).type).toBe("image/png");

    // L'équipe la voit ; une personne d'un autre compte, non.
    testPlans.set(owner.accountId, "boutique");
    await req("POST", "/api/team/invitations", { body: { email: "photo-vendeur@example.com" }, cookie: owner.cookie });
    const token = new URL(mails.at(-1)!.text.match(/https:\/\/\S+/)![0]).searchParams.get("token")!;
    expect((await req("POST", "/api/team/invitations/accept", { body: { token }, cookie: clerk.cookie })).status).toBe(200);
    const team = (await req("GET", "/api/team", { cookie: clerk.cookie })).json;
    expect(team.members.map((m: { email: string; avatar: string | null }) => [m.email, m.avatar])).toEqual([
      ["photo-gerant@example.com", second.json.avatar], ["photo-vendeur@example.com", null],
    ]);
    expect((await raw("GET", second.json.avatar, { cookie: clerk.cookie })).status).toBe(200);
    expect((await raw("GET", second.json.avatar, { cookie: outsider.cookie })).status).toBe(404);

    // Chacun ne change que la sienne : il n'y a pas de route pour la photo d'un autre.
    const ownerId = team.members[0].id as string;
    expect((await raw("PUT", `/api/users/${ownerId}/avatar`, { cookie: clerk.cookie, body: JPEG })).status).toBe(404);
    expect((await raw("DELETE", `/api/users/${ownerId}/avatar`, { cookie: clerk.cookie })).status).toBe(404);
    expect((await raw("PUT", "/api/account/avatar", { cookie: clerk.cookie, body: JPEG })).status).toBe(200);
    expect(await avatarOf(owner)).toBe(second.json.avatar);

    // Retirée : plus de photo, ni de fichier.
    expect((await raw("DELETE", "/api/account/avatar", { cookie: owner.cookie })).json).toEqual({ avatar: null });
    expect(await avatarOf(owner)).toBeNull();
    expect((await raw("GET", second.json.avatar, { cookie: owner.cookie })).status).toBe(404);
    expect(accountPhotos.count()).toBe(files + 1);

    // Un membre qui supprime son accès emporte sa photo.
    expect((await req("POST", "/api/account/delete", { body: { password: "un-bon-mot-de-passe", confirm: "SUPPRIMER" }, cookie: clerk.cookie })).json.deleted).toBe("user");
    expect(accountPhotos.count()).toBe(files);
    expect(await sql`select count(*)::int as n from user_avatars`).toEqual([{ n: 0 }]);
    expect(errors).toEqual([]);
  });

  it("lets a teammate delete only their own user, and keeps the installation account from being deleted", async () => {
    const owner = await register("patron@example.com");
    const clerk = await register("equipier@example.com");
    testPlans.set(owner.accountId, "boutique");
    await req("POST", "/api/team/invitations", { body: { email: "equipier@example.com" }, cookie: owner.cookie });
    const token = new URL(mails.at(-1)!.text.match(/https:\/\/\S+/)![0]).searchParams.get("token")!;
    expect((await req("POST", "/api/team/invitations/accept", { body: { token }, cookie: clerk.cookie })).status).toBe(200);
    expect((await req("POST", "/api/locations", { body: { code: "COMPTOIR" }, cookie: owner.cookie })).status).toBe(201);

    const left = await req("POST", "/api/account/delete", { body: { password: "un-bon-mot-de-passe", confirm: "SUPPRIMER" }, cookie: clerk.cookie });
    expect(left.json).toEqual({ ok: true, deleted: "user" });
    expect((await req("GET", "/api/team", { cookie: owner.cookie })).json.members.map((m: { email: string }) => m.email)).toEqual(["patron@example.com"]);
    expect((await req("GET", "/api/locations", { cookie: owner.cookie })).json.locations.map((l: { code: string }) => l.code)).toEqual(["COMPTOIR"]);

    // Le compte d'installation (celui du serveur) ne se supprime pas.
    await req("POST", "/api/setup/owner", { body: { email: "serveur@example.com", password: "secret-du-serveur" } });
    const admin = await req("POST", "/api/auth/sign-in/email", { body: { email: "serveur@example.com", password: "secret-du-serveur" } });
    expect((await req("POST", "/api/account/delete", { body: { password: "secret-du-serveur", confirm: "SUPPRIMER" }, cookie: admin.cookie })).json.error.code).toBe("INSTALLATION_ACCOUNT");
    expect(errors).toEqual([]);
  });
});

describe("plans", () => {
  // Un canal réel factice : les publications simulées ne comptent pas dans le quota, les réelles si.
  const sent: { sku: string; title: string; priceCents: number }[] = [];
  const liveApp = createApp({
    sql, token: TOKEN, entitlements: testLimits, recognizer: () => ({ recognize: (image) => recognize(image) }), tcgdex: () => tcgdex, photos: createMemoryPhotoStore(),
    onError: (e) => errors.push(e),
    channels: {
      ebay: {
        publish: async (i) => {
          sent.push({ sku: i.offerSku, title: i.title, priceCents: i.priceCents });
          return { externalId: `EB-${i.offerSku}`, url: null };
        },
        setQuantity: async () => undefined, end: async () => undefined, fetchOrders: async () => [],
      },
    },
  });
  beforeEach(() => void (sent.length = 0));

  /** Requête du serveur pour un compte donné (comme la tâche planifiée). */
  async function as(accountId: string, method: string, path: string, body?: unknown) {
    const headers: Record<string, string> = { Authorization: `Bearer ${TOKEN}`, "X-Dexlane-Account": accountId };
    if (method === "POST") headers["Idempotency-Key"] = crypto.randomUUID();
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const res = await liveApp.request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, json: (await res.json()) as any }; // eslint-disable-line @typescript-eslint/no-explicit-any
  }

  /** Un compte au forfait donné, avec `n` cartes différentes prêtes à publier (prix et photo), et eBay en réel. */
  async function account(plan: string, n: number) {
    const [{ id }] = await sql<[{ id: string }]>`insert into accounts default values returning id`;
    testPlans.set(id, plan);
    await as(id, "POST", "/api/locations", { code: "BOX-01" });
    const offers: string[] = [];
    const variants = (await as(id, "GET", "/api/catalog/cards?name=fouinar")).json.candidates[0].variants as { id: string }[];
    const dracaufeu = (await as(id, "GET", "/api/catalog/cards?name=dracaufeu")).json.candidates[0].variants as { id: string }[];
    const pool = [...variants, ...dracaufeu].map((v) => v.id);
    const conditions = ["MT", "NM", "EX", "GD", "LP", "PL", "PO"];
    for (let i = 0; i < n; i++) {
      // La photo du scan appartient au compte qui scanne.
      const res = await liveApp.request("/api/scans", {
        method: "POST", headers: { Authorization: `Bearer ${TOKEN}`, "X-Dexlane-Account": id, "Content-Type": "image/jpeg" }, body: new Uint8Array([0xff, 0xd8, 0xff, i]),
      });
      const scanned = { json: (await res.json()) as { photo: { id: string } } };
      const received = await as(id, "POST", "/api/inventory/receive", {
        variantId: pool[i % pool.length], condition: conditions[Math.floor(i / pool.length)], quantity: 1, locationCode: "BOX-01", unitCostCents: 50,
        unique: true, photoIds: [scanned.json.photo.id],
      });
      expect(received.status).toBe(201);
      await as(id, "POST", `/api/pricing/offers/${received.json.offer.id}/price`, { targetPriceCents: 300 + i });
      offers.push(received.json.offer.id);
    }
    expect((await as(id, "PUT", "/api/channels/ebay", { mode: "LIVE" })).status).toBe(200);
    return { id, offers };
  }

  it("counts each first publication against the monthly quota, refuses past it until a pack or an upgrade, and never counts a revision", async () => {
    const { id, offers } = await account("decouverte", 3);
    // Quota réduit à 2 pour le test : on simule 18 cartes déjà publiées ce mois-ci.
    const month = (await as(id, "GET", "/api/account")).json.quota.month;
    for (let i = 0; i < 18; i++) {
      const [{ id: fake }] = await sql<[{ id: string }]>`
        insert into offers (account_id, offer_sku, variant_id, condition, is_unique)
        select ${id}, ${`FAKE-${i}`}, variant_id, condition, true from offers where id = ${offers[0]!} returning id`;
      await sql`insert into publication_usage (account_id, offer_id, channel, month) values (${id}, ${fake}, 'ebay', ${month})`;
    }
    expect((await as(id, "GET", "/api/account")).json.quota).toMatchObject({ used: 18, included: 20, limit: 20, remaining: 2 });
    await sql`insert into auth_users (id, name, email, "emailVerified", "accountId") values (${`quota-${id}`}, 'Vendeur', ${`quota-${id}@example.com`}, true, ${id})`;

    for (const offerId of offers.slice(0, 2)) expect((await as(id, "POST", `/api/listings/offers/${offerId}/publish`, { channel: "ebay" })).status).toBe(200);
    const refused = await as(id, "POST", `/api/listings/offers/${offers[2]}/publish`, { channel: "ebay" });
    expect([refused.status, refused.json.error.code]).toEqual([402, "QUOTA_EXCEEDED"]);
    expect(refused.json.error.details).toMatchObject({ used: 20, limit: 20, plan: "decouverte", pack: { cards: 500, priceCents: 1000 } });
    // 80 % puis 100 % : un e-mail chacun, une fois par mois (#156).
    const quotaMails = await sql<{ template: string; dedupKey: string; payload: Record<string, unknown> }[]>`
      select template, dedup_key, payload from email_log where account_id = ${id} order by created_at`;
    expect(quotaMails.map((m) => [m.template, m.dedupKey])).toEqual([["quota_80", `${id}:${month.slice(0, 7)}`], ["quota_reached", `${id}:${month.slice(0, 7)}`]]);
    expect(quotaMails[0]!.payload).toMatchObject({ used: 19, quota: 20, reserve: 0 });
    expect(quotaMails[1]!.payload).toMatchObject({ pack: { cards: 500, priceCents: 1000 }, upgradePlan: null });

    // Réviser une annonce déjà en ligne (son prix) ne compte pas, même quota atteint.
    expect((await as(id, "POST", `/api/listings/offers/${offers[0]}/publish`, { channel: "ebay" })).status).toBe(200);
    // Un pack (ajouté par l'édition) rouvre le quota pour le mois.
    await addPack(id, month);
    expect((await as(id, "GET", "/api/account")).json.quota).toMatchObject({ used: 20, packCards: 500, limit: 520, remaining: 500 });
    expect((await as(id, "POST", `/api/listings/offers/${offers[2]}/publish`, { channel: "ebay" })).status).toBe(200);
    expect((await as(id, "GET", "/api/account")).json.quota.used).toBe(21);
  });

  it("keeps bulk publication, price sync and suggestions to the limits that include them", async () => {
    const { id, offers } = await account("decouverte", 2);
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());

    const bulk = await as(id, "POST", "/api/publications/plan", { channel: "ebay", startOn: today, perDay: 5, offerIds: offers });
    expect([bulk.status, bulk.json.error.code, bulk.json.error.details.requiredPlan]).toEqual([403, "FEATURE_NOT_IN_PLAN", "solo"]);
    // Une carte à la fois reste possible.
    expect((await as(id, "POST", "/api/publications/plan", { channel: "ebay", startOn: today, perDay: 5, offerIds: [offers[0]] })).status).toBe(200);
    // Publier tout de suite une sélection, c'est aussi la publication en masse (#184).
    const now = await as(id, "POST", "/api/publications/publish", { channel: "ebay", offerIds: offers });
    expect([now.status, now.json.error.code]).toEqual([403, "FEATURE_NOT_IN_PLAN"]);
    expect(sent).toEqual([]);
    const suggestions = await as(id, "GET", `/api/stock/${offers[0]}/suggestions`);
    expect([suggestions.status, suggestions.json.error.details.requiredPlan]).toEqual([403, "pro"]);

    // Sans synchronisation : un nouveau prix ne part pas sur l'annonce en ligne.
    expect((await as(id, "POST", `/api/listings/offers/${offers[1]}/publish`, { channel: "ebay" })).status).toBe(200);
    sent.length = 0;
    await as(id, "POST", `/api/pricing/offers/${offers[1]}/price`, { targetPriceCents: 999 });
    expect(sent).toEqual([]);

    // De plus larges limites : la synchronisation et les suggestions s'ouvrent ; le prix suivant part tout seul.
    testPlans.set(id, "pro");
    expect((await as(id, "GET", "/api/account")).json.limits).toMatchObject({ plan: { id: "pro" }, cardsPerMonth: 750, features: ["ebay", "bulk", "sync", "suggestions"] });
    await as(id, "POST", `/api/pricing/offers/${offers[1]}/price`, { targetPriceCents: 1099 });
    expect(sent).toEqual([expect.objectContaining({ priceCents: 1099 })]);
    const ok = await as(id, "GET", `/api/stock/${offers[0]}/suggestions`);
    expect(ok.json.title.suggested).toMatch(/^Fouinar 136\/189 Ténèbres Embrasées/);
    expect(ok.json.title.suggested.length).toBeLessThanOrEqual(80);
    // Le titre suggéré, une fois appliqué, part aussi sur l'annonce.
    sent.length = 0;
    const titled = await as(id, "PUT", `/api/stock/${offers[1]}/title`, { title: "Dracaufeu holo set de base" });
    expect(titled.json.text.title).toBe("Dracaufeu holo set de base");
    expect(sent.map((x) => x.title)).toEqual(["Dracaufeu holo set de base"]);

    expect(errors).toEqual([]);
  });

  it("finishes a scheduled run started under the quota: packs cover the overrun on a paid plan, the free plan postpones it", async () => {
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
    for (const plan of ["solo", "decouverte"]) {
      const { id, offers } = await account("solo", 3);
      const month = (await as(id, "GET", "/api/account")).json.quota.month;
      // Plus qu'une carte de quota.
      const limit = plan === "solo" ? 150 : 20;
      for (let i = 0; i < limit - 1; i++) {
        const [{ id: fake }] = await sql<[{ id: string }]>`
          insert into offers (account_id, offer_sku, variant_id, condition, is_unique)
          select ${id}, ${`FAKE-${i}`}, variant_id, condition, true from offers where id = ${offers[0]!} returning id`;
        await sql`insert into publication_usage (account_id, offer_id, channel, month) values (${id}, ${fake}, 'ebay', ${month})`;
      }
      expect((await as(id, "POST", "/api/publications/plan", { channel: "ebay", startOn: today, perDay: 10, offerIds: offers })).json.planned).toBe(3);
      testPlans.set(id, plan);
      const run = (await as(id, "POST", "/api/publications/run")).json;
      if (plan === "solo") {
        expect(run).toEqual({ published: 3, failed: 0, postponed: 0, packsAdded: 1 });
        expect((await as(id, "GET", "/api/account")).json.quota).toMatchObject({ used: 152, limit: 650, packs: [expect.objectContaining({ automatic: true, cards: 500 })] });
      } else {
        expect(run).toEqual({ published: 1, failed: 0, postponed: 2, packsAdded: 0 });
        const pending = await sql<{ plannedOn: string }[]>`select to_char(planned_on, 'YYYY-MM-DD') as planned_on from scheduled_publications where account_id = ${id} and status = 'PENDING'`;
        expect(pending.map((p) => p.plannedOn)).toEqual([expect.stringMatching(/-01$/), expect.stringMatching(/-01$/)]);
        expect(pending[0]!.plannedOn > today).toBe(true);
      }
    }
  });

  it("bundles cards into a lot sold as one listing, which counts as one card, and dissolves it back", async () => {
    const { id, offers } = await account("decouverte", 3);
    const lot = await as(id, "POST", "/api/lots", { title: "Lot de 3 cartes Pokémon", priceCents: 1500, items: offers.map((offerId) => ({ offerId, qty: 1 })) });
    expect(lot.status).toBe(201);
    expect(lot.json).toMatchObject({ title: "Lot de 3 cartes Pokémon", cards: 3, costCents: 150, status: "IN_STOCK", priceCents: 1500 });
    expect(lot.json.offerSku).toMatch(/^LOT-\d{6}$/);
    // Les cartes ont quitté le stock à l'unité ; le lot n'y apparaît pas comme une carte.
    expect((await as(id, "GET", "/api/stock")).json.items).toEqual([]);
    expect((await as(id, "POST", "/api/lots", { title: "Une seule", priceCents: 100, items: [{ offerId: offers[0], qty: 1 }] })).status).toBe(422);

    // Une annonce, une carte du quota ; la description liste les cartes.
    const published = await as(id, "POST", `/api/listings/offers/${lot.json.offerId}/publish`, { channel: "ebay" });
    expect(published.status).toBe(200);
    expect(sent.at(-1)).toMatchObject({ title: "Lot de 3 cartes Pokémon", priceCents: 1500 });
    expect((await as(id, "GET", "/api/account")).json.quota.used).toBe(1);
    const offer = (await as(id, "GET", "/api/listings/offers")).json.items.find((o: { kind: string }) => o.kind === "LOT");
    expect(offer.text.description).toContain("Lot de 3 cartes Pokémon :");
    expect(offer.text.description).toContain("- Fouinar");
    expect(offer.photos).toHaveLength(3);

    // Défait : l'annonce est retirée et les cartes reviennent.
    expect((await as(id, "DELETE", `/api/lots/${lot.json.offerId}`)).status).toBe(200);
    expect((await as(id, "GET", "/api/stock")).json.items).toHaveLength(3);
    expect((await as(id, "GET", "/api/lots")).json.lots[0].status).toBe("DISSOLVED");
    // Un refus à plusieurs causes dit laquelle, pour que l'interface l'écrive dans la langue de l'utilisateur (#224).
    const closed = await as(id, "DELETE", `/api/lots/${lot.json.offerId}`);
    expect([closed.status, closed.json.error]).toEqual([409, { code: "INVALID_STATE", message: "ce lot est déjà vendu ou défait", details: { reason: "LOT_CLOSED" } }]);

    // Un lot vendu suit le circuit habituel des ventes, sous son titre.
    const again = await as(id, "POST", "/api/lots", { title: "Lot commun", priceCents: 800, items: offers.slice(0, 2).map((offerId) => ({ offerId, qty: 1 })) });
    const sale = await as(id, "POST", "/api/orders", { lines: [{ offerId: again.json.offerId, qty: 1, unitPriceCents: 800 }], shippingMode: "HAND_DELIVERY" });
    expect(sale.status).toBe(201);
    expect(sale.json).toMatchObject({ cardNames: ["Lot commun"], lines: [{ card: { name: "Lot commun", lot: true }, allocations: [{ qty: 1 }] }] });
    expect((await as(id, "GET", "/api/lots")).json.lots.find((l: { offerId: string }) => l.offerId === again.json.offerId).status).toBe("RESERVED");
    // Le lien du colis (#321) montre les cartes du lot, pas son titre ; il se lit hors du compte du vendeur.
    const parcel = (await call("GET", `/api/public/parcels/${sale.json.parcelToken}`, { key: null })).json;
    expect(parcel.count).toBe(2);
    expect(parcel.cards.length).toBeGreaterThanOrEqual(1);
    expect(parcel.cards.map((c: { name: string }) => c.name)).not.toContain("Lot commun");
    expect((await as(id, "DELETE", `/api/lots/${again.json.offerId}`)).json.error).toMatchObject({ code: "INVALID_STATE", details: { reason: "LOT_IN_ORDER" } });
  });

  it("records a graded card's grader, grade and certificate, and puts the grade in its title", async () => {
    const { id, offers } = await account("decouverte", 1);
    const graded = await as(id, "PUT", `/api/stock/${offers[0]}/grading`, { grading: { grader: "PSA", grade: "9.5", certNumber: "12345678" } });
    expect(graded.json).toMatchObject({ grader: "PSA", grade: "9.5", certNumber: "12345678" });
    expect(graded.json.text.title).toContain("PSA 9.5");
    expect(graded.json.text.description).toContain("Gradée PSA 9.5, certificat n° 12345678");
    expect((await as(id, "PUT", `/api/stock/${offers[0]}/grading`, { grading: { grader: "PSA", grade: "11" } })).status).toBe(400);
    expect((await as(id, "PUT", `/api/stock/${offers[0]}/grading`, { grading: null })).json.grader).toBeNull();
  });

  it("files support requests, marked priority when the limits include priority support", async () => {
    const { id } = await account("solo", 0);
    expect((await as(id, "POST", "/api/support", { subject: "Question", message: "Comment exporter mon stock ?" })).json.priority).toBe(false);
    testPlans.set(id, "boutique");
    expect((await as(id, "POST", "/api/support", { subject: "Urgent", message: "Une annonce est partie au mauvais prix." })).json.priority).toBe(true);
    expect((await as(id, "GET", "/api/support")).json).toMatchObject({ priority: true, requests: [{ subject: "Urgent", priority: true }, { subject: "Question", priority: false }] });
  });
});

describe("eBay deals (in testing)", () => {
  it("is refused without early access, then scans watched cards and notifies each new deal once", async () => {
    const sent: { title: string; body: string }[] = [];
    const searches: { keywords: string; maxCents: number }[] = [];
    const listings = [
      { itemId: "v1|1|0", title: "Mew ex 151/165 FR", priceCents: 400, shippingCents: 100, condition: "NM" as const, language: "fr" },
      { itemId: "v1|2|0", title: "Mew ex 151/165", priceCents: 450, shippingCents: 100, condition: "EX" as const, language: "fr" },
    ];
    const dealApp = createApp({
      sql, token: TOKEN, entitlements: testLimits, recognizer: () => ({ recognize: (image) => recognize(image) }), photos: createMemoryPhotoStore(), tcgdex: () => tcgdex, onError: (e) => errors.push(e),
      push: async (_s, message) => { sent.push({ title: message.title, body: message.body.replace(/[  ]/g, " ") }); return "sent"; },
      dealSource: (marketplaceId) => ({
        currency: marketplaceId === "EBAY_FR" ? "EUR" : "?",
        search: async (q) => {
          searches.push({ keywords: q.keywords, maxCents: q.maxCents });
          return listings.filter((l) => l.priceCents <= q.maxCents).map(({ condition: _c, language: _l, ...l }) => ({ ...l, url: `https://www.ebay.fr/itm/${l.itemId}`, imageUrl: null, seller: null, currency: "EUR" }));
        },
        detail: async (itemId) => listings.find((l) => l.itemId === itemId)!,
      }),
    });
    const dcall = async (method: string, path: string, body?: unknown) => {
      const res = await dealApp.request(path, { method, headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: res.status, json: (await res.json()) as any }; // eslint-disable-line @typescript-eslint/no-explicit-any
    };

    tcgdex = fakeClient(["sv03.5-151"].map(card));
    await call("POST", "/api/catalog/sets/sv03.5/sync", { body: {}, key: null });
    const variantId = (await call("GET", "/api/catalog/cards?name=mew")).json.candidates[0].variants[0].id as string;
    await setBeta(true); // suivre une carte : Achats, en test lui aussi (#185)
    const watched = (await call("POST", "/api/watchlist", { body: { variantId }, key: null })).json.id as string;
    await setBeta(false);
    await dcall("POST", "/api/notifications/subscriptions", { endpoint: "https://push.example/phone", keys: { p256dh: "p".repeat(87), auth: "a".repeat(22) }, locale: "fr" });

    // Sans accès anticipé : 403 BETA_ONLY partout.
    expect((await dcall("GET", "/api/buying/ebay")).json.error.code).toBe("BETA_ONLY");
    expect((await dcall("POST", "/api/buying/ebay/scan")).status).toBe(403);
    expect((await dcall("PATCH", `/api/watchlist/${watched}/ebay`, { minCondition: "EX" })).status).toBe(403);

    await setBeta(true);
    expect((await dcall("GET", "/api/buying/ebay")).json).toMatchObject({ configured: true, discountPercent: 20, watches: [{ watchedId: watched, deals: [], checkedAt: null }] });

    // Mew-ex se vend 7,60 € : jusqu'à 6,08 € (−20 %). L'annonce NM à 5 € port compris est 34 % dessous ; l'EX (seuil 6,08 €) ne l'est pas assez.
    const scan = (await dcall("POST", "/api/buying/ebay/scan")).json;
    expect(scan).toMatchObject({ cards: 1, searched: 1, newDeals: 1, sent: 1 });
    expect(searches[0]).toEqual({ keywords: "Mew ex 151", maxCents: 608 });
    expect(sent).toEqual([{ title: "Bonne affaire eBay", body: "Mew-ex : 5,00 € port compris, 34 % sous son prix de vente." }]);
    const deals = (await dcall("GET", "/api/buying/ebay")).json.watches[0].deals;
    expect(deals).toMatchObject([{ itemId: "v1|1|0", condition: "NM", totalCents: 500, thresholdCents: 760, discountPercent: 34 }]);

    // Relevé à la demande : l'affaire déjà annoncée ne l'est plus.
    expect((await dcall("POST", "/api/buying/ebay/scan", { watchedId: watched })).json).toMatchObject({ newDeals: 0, sent: 0 });
    expect(sent).toHaveLength(1);

    // Réglages : l'écart commun et celui de la carte, validés.
    expect((await dcall("PUT", "/api/buying/ebay/settings", { discountPercent: 40 })).json).toEqual({ discountPercent: 40 });
    expect((await dcall("PUT", "/api/buying/ebay/settings", { discountPercent: 0 })).status).toBe(400);
    expect((await dcall("PATCH", `/api/watchlist/${watched}/ebay`, { discountPercent: 10, minCondition: "EX" })).status).toBe(200);
    expect((await dcall("PATCH", `/api/watchlist/${watched}/ebay`, { minCondition: "XX" })).status).toBe(400);
    const after = (await dcall("GET", "/api/buying/ebay")).json;
    expect(after).toMatchObject({ discountPercent: 40, watches: [{ discountPercent: 10, minCondition: "EX", checkedAt: null }] });

    // Sans clés eBay : la fonctionnalité le dit, rien n'est relevé.
    const bare = createApp({ sql, token: TOKEN, entitlements: testLimits, recognizer: () => ({ recognize: (image) => recognize(image) }), dealSource: null, onError: (e) => errors.push(e) });
    const res = await bare.request("/api/buying/ebay/scan", { method: "POST", headers: { Authorization: `Bearer ${TOKEN}` } });
    expect(res.status).toBe(503);
    const info = await bare.request("/api/buying/ebay", { headers: { Authorization: `Bearer ${TOKEN}` } });
    expect(((await info.json()) as { configured: boolean }).configured).toBe(false);
  });
});

describe("CardTrader (in testing)", () => {
  it("connects an account with its token, kept encrypted, and checks the stock against CardTrader's catalogue", async () => {
    const calls: string[] = [];
    const ctApp = createApp({
      sql, token: TOKEN, entitlements: testLimits, recognizer: () => ({ recognize: (image) => recognize(image) }), photos: createMemoryPhotoStore(), tcgdex: () => tcgdex, onError: (e) => errors.push(e),
      cardtraderFetch: (async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(String(input));
        calls.push(url.pathname.replace("/api/v2", ""));
        if (new Headers(init?.headers).get("Authorization") !== "Bearer jeton-cardtrader-valide-0001") return new Response("{}", { status: 401 });
        if (url.pathname.endsWith("/info")) return Response.json({ id: 1, name: "Boutique Test", shared_secret: "secret-partagé", user_id: 2 });
        if (url.pathname.endsWith("/expansions")) return Response.json([{ id: 2082, game_id: 5, code: "daa", name: "Darkness Ablaze" }]);
        if (url.pathname.endsWith("/blueprints/export")) {
          return Response.json([{
            id: 145397, name: "Furret", category_id: 73, expansion_id: 2082, fixed_properties: { collector_number: "136/189" },
            editable_properties: [{ name: "pokemon_language", possible_values: ["en", "fr"] }], card_market_ids: [483559], tcg_player_id: 219333,
          }]);
        }
        return new Response("{}", { status: 404 });
      }) as typeof fetch,
    });
    const ccall = async (method: string, path: string, body?: unknown) => {
      const res = await ctApp.request(path, { method, headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: res.status, json: (await res.json()) as any }; // eslint-disable-line @typescript-eslint/no-explicit-any
    };
    const token = "jeton-cardtrader-valide-0001";

    // En test (#258) : sans accès anticipé, rien ne se connecte.
    expect((await ccall("GET", "/api/channels/cardtrader/connection")).json).toEqual({ account: null });
    const refused = await ccall("PUT", "/api/channels/cardtrader/connection", { token });
    expect([refused.status, refused.json.error.code, refused.json.error.details.feature]).toEqual([403, "BETA_ONLY", "cardtrader"]);
    expect((await ccall("POST", "/api/channels/cardtrader/coverage")).status).toBe(403);
    const cardtrader = async () => (await ccall("GET", "/api/channels")).json.channels.find((ch: { id: string }) => ch.id === "cardtrader");
    expect(await cardtrader()).toMatchObject({ mode: "OFF", liveAvailable: false, liveBlocker: "BETA_ONLY" });
    await setBeta(true);
    expect(await cardtrader()).toMatchObject({ liveAvailable: false, liveBlocker: "CARDTRADER_NOT_CONNECTED" });
    expect((await ccall("PUT", "/api/channels/cardtrader", { mode: "LIVE" })).json.error).toMatchObject({ code: "CHANNEL_NOT_READY", details: { reason: "CARDTRADER_NOT_CONNECTED" } });

    // Un jeton que CardTrader refuse n'est pas gardé.
    const wrong = await ccall("PUT", "/api/channels/cardtrader/connection", { token: "jeton-cardtrader-inconnu-0002" });
    expect([wrong.status, wrong.json.error.code]).toEqual([422, "CARDTRADER_TOKEN_REFUSED"]);
    expect((await ccall("PUT", "/api/channels/cardtrader/connection", { token: "trop court" })).status).toBe(400);
    expect(await count("channel_accounts")).toBe(0);
    expect((await ccall("POST", "/api/channels/cardtrader/coverage")).json.error.code).toBe("CARDTRADER_NOT_CONNECTED");

    // Le bon jeton : le nom du compte s'affiche, le jeton est chiffré en base et ne revient jamais.
    const connected = await ccall("PUT", "/api/channels/cardtrader/connection", { token: ` ${token}\n` });
    expect(connected.json.account).toMatchObject({ username: "Boutique Test" });
    expect(JSON.stringify(connected.json)).not.toContain(token);
    const [stored] = await sql<{ refreshToken: string; environment: string }[]>`select refresh_token, environment from channel_accounts where channel = 'cardtrader'`;
    expect(stored!.refreshToken).not.toContain(token);
    expect(JSON.stringify(await sql`select after from audit_events where action = 'channel_connected'`)).not.toContain(token);
    // Compte connecté : le canal réel s'ouvre.
    expect(await cardtrader()).toMatchObject({ liveAvailable: true, liveBlocker: null });
    expect((await ccall("PUT", "/api/channels/cardtrader", { mode: "LIVE" })).status).toBe(200);
    expect(await cardtrader()).toMatchObject({ mode: "LIVE" });
    // Les canaux eBay ne voient pas ce compte.
    expect((await ccall("GET", "/api/channels/ebay/connection")).json.account).toBeNull();

    // Une carte en stock, reconnue par son identifiant Cardmarket.
    await call("POST", "/api/locations", { body: { code: "BOX-01" } });
    const fouinar = await fouinarReverse();
    await sql`update card_variants set cardmarket_product_id = 483559 where id = ${fouinar}`;
    await sql`update catalog_sets set abbreviation = 'DAA' where id = 'swsh3'`;
    await call("POST", "/api/inventory/receive", { body: { variantId: fouinar, condition: "NM", quantity: 1, locationCode: "BOX-01", unitCostCents: 20 } });
    expect((await ccall("POST", "/api/channels/cardtrader/coverage")).json).toEqual({ cards: 1, matched: 1, pending: 0, unmatchedCount: 0, unmatched: [] });
    expect(calls).toEqual(["/info", "/info", "/expansions", "/blueprints/export"]);

    // Compte oublié : plus de jeton, plus de contrôle, et le canal réel s'éteint.
    expect((await ccall("DELETE", "/api/channels/cardtrader/connection")).json).toEqual({ account: null });
    expect(await cardtrader()).toMatchObject({ mode: "OFF", liveAvailable: false, liveBlocker: "CARDTRADER_NOT_CONNECTED" });
    expect(await count("channel_accounts")).toBe(0);
    expect((await ccall("POST", "/api/channels/cardtrader/coverage")).status).toBe(409);
    expect(errors).toEqual([]);
  });
});

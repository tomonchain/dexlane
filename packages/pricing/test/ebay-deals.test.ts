import { describe, expect, it } from "vitest";
import { setTestMarket, useTestDb } from "@dexlane/db/testing";
import { DomainError } from "@dexlane/shared";
import {
  DEFAULT_SETTINGS, dealThresholds, judgeListing, claimNewDeals, listEbayDeals, savePricingSettings, scanEbayDeals, titleHasNumber,
  saveRates, updateEbayWatch, watchCard, type DealSource,
} from "../src";

/* Scanner de bonnes affaires eBay sur les cartes suivies (#128). */

const sql = useTestDb("pricing");
let seq = 0;

/** Carte suivie, avec un relevé Cardmarket : ventes sur 7 et 30 jours (en centimes). */
async function watched(name: string, reading: { week?: number; month?: number; ambiguous?: boolean; ageDays?: number } = {}, language = "fr") {
  const n = ++seq;
  const [c] = await sql<{ id: string }[]>`
    insert into catalog_cards (set_id, local_number, name, language) values ('base1', ${String(n)}, ${name}, ${language}) returning id`;
  const [v] = await sql<{ id: string }[]>`insert into card_variants (catalog_card_id, finish) values (${c!.id}, 'holo') returning id`;
  const at = sql`now() - make_interval(secs => ${(reading.ageDays ?? 1) * 86400})`;
  for (const [type, cents] of [["SOLD_AVG_7D", reading.week], ["SOLD_AVG_30D", reading.month]] as const) {
    if (cents === undefined) continue;
    await sql`
      insert into price_snapshots (variant_id, source, quote_type, currency, amount_cents, observed_at, variant_ambiguous)
      values (${v!.id}, 'cardmarket', ${type}, 'EUR', ${cents}, ${at}, ${reading.ambiguous ?? false})`;
  }
  const { id } = await watchCard(sql, { variantId: v!.id });
  return { id, number: String(n) };
}

type Listing = Awaited<ReturnType<DealSource["search"]>>[number];
type Detail = Awaited<ReturnType<DealSource["detail"]>>;

/** Source eBay simulée : les annonces de chaque recherche, l'état et la langue de chaque annonce. */
function fakeSource(listings: (Listing & Detail)[]) {
  const calls = { search: [] as { keywords: string; maxCents: number }[], detail: [] as string[] };
  const source: DealSource = {
    currency: "EUR",
    async search(q) {
      calls.search.push({ keywords: q.keywords, maxCents: q.maxCents });
      return listings.filter((l) => l.priceCents <= q.maxCents).map(({ condition: _c, language: _l, ...l }) => l);
    },
    async detail(itemId) {
      calls.detail.push(itemId);
      const l = listings.find((x) => x.itemId === itemId)!;
      return { condition: l.condition, language: l.language };
    },
  };
  return { source, calls };
}

const listing = (itemId: string, title: string, priceCents: number, condition: Detail["condition"], extra: Partial<Listing & Detail> = {}): Listing & Detail => ({
  itemId, title, url: `https://www.ebay.fr/itm/${itemId}`, imageUrl: null, seller: "vendeur", priceCents, shippingCents: 200, currency: "EUR",
  condition, language: "fr", ...extra,
});

describe("thresholds", () => {
  it("are the sale price for each condition, from completed sales only", () => {
    const now = new Date();
    const quotes = [
      { quoteType: "SOLD_AVG_7D" as const, amountCents: 10000, observedAt: now, variantAmbiguous: false },
      { quoteType: "SOLD_AVG_30D" as const, amountCents: 10000, observedAt: now, variantAmbiguous: false },
    ];
    const t = dealThresholds(quotes, DEFAULT_SETTINGS, now);
    expect(t).toMatchObject({ ok: true, marketCents: 10000, byCondition: { NM: 10000, EX: 8000, GD: 6500, PL: 3500 } });
    // Sans vente réussie (annonces seules), pas de seuil d'achat.
    expect(dealThresholds([{ quoteType: "LISTED_LOW", amountCents: 9000, observedAt: now, variantAmbiguous: false }], DEFAULT_SETTINGS, now))
      .toEqual({ ok: false, reason: "NO_SALES" });
    expect(dealThresholds(quotes.map((q) => ({ ...q, variantAmbiguous: true })), DEFAULT_SETTINGS, now)).toEqual({ ok: false, reason: "AMBIGUOUS_REFERENCE" });
  });

  it("judges a listing on its own condition, shipping included, with the card's minimum condition and language", () => {
    const thresholds = { MT: 10000, NM: 10000, EX: 8000, GD: 6500, LP: 5000, PL: 3500, PO: 2000 };
    const card = { language: "fr", minCondition: null, discountPercent: 20 };
    // 78 € + 2 € = 80 € pour une NM à 100 € : 20 % dessous.
    expect(judgeListing({ priceCents: 7800, shippingCents: 200, condition: "NM", language: "fr" }, card, thresholds))
      .toEqual({ thresholdCents: 10000, discountPercent: 20, isDeal: true });
    // Le même prix pour une EX (seuil 80 €) n'est pas une affaire.
    expect(judgeListing({ priceCents: 7800, shippingCents: 200, condition: "EX", language: "fr" }, card, thresholds).isDeal).toBe(false);
    // Une GD à 40 € port compris est 38 % sous son seuil de 65 €… sauf si la carte exige EX ou mieux.
    expect(judgeListing({ priceCents: 3800, shippingCents: 200, condition: "GD", language: null }, card, thresholds)).toMatchObject({ isDeal: true, discountPercent: 38 });
    expect(judgeListing({ priceCents: 3800, shippingCents: 200, condition: "GD", language: null }, { ...card, minCondition: "EX" }, thresholds).isDeal).toBe(false);
    // Une autre langue, un port inconnu, un état non renseigné : jamais une affaire.
    expect(judgeListing({ priceCents: 5000, shippingCents: 0, condition: "NM", language: "ja" }, card, thresholds).isDeal).toBe(false);
    expect(judgeListing({ priceCents: 5000, shippingCents: null, condition: "NM", language: "fr" }, card, thresholds).isDeal).toBe(false);
    expect(judgeListing({ priceCents: 5000, shippingCents: 0, condition: null, language: "fr" }, card, thresholds).isDeal).toBe(false);
  });

  it("finds the card number in a title as a number of its own", () => {
    expect(titleHasNumber("Dracaufeu 4/102 Set de Base", "4")).toBe(true);
    expect(titleHasNumber("Dracaufeu #004 holo", "4")).toBe(true);
    expect(titleHasNumber("Dracaufeu 14/102", "4")).toBe(false);
    expect(titleHasNumber("Lot 40 cartes", "4")).toBe(false);
    expect(titleHasNumber("Pikachu SWSH039 promo", "SWSH039")).toBe(true);
  });
});

describe("scan", () => {
  it("keeps the deals, reads each listing once, and notifies a deal only once", async () => {
    const card = await watched("Dracaufeu", { week: 10000, month: 10000 });
    const { source, calls } = fakeSource([
      listing("deal", `Dracaufeu ${card.number}/102 holo`, 7000, "NM"), // 72 € pour 100 € : −28 %
      listing("ex", `Dracaufeu ${card.number}/102`, 7000, "EX"), // 72 € pour 80 € : −10 %
      listing("other", `Dracaufeu 1${card.number}/102`, 5000, "NM"), // une autre carte
      listing("ja", `Dracaufeu ${card.number}/102 japonaise`, 5000, "NM", { language: "ja" }),
    ]);

    const first = await scanEbayDeals(sql, source, { defaultDiscount: 20 });
    expect(first).toMatchObject({ cards: 1, searched: 1 });
    // Recherche par nom et numéro, jusqu'à 80 € (100 € moins 20 %) : au-delà, rien ne peut être une affaire.
    expect(calls.search).toEqual([{ keywords: `Dracaufeu ${card.number}`, maxCents: 8000 }]);
    expect(calls.detail.sort()).toEqual(["deal", "ex", "ja"]);
    expect(first.newDeals).toMatchObject([{ watchedId: card.id, itemId: "deal", totalCents: 7200, thresholdCents: 10000, discountPercent: 28 }]);
    // Réservée une fois : un second relevé simultané ne l'annoncerait pas.
    expect(await claimNewDeals(sql, first.newDeals)).toHaveLength(1);
    expect(await claimNewDeals(sql, first.newDeals)).toEqual([]);

    const [watch] = await listEbayDeals(sql);
    expect(watch).toMatchObject({ watchedId: card.id, discountPercent: null, minCondition: null });
    expect(watch!.deals).toMatchObject([{ itemId: "deal", condition: "NM", totalCents: 7200, discountPercent: 28 }]);

    // Relu tout de suite : rien à faire avant le délai.
    expect((await scanEbayDeals(sql, source, { defaultDiscount: 20 })).cards).toBe(0);
    // À la demande : les annonces déjà lues ne sont pas relues, l'affaire déjà notifiée ne l'est plus.
    const again = await scanEbayDeals(sql, source, { defaultDiscount: 20, watchedId: card.id });
    expect(calls.detail).toHaveLength(3);
    expect(again.newDeals).toEqual([]);
  });

  it("uses the card's own gap and minimum condition, and drops listings that are gone", async () => {
    const card = await watched("Mew", { week: 10000, month: 10000 });
    const listings = [listing("gd", `Mew ${card.number}`, 3000, "GD"), listing("nm", `Mew ${card.number}`, 6000, "NM")];
    const { source } = fakeSource(listings);
    const deals = async (opts: { discount?: number }) => {
      await scanEbayDeals(sql, source, { defaultDiscount: opts.discount ?? 20, watchedId: card.id });
      return (await listEbayDeals(sql))[0]!.deals.map((d) => d.itemId).sort();
    };
    // GD à 32 € pour 65 € (−50 %), NM à 62 € pour 100 € (−38 %).
    expect(await deals({})).toEqual(["gd", "nm"]);
    await updateEbayWatch(sql, card.id, { minCondition: "EX" });
    expect(await deals({})).toEqual(["nm"]);
    await updateEbayWatch(sql, card.id, { discountPercent: 40, minCondition: null });
    expect(await deals({})).toEqual(["gd"]);
    await expect(updateEbayWatch(sql, card.id, { discountPercent: 95 })).rejects.toMatchObject({ code: "INVALID_DISCOUNT" });

    // L'annonce est terminée : elle disparaît au relevé suivant.
    listings.splice(0, 1);
    expect(await deals({})).toEqual([]);
    expect((await sql`select item_id from ebay_listings where watched_id = ${card.id}`).map((r) => r.itemId)).toEqual(["nm"]);
  });

  it("searches nothing for a card without a reliable sale price, and follows the pricing strategy", async () => {
    const card = await watched("Fouinar", { week: 2000, month: 2000, ambiguous: true });
    const { source, calls } = fakeSource([listing("x", `Fouinar ${card.number}`, 100, "NM")]);
    const result = await scanEbayDeals(sql, source, { defaultDiscount: 20 });
    expect(result).toMatchObject({ cards: 1, searched: 0, skipped: { AMBIGUOUS_REFERENCE: 1 } });
    expect(calls.search).toEqual([]);

    // Stratégie « vente rapide » : le prix de vente est plus bas, et le prix le plus haut cherché avec lui.
    const fast = await watched("Évoli", { week: 12000, month: 10000 });
    await savePricingSettings(sql, { ...DEFAULT_SETTINGS, strategy: "MARGIN" }, "test");
    const margin = fakeSource([]);
    await scanEbayDeals(sql, margin.source, { defaultDiscount: 20, watchedId: fast.id });
    await savePricingSettings(sql, { ...DEFAULT_SETTINGS, strategy: "FAST" }, "test");
    const quick = fakeSource([]);
    await scanEbayDeals(sql, quick.source, { defaultDiscount: 20, watchedId: fast.id });
    expect(quick.calls.search[0]!.maxCents).toBeLessThan(margin.calls.search[0]!.maxCents);
  });

  it("keeps going when eBay refuses one card, stops when eBay is down, and skips cards too cheap to search", async () => {
    const a = await watched("Salamèche", { week: 10000, month: 10000 });
    const b = await watched("Carapuce", { week: 10000, month: 10000 });
    const c = await watched("Bulbizarre", { week: 10000, month: 10000 });
    const cheap = await watched("Chenipan", { week: 40, month: 40 });
    const behaviour: Record<string, "ok" | "refused" | "down"> = { [a.number]: "ok", [b.number]: "refused", [c.number]: "ok" };
    const searched: string[] = [];
    const source: DealSource = {
      currency: "EUR",
      async search(q) {
        searched.push(q.keywords);
        const number = q.keywords.split(" ").pop()!;
        if (behaviour[number] === "refused") throw new DomainError("EBAY_REJECTED", "requête refusée");
        if (behaviour[number] === "down") throw new DomainError("EBAY_UNAVAILABLE", "eBay ne répond pas");
        return [{ itemId: `item-${number}`, title: `x ${number}/102`, url: "https://www.ebay.fr/itm/1", imageUrl: null, seller: null, priceCents: 5000, shippingCents: 0, currency: "EUR" }];
      },
      async detail() { return { condition: "NM", language: "fr" }; },
    };
    const result = await scanEbayDeals(sql, source, { defaultDiscount: 20 });
    expect(result).toMatchObject({ cards: 4, searched: 2, failed: 1, stopped: null, skipped: { TOO_CHEAP: 1 } });
    expect(searched).not.toContain(`Chenipan ${cheap.number}`);
    expect(result.newDeals.map((d) => d.watchedId).sort()).toEqual([a.id, c.id].sort());

    // eBay en panne : le passage s'arrête, garde ce qui est relevé, et la carte en cours repasse en tête.
    await sql`update watched_cards set ebay_checked_at = null`;
    behaviour[b.number] = "ok";
    behaviour[c.number] = "down";
    const down = await scanEbayDeals(sql, source, { defaultDiscount: 20 });
    expect(down.stopped).toBe("EBAY_UNAVAILABLE");
    const pending = await sql<{ id: string }[]>`select id from watched_cards where ebay_checked_at is null`;
    expect(pending.map((p) => p.id)).toContain(c.id);
    expect(pending.map((p) => p.id)).not.toContain(b.id);
    // Ses annonces d'avant sont gardées.
    expect((await sql`select 1 from ebay_listings where watched_id = ${c.id}`).length).toBe(1);

    // « Relever maintenant » sur une carte : l'erreur d'eBay remonte.
    await expect(scanEbayDeals(sql, source, { defaultDiscount: 20, watchedId: c.id })).rejects.toMatchObject({ code: "EBAY_UNAVAILABLE" });
  });
});

describe("scan of a site in another currency (#221)", () => {
  const dollars = (listings: (Listing & Detail)[]) => {
    const fake = fakeSource(listings.map((l) => ({ ...l, currency: "USD" })));
    return { ...fake, source: { ...fake.source, currency: "USD" } as DealSource };
  };

  it("compares a listing in dollars with the sale price of a euro account, converted at the last known rate", async () => {
    const card = await watched("Dracaufeu", { week: 10000, month: 10000 });
    const { source, calls } = dollars([
      listing("deal", `Charizard ${card.number}/102 holo`, 8800, "NM"), // 90 $ port compris pour 125 $ : −28 %
      listing("fair", `Charizard ${card.number}/102`, 9900, "NM"), // 101 $ pour 125 $ : −19 %
    ]);
    // Sans taux connu, rien à comparer : la carte attend le prochain relevé des taux.
    expect(await scanEbayDeals(sql, source, { defaultDiscount: 20 })).toMatchObject({ cards: 1, searched: 0, skipped: { NO_RATE: 1 } });
    expect(calls.search).toEqual([]);

    await saveRates(sql, { day: "2026-12-03", rates: { USD: 1.25 } });
    const scan = await scanEbayDeals(sql, source, { defaultDiscount: 20, watchedId: card.id });
    // 100 € se vendent 125 $ : la recherche va jusqu'à 100 $ (−20 %).
    expect(calls.search).toEqual([{ keywords: `Dracaufeu ${card.number}`, maxCents: 10000 }]);
    expect(scan.newDeals).toMatchObject([{ itemId: "deal", totalCents: 9000, currency: "USD", thresholdCents: 12500, discountPercent: 28 }]);
    expect((await listEbayDeals(sql))[0]!.deals).toMatchObject([{ itemId: "deal", currency: "USD", totalCents: 9000, thresholdCents: 12500 }]);
  });

  it("compares directly when the account sells in the currency of the site, from its own price source", async () => {
    await setTestMarket(sql, "US", "USD");
    const card = await watched("Pikachu", {}, "en");
    const [w] = await sql<{ variantId: string }[]>`select variant_id from watched_cards where id = ${card.id}`;
    await sql`
      insert into price_snapshots (variant_id, source, quote_type, currency, amount_cents, observed_at)
      values (${w!.variantId}, 'tcgplayer_via_tcgdex', 'MARKET', 'USD', 6000, now() - interval '1 day')`;
    const { source, calls } = dollars([listing("deal", `Pikachu ${card.number}/102`, 4000, "NM", { language: "en" })]);
    const scan = await scanEbayDeals(sql, source, { defaultDiscount: 20 });
    expect(calls.search).toEqual([{ keywords: `Pikachu ${card.number}`, maxCents: 4800 }]);
    expect(scan.newDeals).toMatchObject([{ itemId: "deal", totalCents: 4200, currency: "USD", thresholdCents: 6000, discountPercent: 30 }]);
  });
});


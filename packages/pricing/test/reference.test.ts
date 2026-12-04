import { describe, expect, it } from "vitest";
import { setTestMarket, useTestDb } from "@dexlane/db/testing";
import { createLocation, receiveCard } from "@dexlane/inventory";
import {
  DEFAULT_SETTINGS, FEE_PRESETS, defaultPriceSource, defaultSettings, estimateVariants, feePresets, getAlertSettings, getPricingSettings, latestQuotes, listOfferPricing,
  listPriceMoves, parseEcbRates, priceHistory, priceReference, quoteVariant, referenceQuotes, refreshOfferPricing, refreshPricing, refreshRates,
  saveRates, setPriceSource,
} from "../src";

const sql = useTestDb("pricing");
const ACTOR = "test";
let seq = 0;

async function variant(name = `Carte ${seq + 1}`) {
  const n = ++seq;
  const [card] = await sql<{ id: string }[]>`
    insert into catalog_cards (set_id, local_number, name, language) values ('sv1', ${String(n)}, ${name}, 'en') returning id`;
  const [v] = await sql<{ id: string }[]>`insert into card_variants (catalog_card_id, finish) values (${card!.id}, 'holo') returning id`;
  return v!.id;
}
const cardmarket = (variantId: string, cents: number, type = "SOLD_AVG_30D", ageDays = 1) => sql`
  insert into price_snapshots (variant_id, source, quote_type, currency, amount_cents, observed_at)
  values (${variantId}, 'cardmarket_via_tcgdex', ${type}, 'EUR', ${cents}, now() - make_interval(secs => ${ageDays * 86400}))`;
const tcgplayer = (variantId: string, cents: number, ageDays = 1) => sql`
  insert into price_snapshots (variant_id, source, quote_type, currency, amount_cents, observed_at)
  values (${variantId}, 'tcgplayer_via_tcgdex', 'MARKET', 'USD', ${cents}, now() - make_interval(secs => ${ageDays * 86400}))`;
/** Taux du 3 décembre : 1 € = 1,25 $ = 0,80 £ = 160 ¥ (chiffres ronds, pour lire les conversions). */
const rates = () => saveRates(sql, { day: "2026-12-03", rates: { USD: 1.25, GBP: 0.8, JPY: 160 } });

async function stock(variantId: string) {
  await createLocation(sql, { code: "BOX-01" });
  const r = await receiveCard(sql, { variantId, condition: "NM", quantity: 1, location: { code: "BOX-01" }, unitCostCents: 0, actor: ACTOR });
  await refreshOfferPricing(sql, r.offer.id);
  return r.offer.id;
}
const offer = async (id: string) => (await listOfferPricing(sql, { offerId: id })).items[0]!;

describe("exchange rates (#220)", () => {
  it("reads the daily file of the European Central Bank", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?><gesmes:Envelope><Cube><Cube time='2026-12-03'>
      <Cube currency='USD' rate='1.0625'/><Cube currency='JPY' rate='162.41'/><Cube currency='GBP' rate='0.83120'/></Cube></Cube></gesmes:Envelope>`;
    expect(parseEcbRates(xml)).toEqual({ day: "2026-12-03", rates: { USD: 1.0625, JPY: 162.41, GBP: 0.8312 } });
    expect(() => parseEcbRates("<html>maintenance</html>")).toThrow();
  });

  it("keeps one rate per day and currency, and the last known one serves until the next reading", async () => {
    await saveRates(sql, { day: "2026-12-02", rates: { USD: 1.2, GBP: 0.9 } });
    expect(await refreshRates(sql, async () => ({ day: "2026-12-03", rates: { USD: 1.25 } }))).toEqual({ day: "2026-12-03", currencies: 1 });
    await saveRates(sql, { day: "2026-12-03", rates: { USD: 1.25 } });
    await setTestMarket(sql, "GB", "GBP");
    // La livre n'a pas de taux du 3 : celui du 2 sert encore.
    expect(await priceReference(sql)).toMatchObject({ source: "cardmarket", sourceCurrency: "EUR", currency: "GBP", rate: 0.9, rateDay: "2026-12-02", byDefault: true, fallback: null });
    // Un relevé qui échoue ne change rien.
    await expect(refreshRates(sql, async () => { throw new Error("offline"); })).rejects.toThrow("offline");
    expect((await priceReference(sql)).rate).toBe(0.9);
  });
});

describe("price source of an account (#220)", () => {
  it("is Cardmarket in euros by default, TCGplayer in the United States, and can be chosen", async () => {
    expect([defaultPriceSource("FR"), defaultPriceSource("GB"), defaultPriceSource("US")]).toEqual(["cardmarket", "cardmarket", "tcgplayer"]);
    expect(await priceReference(sql)).toEqual({ source: "cardmarket", sourceCurrency: "EUR", currency: "EUR", rate: 1, rateDay: null, byDefault: true, fallback: null });

    await rates();
    await setTestMarket(sql, "US", "USD");
    expect(await priceReference(sql)).toEqual({
      source: "tcgplayer", sourceCurrency: "USD", currency: "USD", rate: 1, rateDay: null, byDefault: true,
      fallback: { source: "cardmarket", sourceCurrency: "EUR", rate: 1.25, rateDay: "2026-12-03" },
    });
    await setPriceSource(sql, "cardmarket");
    expect(await priceReference(sql)).toMatchObject({ source: "cardmarket", rate: 1.25, rateDay: "2026-12-03", byDefault: false, fallback: null });
    // TCGplayer pour un compte en livres : du dollar à la livre, en passant par l'euro.
    await setTestMarket(sql, "GB", "GBP");
    await setPriceSource(sql, "tcgplayer");
    expect(await priceReference(sql)).toMatchObject({ source: "tcgplayer", sourceCurrency: "USD", currency: "GBP", rate: 0.64, rateDay: "2026-12-03" });
    await setPriceSource(sql, null);
    expect(await priceReference(sql)).toMatchObject({ source: "cardmarket", byDefault: true });
  });

  it("prices a dollar account from TCGplayer, in dollars, and falls back to Cardmarket for a card TCGplayer does not price", async () => {
    await rates();
    await setTestMarket(sql, "US", "USD");
    const both = await variant("Charizard ex");
    await cardmarket(both, 4000);
    await tcgplayer(both, 5600);
    const europeOnly = await variant("Pikachu promo");
    await cardmarket(europeOnly, 2000, "SOLD_AVG_30D");
    await cardmarket(europeOnly, 1800, "SOLD_AVG_7D");

    const quoted = await quoteVariant(sql, both, "NM");
    expect(quoted).toMatchObject({
      suggestedCents: 5600, reasons: [], sales: { cents: 5600, confidence: "LOW", sales: [{ quoteType: "MARKET", amountCents: 5600 }] },
      reference: { quoteType: "SOLD_ESTIMATE", amountCents: 5600, source: "tcgplayer", rateDay: null },
      quotes: [{ quoteType: "MARKET", amountCents: 5600, source: "tcgplayer" }],
    });
    // 20 € et 18 € au taux de 1,25 : 25 $ et 22,50 $.
    expect(await quoteVariant(sql, europeOnly, "NM")).toMatchObject({
      sales: { cents: 2375, confidence: "HIGH" }, reference: { quoteType: "SOLD_ESTIMATE", amountCents: 2375, source: "cardmarket", rateDay: "2026-12-03" },
    });
    const estimates = await estimateVariants(sql, [both, europeOnly]);
    expect([estimates.get(both), estimates.get(europeOnly)]).toMatchObject([{ cents: 5600, source: "tcgplayer", rateDay: null }, { cents: 2375, source: "cardmarket", rateDay: "2026-12-03" }]);

    // Le prix posé à l'entrée en stock garde sa source et le jour du taux.
    expect(await offer(await stock(both))).toMatchObject({ targetPriceCents: 5600, priceSource: "AUTO", reference: { source: "tcgplayer", rateDay: null } });
    expect(await offer(await stock(europeOnly))).toMatchObject({ targetPriceCents: 2400, reference: { amountCents: 2375, source: "cardmarket", rateDay: "2026-12-03" } });
    // Les Achats comparent toujours les cotes Cardmarket, en euros.
    expect((await latestQuotes(sql, [both])).get(both)).toMatchObject([{ quoteType: "SOLD_AVG_30D", amountCents: 4000 }]);
  });

  it("prices a pound account from Cardmarket converted at the last known rate, and waits when no rate is known", async () => {
    await setTestMarket(sql, "GB", "GBP");
    const v = await variant("Mew ex");
    await cardmarket(v, 2000, "SOLD_AVG_30D");
    await cardmarket(v, 2000, "SOLD_AVG_7D");
    await cardmarket(v, 1500, "LISTED_LOW");
    await tcgplayer(v, 9900);
    // Aucun taux encore relevé : pas de cote, donc pas de prix dans la mauvaise monnaie.
    expect((await referenceQuotes(sql, [v])).size).toBe(0);
    const id = await stock(v);
    expect(await offer(id)).toMatchObject({ category: "REVIEW", targetPriceCents: null, reasons: ["NO_REFERENCE"] });

    await rates();
    expect(await refreshPricing(sql)).toBe(1);
    expect(await offer(id)).toMatchObject({
      targetPriceCents: 1600, priceSource: "AUTO", reasons: [], sales: { cents: 1600, confidence: "HIGH" },
      reference: { quoteType: "SOLD_ESTIMATE", amountCents: 1600, source: "cardmarket", rateDay: "2026-12-03" },
    });
    expect((await quoteVariant(sql, v, "NM")).market).toMatchObject({ marketCents: 1600, lowCents: 1200 });
    // L'historique se lit dans la devise du compte, au dernier taux connu.
    const history = await priceHistory(sql, v, 30);
    expect(history).toMatchObject({ source: "cardmarket", rateDay: "2026-12-03" });
    expect(history.series.map((s) => [s.quoteType, s.points.map((p) => p.cents)])).toEqual([["SOLD_AVG_7D", [1600]], ["SOLD_AVG_30D", [1600]], ["LISTED_LOW", [1200]]]);
  });

  it("converts into a currency without cents", async () => {
    await rates();
    await setTestMarket(sql, "JP", "JPY");
    const v = await variant("Lugia V");
    await cardmarket(v, 1234);
    // 12,34 € à 160 ¥ : 1 974 ¥, sans centimes.
    expect((await referenceQuotes(sql, [v])).get(v)).toMatchObject([{ quoteType: "SOLD_AVG_30D", amountCents: 1974, source: "cardmarket", rateDay: "2026-12-03" }]);
  });

  it("follows the price moves of TCGplayer for a dollar account, and of Cardmarket converted elsewhere", async () => {
    await rates();
    const v = await variant("Umbreon VMAX");
    await cardmarket(v, 10000, "LISTED_TREND", 10);
    await cardmarket(v, 13000, "LISTED_TREND", 1);
    await tcgplayer(v, 20000, 10);
    await tcgplayer(v, 15000, 1);
    await stock(v);

    expect((await listPriceMoves(sql)).moves).toMatchObject([{ latestCents: 13000, previousCents: 10000, deltaCents: 3000, deltaPercent: 30, alert: true }]);
    await setTestMarket(sql, "GB", "GBP");
    const pounds = (await listPriceMoves(sql)).moves[0]!;
    expect(pounds).toMatchObject({ latestCents: 10400, previousCents: 8000, deltaPercent: 30 });
    expect(pounds.series.map((p) => p.cents)).toEqual([8000, 10400]);
    await setTestMarket(sql, "US", "USD");
    expect((await listPriceMoves(sql)).moves).toMatchObject([{ latestCents: 15000, previousCents: 20000, deltaCents: -5000, deltaPercent: -25, alert: true }]);
  });
});

describe("starting rules in the currency of the account (#220)", () => {
  it("keeps the euro rules for a dollar or a pound, and scales them to the size of other currencies", async () => {
    expect(defaultSettings("EUR")).toBe(DEFAULT_SETTINGS);
    expect(defaultSettings("USD")).toEqual(DEFAULT_SETTINGS);
    expect(defaultSettings("JPY")).toMatchObject({ bulkBelowCents: 100, lotBelowCents: 500, singleFromCents: 1500, premiumFromCents: 10000, roundFromCents: 1000, roundStepCents: 100, minMarginCents: 50, floorPercent: 80 });
    expect(defaultSettings("SEK")).toMatchObject({ bulkBelowCents: 1000, premiumFromCents: 100000, roundStepCents: 1000, feeBasisPoints: DEFAULT_SETTINGS.feeBasisPoints });
    expect(defaultSettings("KRW")).toMatchObject({ bulkBelowCents: 1000, roundStepCents: 1000, minMarginCents: 500 });

    await setTestMarket(sql, "SE", "SEK");
    expect(await getPricingSettings(sql)).toMatchObject({ bulkBelowCents: 1000, roundStepCents: 1000 });
    expect((await getAlertSettings(sql)).minChangeCents).toBe(1000);
    await setTestMarket(sql, "FR", "EUR");
    expect(await getPricingSettings(sql)).toEqual(DEFAULT_SETTINGS);
    expect((await getAlertSettings(sql)).minChangeCents).toBe(100);
  });

  it("starts from the fees of the eBay site of the country when the account sells in its currency (#221)", async () => {
    expect(feePresets("FR", "EUR")).toBe(FEE_PRESETS);
    expect(feePresets("US", "USD")).toEqual({
      PROFESSIONAL: { feeBasisPoints: 1325, feePerSaleCents: 40, feePerListingCents: 0 }, PRIVATE: { feeBasisPoints: 1325, feePerSaleCents: 40, feePerListingCents: 0 },
    });
    expect(feePresets("GB", "GBP")).toMatchObject({ PROFESSIONAL: { feeBasisPoints: 1308, feePerSaleCents: 48 }, PRIVATE: { feeBasisPoints: 0, feePerSaleCents: 0 } });
    expect(feePresets("CA", "CAD").PROFESSIONAL).toMatchObject({ feeBasisPoints: 1325, feePerSaleCents: 40 });
    expect(feePresets("AU", "AUD").PROFESSIONAL).toMatchObject({ feeBasisPoints: 1340, feePerSaleCents: 33 });
    // Un site d'une autre devise que celle du compte, ou sans frais connus : ceux d'eBay.fr, à l'échelle de la devise.
    expect(feePresets("US", "EUR")).toBe(FEE_PRESETS);
    expect(feePresets("SE", "SEK").PROFESSIONAL).toEqual({ feeBasisPoints: 1122, feePerSaleCents: 420, feePerListingCents: 0 });

    expect(defaultSettings("USD", "US")).toMatchObject({ sellerStatus: "PROFESSIONAL", feeBasisPoints: 1325, feePerSaleCents: 40, bulkBelowCents: 100 });
    expect(defaultSettings("USD", "CA")).toMatchObject({ feeBasisPoints: 1122, feePerSaleCents: 42 });
    await setTestMarket(sql, "GB", "GBP");
    expect(await getPricingSettings(sql)).toMatchObject({ feeBasisPoints: 1308, feePerSaleCents: 48 });
    await setTestMarket(sql, "US", "USD");
    expect(await getPricingSettings(sql)).toMatchObject({ feeBasisPoints: 1325, feePerSaleCents: 40 });
  });
});

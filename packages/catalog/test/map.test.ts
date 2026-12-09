import { describe, expect, it } from "vitest";
import { mapTcgdexCard } from "../src";
import { card } from "./fixtures";

describe("mapTcgdexCard", () => {
  it("maps a common with normal and reverse variants (swsh3-136 Fouinar)", () => {
    const { card: c, variants } = mapTcgdexCard(card("swsh3-136"), "fr");
    expect(c).toMatchObject({ setId: "swsh3", localNumber: "136", name: "Fouinar", rarity: "Peu Commune", language: "fr" });
    expect(variants.map((v) => v.finish)).toEqual(["normal", "reverse"]);
    expect(variants.every((v) => !v.incomplete && v.tcgdexVariantId)).toBe(true);
  });

  it("reads reverse prices from Cardmarket's -holo fields", () => {
    const { variants } = mapTcgdexCard(card("swsh3-136"), "fr");
    const trend = (finish: string) =>
      variants.find((v) => v.finish === finish)!.prices.find((p) => p.quoteType === "LISTED_TREND")!.amountCents;
    expect(trend("normal")).toBe(9); // trend 0.09
    expect(trend("reverse")).toBe(28); // trend-holo 0.28
    // Normal et reverse partagent un produit Cardmarket mais pas les mêmes champs : pas d'ambiguïté.
    expect(variants.flatMap((v) => v.prices).some((p) => p.variantAmbiguous)).toBe(false);
  });

  it("separates 1st edition and flags prices shared between indistinguishable variants (base1-4, English print)", () => {
    const { variants } = mapTcgdexCard(card("base1-4"), "en");
    expect(variants.map((v) => [v.finish, v.subtype, v.edition])).toEqual([
      ["holo", "illimité", ""],
      ["holo", "sans ombre", "1st"],
      ["holo", "sans ombre", ""],
      ["holo", "Copyright 1999-2000", ""],
    ]);
    const [unlimited, shadowless1st, shadowless, copyright] = variants;
    expect(unlimited!.prices.every((p) => !p.variantAmbiguous)).toBe(true);
    // 1re édition et sans ombre partagent le produit Cardmarket 660224 : prix non attribuables.
    expect(shadowless1st!.prices.length).toBeGreaterThan(0);
    expect([...shadowless1st!.prices, ...shadowless!.prices].every((p) => p.variantAmbiguous)).toBe(true);
    expect(copyright!.prices).toEqual([]);
  });

  it("drops English-only prints from other languages and keeps the 1st edition with a price marked as borrowed (base1-4 Dracaufeu)", () => {
    const { variants } = mapTcgdexCard(card("base1-4"), "fr");
    // « Sans ombre » et « Copyright 1999-2000 » n'existent qu'en anglais ; la 1re édition existe aussi en français.
    expect(variants.map((v) => [v.finish, v.subtype, v.edition])).toEqual([["holo", "illimité", ""], ["holo", "", "1st"]]);
    const first = variants[1]!;
    expect(first.attributes).toMatchObject({ pricedFromEnglishPrint: "sans ombre" });
    expect(first.prices.length).toBeGreaterThan(0);
    expect(first.prices.every((p) => p.variantAmbiguous && p.quoteType !== "MARKET")).toBe(true);
    expect(variants[0]!.prices.every((p) => !p.variantAmbiguous)).toBe(true);
  });

  it("never stores a zero price as a quote", () => {
    const { variants } = mapTcgdexCard(card("base1-4"), "fr");
    expect(variants.flatMap((v) => v.prices).every((p) => p.amountCents > 0)).toBe(true);
  });

  it("treats TCGdex placeholder variants as incomplete (me06-104, set released Nov. 2026)", () => {
    const { variants } = mapTcgdexCard(card("me06-104"), "fr");
    expect(variants).toHaveLength(1);
    expect(variants[0]).toMatchObject({ tcgdexVariantId: null, incomplete: true });
    expect(variants[0]!.prices.every((p) => p.variantAmbiguous)).toBe(true);
  });

  it("marks promo cards (svp-001)", () => {
    const { variants } = mapTcgdexCard(card("svp-001"), "fr");
    expect(variants.every((v) => v.promo)).toBe(true);
  });

  it("falls back to variant flags, marked incomplete, when no detailed variants exist", () => {
    const src = card("swsh3-136");
    delete src.variants_detailed;
    const { variants } = mapTcgdexCard(src, "fr");
    expect(variants.map((v) => v.finish)).toEqual(["normal", "reverse"]);
    expect(variants.every((v) => v.incomplete)).toBe(true);
    // La cote du produit de la carte, rangée par famille, mais marquée ambiguë : les variantes ne sont que déduites (#316).
    const trend = (v: (typeof variants)[number]) => v.prices.find((p) => p.quoteType === "LISTED_TREND");
    expect(trend(variants[0]!)).toMatchObject({ amountCents: 9, variantAmbiguous: true });
    expect(trend(variants[1]!)).toMatchObject({ amountCents: 28, variantAmbiguous: true });
  });

  it("gives variants without their own quotes the card's Cardmarket product, by family, never to two of a kind (#316)", () => {
    const updated = new Date().toISOString();
    const guide = { updated, unit: "EUR", idProduct: 702298, trend: 0.05, "trend-holo": 0.13 };
    const src = {
      ...card("swsh3-136"),
      // Comme Pomdepik sv01-001 : des variantes documentées, sans cote propre ; la cote est celle de la carte.
      variants_detailed: [{ type: "Normal", variantId: "endfynwn4n10gzq" }, { type: "Reverse", variantId: "cm4kqul3x1bwlz1f" }],
      pricing: { cardmarket: guide },
    };
    const trend = (variants: ReturnType<typeof mapTcgdexCard>["variants"]) =>
      variants.map((v) => [v.finish, v.prices.find((p) => p.quoteType === "LISTED_TREND")?.amountCents, v.prices[0]?.variantAmbiguous]);
    expect(trend(mapTcgdexCard(src, "fr").variants)).toEqual([["normal", 5, false], ["reverse", 13, false]]);

    // Holo, normale et reverse (Pharamp dp3-1) : la reverse est seule de sa famille ; la holo et la normale ne se
    // distinguent pas dans le produit, elles restent sans cote.
    const three = { ...src, variants_detailed: [{ type: "Holo", variantId: "a" }, { type: "Reverse", variantId: "b" }, { type: "Normal", variantId: "c" }] };
    expect(trend(mapTcgdexCard(three, "fr").variants)).toEqual([["holo", undefined, undefined], ["reverse", 13, false], ["normal", undefined, undefined]]);

    // Une variante qui a son propre produit Cardmarket ne prend pas celui de la carte.
    const own = { ...src, variants_detailed: [{ type: "Normal", variantId: "a", thirdParty: { cardmarket: 1 } }, { type: "Reverse", variantId: "b" }] };
    expect(trend(mapTcgdexCard(own, "fr").variants)).toEqual([["normal", undefined, undefined], ["reverse", 13, false]]);
  });

  it("creates a single 'unknown' variant when the source says nothing", () => {
    const src = card("swsh3-136");
    delete src.variants_detailed;
    delete src.variants;
    const { variants } = mapTcgdexCard(src, "fr");
    expect(variants).toMatchObject([{ finish: "unknown", incomplete: true }]);
  });

  it("keeps duplicate natural keys distinct and flags them", () => {
    const src = card("swsh3-136");
    src.variants_detailed = [src.variants_detailed![0]!, { ...src.variants_detailed![0]!, variantId: "other" }];
    const { variants } = mapTcgdexCard(src, "fr");
    expect(variants.map((v) => v.subtype)).toEqual(["", "#2"]);
    expect(variants[1]!.incomplete).toBe(true);
  });

  it("adds the TCGplayer market price, in dollars, as a separate quote matched to the printing", () => {
    const market = (id: string, finish: string) =>
      mapTcgdexCard(card(id), "fr").variants.find((v) => v.finish === finish)!.prices.find((p) => p.quoteType === "MARKET");
    expect(market("swsh3-136", "normal")).toMatchObject({ source: "tcgplayer_via_tcgdex", currency: "USD", amountCents: 26 });
    expect(market("swsh3-136", "reverse")).toMatchObject({ amountCents: 40 });
    expect(market("sv03.5-151", "holo")).toMatchObject({ amountCents: 679 });
    // Les cotes Cardmarket restent en euros, à part.
    const cardmarket = mapTcgdexCard(card("swsh3-136"), "fr").variants[0]!.prices.filter((p) => p.quoteType !== "MARKET");
    expect(cardmarket.every((p) => p.currency === "EUR" && p.source === "cardmarket_price_guide_via_tcgdex")).toBe(true);
  });

  it("keeps a single 1st edition per finish when several English-only 1st edition prints exist", () => {
    const base = card("base1-4");
    const detailed = base.variants_detailed!;
    const twin = { ...detailed[1]!, subtype: "Copyright 1999-2000", variantId: "twin" };
    const { variants } = mapTcgdexCard({ ...base, variants_detailed: [...detailed, twin] }, "fr");
    expect(variants.map((v) => [v.finish, v.subtype, v.edition])).toEqual([["holo", "illimité", ""], ["holo", "", "1st"]]);
  });
});

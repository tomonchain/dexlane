import { beforeEach, describe, expect, it } from "vitest";
import { useTestDb } from "@dexlane/db/testing";
import { cardSlug, getPublicCard, getPublicPokemon, getPublicRankings, getPublicSet, listPublicCardsForSitemap, listPublicPokedex, listPublicSets, setSlug, slugPrefixes, slugify, syncSet, type PublicMarket, type TcgdexCard } from "../src";
import { card, fakeClient } from "./fixtures";

const sql = useTestDb("catalog");

describe("public addresses", () => {
  it("builds readable segments and finds the identifier at their start", () => {
    expect(slugify("Ténèbres Embrasées")).toBe("tenebres-embrasees");
    expect(slugify("M Dracaufeu-EX !")).toBe("m-dracaufeu-ex");
    expect(setSlug({ id: "sv03.5", name: "151" })).toBe("sv03.5-151");
    expect(setSlug({ id: "P-A", name: "Promo-A" })).toBe("p-a-promo-a");
    expect(cardSlug({ localNumber: "TG01", name: "Pikachu" })).toBe("tg01-pikachu");
    expect(cardSlug({ localNumber: "?", name: "Zarbi" })).toBe("%3F-zarbi");
    expect(slugPrefixes("p-a-promo-a")).toEqual(["p-a-promo-a", "p-a-promo", "p-a", "p"]);
    expect(slugPrefixes("%3F-zarbi")).toEqual(["?-zarbi", "?"]);
  });
});

describe("public catalog", () => {
  beforeEach(async () => {
    const client = fakeClient([card("base1-4"), card("swsh3-136")]);
    await syncSet(sql, client, "fr", "base1");
    await syncSet(sql, client, "fr", "swsh3");
  });

  it("lists the sets that have cards, with their priced cards", async () => {
    const sets = await listPublicSets(sql, "fr");
    expect(sets.map((s) => s.id).sort()).toEqual(["base1", "swsh3"]);
    const swsh3 = sets.find((s) => s.id === "swsh3")!;
    expect(swsh3).toMatchObject({ name: "Ténèbres Embrasées", cards: 1, pricedCards: 1, cardCountOfficial: 189 });
    expect(await listPublicSets(sql, "en")).toEqual([]);
  });

  it("finds a set and a card from their address, whatever the name part says", async () => {
    const found = await getPublicSet(sql, "fr", "swsh3-tenebres-embrasees");
    expect(found?.set.id).toBe("swsh3");
    expect(found?.cards).toEqual([expect.objectContaining({ localNumber: "136", name: "Fouinar", fromCents: 9 })]);
    expect((await getPublicSet(sql, "fr", "base1"))?.cards).toEqual([expect.objectContaining({ category: "Pokémon", types: ["Feu"], dexIds: [6] })]);
    expect((await getPublicSet(sql, "fr", "swsh3-ancien-nom"))?.set.id).toBe("swsh3");
    expect(await getPublicSet(sql, "fr", "xy1-inconnue")).toBeNull();

    const charizard = await getPublicCard(sql, "fr", "base1-set-de-base", "4-dracaufeu");
    expect(charizard).toMatchObject({ localNumber: "4", name: "Dracaufeu", set: { id: "base1" }, previous: null, next: null });
    expect(charizard!.variants.length).toBeGreaterThan(0);
    const fouinar = await getPublicCard(sql, "fr", "swsh3", "136");
    const prices = fouinar!.variants.map((v) => [v.finish, v.price?.trendCents]);
    expect(prices).toEqual([["normal", 9], ["reverse", 28]]);
    expect(fouinar!.variants[0]!.history).toEqual([{ day: expect.any(String), cents: 9 }]);
    expect(await getPublicCard(sql, "fr", "swsh3", "999-absente")).toBeNull();
  });

  it("finds the same Pokémon in other sets by its Pokédex number, whatever its printed name", async () => {
    // Un autre Dracaufeu (numéro de Pokédex 6), sous un autre nom, dans une autre série.
    const charizardEx = { ...card("base1-4"), id: "sv03.5-6", localId: "6", name: "Dracaufeu ex", set: { id: "sv03.5", name: "151" } };
    await syncSet(sql, fakeClient([charizardEx as never]), "fr", "sv03.5");

    const charizard = await getPublicCard(sql, "fr", "base1", "4");
    expect(charizard).toMatchObject({ dexIds: [6], relatedBy: "pokedex" });
    expect(charizard!.related.map((c) => [c.setId, c.name])).toEqual([["sv03.5", "Dracaufeu ex"]]);
    expect(charizard!.related[0]).toMatchObject({ setName: "151", localNumber: "6" });

    const fouinar = await getPublicCard(sql, "fr", "swsh3", "136");
    expect(fouinar).toMatchObject({ illustrator: "tetsuya koizumi", hp: 110, types: ["Incolore"], stage: "Niveau 1" });
    expect(fouinar!.related).toEqual([]);
    // Même illustrateur que le Dracaufeu du Set de Base ? Seulement si c'est le cas dans les données.
    expect(Array.isArray(fouinar!.sameIllustrator)).toBe(true);
  });

  it("serves the quotes of the visitor's market: TCGplayer in dollars in the United States, Cardmarket converted elsewhere (#247)", async () => {
    // États-Unis : le prix du marché de TCGplayer, en dollars, sans conversion ; Cardmarket en relais, au taux du jour.
    const us: PublicMarket = {
      country: "US", currency: "USD", source: { source: "tcgplayer", sourceCurrency: "USD", rate: 1, rateDay: null },
      fallback: { source: "cardmarket", sourceCurrency: "EUR", rate: 1.25, rateDay: "2026-12-04" },
    };
    const priced = (c: Awaited<ReturnType<typeof getPublicCard>>) => c!.variants.map((v) => [v.finish, v.price?.trendCents, v.price?.source]);
    expect(priced(await getPublicCard(sql, "fr", "swsh3", "136", us))).toEqual([["normal", 26, "tcgplayer"], ["reverse", 40, "tcgplayer"]]);
    expect((await getPublicCard(sql, "fr", "swsh3", "136", us))!.variants[0]!.history).toEqual([{ day: expect.any(String), cents: 26 }]);
    expect((await getPublicSet(sql, "fr", "swsh3", us))!.cards[0]).toMatchObject({ fromCents: 26 });
    expect((await listPublicSets(sql, "fr", us)).find((s) => s.id === "swsh3")).toMatchObject({ pricedCards: 1 });

    // Une variante que TCGplayer ne cote pas : la tendance Cardmarket, convertie en dollars (0,28 € × 1,25).
    await sql`delete from price_snapshots where quote_type = 'MARKET' and variant_id in (
      select v.id from card_variants v join catalog_cards c on c.id = v.catalog_card_id where c.set_id = 'swsh3' and v.finish = 'reverse')`;
    const mixed = await getPublicCard(sql, "fr", "swsh3", "136", us);
    expect(priced(mixed)).toEqual([["normal", 26, "tcgplayer"], ["reverse", 35, "cardmarket"]]);
    expect(mixed!.variants[1]!.history).toEqual([{ day: expect.any(String), cents: 35 }]);
    // Sans relais, elle n'a pas de cote.
    expect(priced(await getPublicCard(sql, "fr", "swsh3", "136", { ...us, fallback: null }))).toEqual([["normal", 26, "tcgplayer"], ["reverse", undefined, undefined]]);

    // Royaume-Uni : Cardmarket en livres ; Japon : en yens, une devise sans centimes (0,09 € × 160 = 14 ¥).
    const gb: PublicMarket = { country: "GB", currency: "GBP", source: { source: "cardmarket", sourceCurrency: "EUR", rate: 0.8, rateDay: "2026-12-04" }, fallback: null };
    expect(priced(await getPublicCard(sql, "fr", "swsh3", "136", gb))).toEqual([["normal", 7, "cardmarket"], ["reverse", 22, "cardmarket"]]);
    const jp: PublicMarket = { country: "JP", currency: "JPY", source: { source: "cardmarket", sourceCurrency: "EUR", rate: 160, rateDay: "2026-12-04" }, fallback: null };
    expect(priced(await getPublicCard(sql, "fr", "swsh3", "136", jp))).toEqual([["normal", 14, "cardmarket"], ["reverse", 45, "cardmarket"]]);
    expect((await getPublicSet(sql, "fr", "swsh3", jp))!.cards[0]).toMatchObject({ fromCents: 14 });

    // Sans marché demandé : comme avant, la tendance Cardmarket en euros.
    expect(priced(await getPublicCard(sql, "fr", "swsh3", "136"))).toEqual([["normal", 9, "cardmarket"], ["reverse", 28, "cardmarket"]]);
    expect((await listPublicCardsForSitemap(sql, "fr", us)).map((e) => `${e.setId}/${e.localNumber}`)).toContain("swsh3/136");
  });

  it("offers to search engines only the cards that have a price", async () => {
    await sql`delete from price_snapshots where variant_id in (
      select v.id from card_variants v join catalog_cards c on c.id = v.catalog_card_id where c.set_id = 'base1')`;
    const entries = await listPublicCardsForSitemap(sql, "fr");
    expect(entries.map((e) => `${e.setId}/${e.localNumber}`)).toEqual(["swsh3/136"]);
    expect(entries[0]!.setName).toBe("Ténèbres Embrasées");
    expect(entries[0]!.imageUrl).toBe("https://assets.tcgdex.net/fr/swsh/swsh3/136");
  });

  it("stops showing a card's provisional variant, and its price, once TCGdex documents the card (#304)", async () => {
    // À la sortie de la série : une variante provisoire (« generated »), cotée comme la carte en général, à tort.
    const updated = new Date().toISOString();
    const early: TcgdexCard = {
      id: "me06-141", localId: "141", name: "Méga-Rayquaza-ex", rarity: "Méga Hyper Rare",
      set: { id: "me06", name: "Règne Delta", cardCount: { official: 103, total: 141 } },
      variants: { normal: true },
      variants_detailed: [{ type: "normal", size: "Standard", variantId: "generated" }],
      pricing: { cardmarket: { updated, unit: "EUR", idProduct: 900001, trend: 2.13 } },
    };
    await syncSet(sql, fakeClient([early]), "fr", "me06");
    expect((await getPublicSet(sql, "fr", "me06"))!.cards[0]).toMatchObject({ fromCents: 213 });

    // Quelques jours plus tard : la vraie variante, holo, et le bon produit Cardmarket.
    const documented: TcgdexCard = {
      ...early,
      variants: { holo: true },
      variants_detailed: [{
        type: "Holo", size: "Standard", variantId: "8ebbnojbbdlcw08zyl", thirdParty: { cardmarket: 918985 },
        pricing: { cardmarket: { updated, unit: "EUR", idProduct: 918985, trend: 173.09 } },
      }],
      pricing: { cardmarket: { updated, unit: "EUR", idProduct: 918985, trend: 173.09 } },
    };
    await syncSet(sql, fakeClient([documented]), "fr", "me06");
    // L'ancienne variante reste en base (du stock peut la référencer), mais n'est plus montrée ni comptée.
    expect(await sql`select v.finish from card_variants v join catalog_cards c on c.id = v.catalog_card_id where c.set_id = 'me06' order by 1`)
      .toEqual([{ finish: "holo" }, { finish: "normal" }]);
    const shown = await getPublicCard(sql, "fr", "me06", "141");
    expect(shown!.variants.map((v) => [v.finish, v.price?.trendCents])).toEqual([["holo", 17309]]);
    expect((await getPublicSet(sql, "fr", "me06"))!.cards[0]).toMatchObject({ fromCents: 17309 });
    // Une carte qui n'a que des variantes provisoires garde la sienne : c'est sa seule cote.
    expect((await getPublicSet(sql, "fr", "swsh3"))!.cards[0]).toMatchObject({ fromCents: 9 });
  });

  it("lists every card of a Pokémon by its Pokédex number, a card with two Pokémon under both (#328)", async () => {
    // Un Dracaufeu plus récent, sous un autre nom, et une carte à deux Pokémon (Dracaufeu et Reshiram), sans image.
    const charizardEx = { ...card("base1-4"), id: "sv03.5-6", localId: "6", name: "Dracaufeu ex", image: "https://assets.tcgdex.net/fr/sv/sv03.5/6", set: { id: "sv03.5", name: "151" } };
    const tagTeam = { ...card("base1-4"), id: "sm10-20", localId: "20", name: "Reshiram et Dracaufeu GX", dexId: [643, 6], image: undefined, set: { id: "sm10", name: "Duo de Choc" } };
    await syncSet(sql, fakeClient([charizardEx as never]), "fr", "sv03.5");
    await syncSet(sql, fakeClient([tagTeam as never]), "fr", "sm10");
    await sql`update catalog_sets set release_date = case id when 'sv03.5' then '2023-06-30'::date when 'sm10' then '2019-05-03'::date else '1999-01-09'::date end`;

    const charizard = await getPublicPokemon(sql, "fr", 6);
    expect(charizard!.cards.map((c) => [c.setId, c.name])).toEqual([["sv03.5", "Dracaufeu ex"], ["sm10", "Reshiram et Dracaufeu GX"], ["base1", "Dracaufeu"]]);
    expect(charizard!.cards[2]).toMatchObject({ localNumber: "4", setName: "Set de Base", rarity: expect.any(String) });
    expect((await getPublicPokemon(sql, "fr", 643))!.cards.map((c) => c.setId)).toEqual(["sm10"]);
    expect(await getPublicPokemon(sql, "fr", 151)).toBeNull();
    expect(await getPublicPokemon(sql, "en", 6)).toBeNull();

    const pokedex = await listPublicPokedex(sql, "fr");
    expect(pokedex.map((p) => [p.dexId, p.cards])).toEqual([[6, 3], [162, 1], [643, 1]]);
    // L'image de la carte la plus récente qui en a une.
    expect(pokedex[0]!.imageUrl).toBe("https://assets.tcgdex.net/fr/sv/sv03.5/6");
    expect(pokedex.find((p) => p.dexId === 162)).toMatchObject({ pricedCards: 1 });
  });

  it("leaves out the digital cards of Pokémon TCG Pocket (#304)", async () => {
    const pocket = { ...card("swsh3-136"), id: "a1-1", localId: "1", name: "Bulbizarre", set: { id: "A1", name: "Puissance Génétique" } };
    await syncSet(sql, fakeClient([pocket as never]), "fr", "A1");
    await sql`update catalog_sets set serie_id = 'tcgp' where id = 'A1'`;
    expect((await listPublicSets(sql, "fr")).map((s) => s.id)).not.toContain("A1");
    expect(await getPublicSet(sql, "fr", "a1-puissance-genetique")).toBeNull();
    expect((await listPublicCardsForSitemap(sql, "fr")).map((e) => e.setId)).not.toContain("A1");
    expect((await getPublicPokemon(sql, "fr", 1))).toBeNull();
    expect((await listPublicPokedex(sql, "fr")).map((p) => p.dexId)).not.toContain(1);
  });
});

describe("public rankings (#336)", () => {
  beforeEach(async () => {
    const client = fakeClient([card("base1-4"), card("swsh3-136")]);
    await syncSet(sql, client, "fr", "base1");
    await syncSet(sql, client, "fr", "swsh3");
  });

  /** Ajoute une cote tendance Cardmarket à la variante `finish` de Fouinar, `days` jours avant maintenant. */
  async function quote(finish: string, cents: number, days: number) {
    await sql`
      insert into price_snapshots (variant_id, condition, source, quote_type, currency, amount_cents, source_scope, observed_at)
      select v.id, null, 'cardmarket', 'LISTED_TREND', 'EUR', ${cents}, 'GLOBAL', now() - make_interval(days => ${days})
        from card_variants v join catalog_cards c on c.id = v.catalog_card_id
       where c.set_id = 'swsh3' and c.local_number = '136' and v.finish = ${finish}`;
  }

  it("ranks the most valuable variants, once per card and price", async () => {
    const { mostValuable } = await getPublicRankings(sql, "fr");
    expect(mostValuable.length).toBeGreaterThan(0);
    const cents = mostValuable.map((c) => c.cents);
    expect(cents).toEqual([...cents].sort((a, b) => b - a));
    expect(mostValuable[0]).toMatchObject({ setId: "base1", name: "Dracaufeu", source: "cardmarket" });
    const keys = mostValuable.map((c) => `${c.setId}/${c.localNumber}/${c.cents}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(mostValuable.find((c) => c.name === "Fouinar" && c.finish === "reverse")).toMatchObject({ cents: 28, setName: "Ténèbres Embrasées", dexIds: [162] });
  });

  it("ranks the rises and falls of the window, above a quote and for old enough sets only", async () => {
    await quote("normal", 6, 31);
    await quote("reverse", 56, 31);
    const rankings = await getPublicRankings(sql, "fr", undefined, { minCents: 5 });
    expect(rankings.risers.map((c) => [c.name, c.finish, c.previousCents, c.cents])).toEqual([["Fouinar", "normal", 6, 9]]);
    expect(rankings.fallers.map((c) => [c.name, c.finish, c.previousCents, c.cents])).toEqual([["Fouinar", "reverse", 56, 28]]);
    // Sous le seuil de cote, ou pour une série trop récente : ni hausse ni baisse.
    expect((await getPublicRankings(sql, "fr", undefined, { minCents: 10 })).risers).toEqual([]);
    const young = await getPublicRankings(sql, "fr", undefined, { minCents: 5, minSetAgeDays: 100_000 });
    expect([young.risers, young.fallers]).toEqual([[], []]);
    expect(young.mostValuable.length).toBeGreaterThan(0);
  });

  it("leaves out a quote the source gives to several cards of a set, and stamped variants (#338)", async () => {
    // Une autre carte du Set de Base, reliée par la source au même produit que le Dracaufeu : même cote au centime près.
    const blastoise = { ...card("base1-4"), id: "base1-2", localId: "2", name: "Tortank" };
    await syncSet(sql, fakeClient([card("base1-4"), blastoise as never]), "fr", "base1");
    const names = async () => (await getPublicRankings(sql, "fr", undefined, { valuable: 50 })).mostValuable.map((c) => `${c.setId}/${c.name}`);
    expect(await names()).not.toContain("base1/Dracaufeu");
    expect(await names()).not.toContain("base1/Tortank");
    expect(await names()).toContain("swsh3/Fouinar");
    // Une variante à tampon n'est pas classée.
    await sql`update card_variants v set stamp = 'staff' from catalog_cards c where c.id = v.catalog_card_id and c.set_id = 'swsh3'`;
    expect(await names()).not.toContain("swsh3/Fouinar");
  });

  it("does not read a quote too old for the date of the ranking", async () => {
    await quote("normal", 6, 80);
    expect((await getPublicRankings(sql, "fr", undefined, { minCents: 5 })).risers).toEqual([]);
    const past = await getPublicRankings(sql, "fr", undefined, { asOf: new Date(Date.now() - 400 * 86_400_000) });
    expect([past.mostValuable, past.risers, past.fallers]).toEqual([[], [], []]);
  });
});

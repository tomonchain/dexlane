import { describe, expect, it } from "vitest";
import { useTestDb } from "@dexlane/db/testing";
import { createLocation, receiveCard } from "@dexlane/inventory";
import {
  CardTraderClient, blueprintRow, cardTraderAccount, cardTraderCoverage, cardTraderEncryptedToken, cardTraderLanguage, removeCardTraderAccount,
  saveCardTraderAccount, syncCardTraderBlueprints, syncCardTraderExpansions, type CardTraderBlueprint,
} from "../src";

const sql = useTestDb("listings");
const ACTOR = "test";

const WESTERN = ["en", "fr", "it", "de", "es", "pt"];
/** Une fiche comme CardTrader la renvoie (forme relevée sur l'API réelle), réduite à ce qu'on en lit. */
const blueprint = (id: number, expansionId: number, number: string, ids: { cardmarket?: number; tcgplayer?: number }, languages = WESTERN, categoryId = 73): CardTraderBlueprint => ({
  id, name: `Card ${id}`, category_id: categoryId, expansion_id: expansionId,
  fixed_properties: { collector_number: number },
  editable_properties: [
    { name: "condition", possible_values: ["Mint", "Near Mint", "Slightly Played", "Moderately Played", "Played", "Poor"] },
    { name: "signed", possible_values: [true, false] },
    { name: "pokemon_language", possible_values: languages },
    { name: "pokemon_reverse", possible_values: [true, false] },
  ],
  card_market_ids: ids.cardmarket ? [ids.cardmarket] : [],
  tcg_player_id: ids.tcgplayer ?? null,
});

const EXPANSIONS = [
  { id: 1, game_id: 1, code: "daa", name: "Some other game" },
  { id: 2082, game_id: 5, code: "daa", name: "Darkness Ablaze" },
  { id: 3403, game_id: 5, code: "mew", name: "151" },
  { id: 3387, game_id: 5, code: "sv2a", name: "Pokémon Card 151" },
  { id: 9001, game_id: 5, code: "sm1", name: "Collection Sun" },
];
const BLUEPRINTS: Record<number, CardTraderBlueprint[]> = {
  2082: [
    blueprint(145397, 2082, "136/189", { cardmarket: 483559, tcgplayer: 219333 }),
    blueprint(145398, 2082, "137/189", { tcgplayer: 219334 }),
    blueprint(145399, 2082, "138/189", {}),
    blueprint(145400, 2082, "139/189", {}),
    blueprint(145401, 2082, "139/189", {}),
    blueprint(145402, 2082, "140/189", { cardmarket: 483570 }, ["en"]),
    blueprint(150000, 2082, "", {}, WESTERN, 74),
  ],
  3403: [blueprint(200001, 3403, "001/165", { cardmarket: 700001 })],
  3387: [blueprint(300001, 3387, "001", { cardmarket: 800001 }, ["jp", "zh-TW", "kr"])],
  9001: [blueprint(400001, 9001, "001", {})],
};

/** Faux CardTrader : note les appels, refuse un jeton inconnu. */
function fakeCardTrader(token = "jeton-valide") {
  const calls: string[] = [];
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push(`${url.pathname.replace("/api/v2", "")}${url.search}`);
    if (new Headers(init?.headers).get("Authorization") !== "Bearer jeton-valide") return new Response(JSON.stringify({ error_code: "unauthorized" }), { status: 401 });
    if (url.pathname.endsWith("/info")) return Response.json({ id: 1, name: "Boutique Test", shared_secret: "ne-pas-garder", user_id: 2 });
    if (url.pathname.endsWith("/expansions")) return Response.json(EXPANSIONS);
    if (url.pathname.endsWith("/blueprints/export")) return Response.json(BLUEPRINTS[Number(url.searchParams.get("expansion_id"))] ?? []);
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  return { client: new CardTraderClient(async () => token, fetcher), calls };
}

/** Une carte du catalogue, en stock. */
async function stocked(card: { setId: string; number: string; language?: string; cardmarketId?: number; tcgplayerId?: number; name?: string }) {
  const [c] = await sql<{ id: string }[]>`
    insert into catalog_cards (set_id, local_number, name, language)
    values (${card.setId}, ${card.number}, ${card.name ?? `Carte ${card.setId} ${card.number}`}, ${card.language ?? "fr"}) returning id`;
  const [v] = await sql<{ id: string }[]>`
    insert into card_variants (catalog_card_id, finish, cardmarket_product_id, tcgplayer_product_id)
    values (${c!.id}, 'normal', ${card.cardmarketId ?? null}, ${card.tcgplayerId ?? null}) returning id`;
  await createLocation(sql, { code: "CT-01" });
  await receiveCard(sql, { variantId: v!.id, condition: "NM", quantity: 1, location: { code: "CT-01" }, unitCostCents: 100, actor: ACTOR });
  return v!.id;
}

const set = (id: string, language: string, name: string, abbreviation: string | null) =>
  sql`insert into catalog_sets (id, language, name, abbreviation) values (${id}, ${language}, ${name}, ${abbreviation}) on conflict do nothing`;

describe("CardTrader client", () => {
  it("names the account of a token and keeps nothing else", async () => {
    expect(await fakeCardTrader().client.account()).toEqual({ name: "Boutique Test" });
  });

  it("reports a refused token and an outage with their own codes", async () => {
    await expect(fakeCardTrader("autre-jeton").client.account()).rejects.toMatchObject({ code: "CARDTRADER_TOKEN_REFUSED" });
    const down = new CardTraderClient(async () => "jeton-valide", (async () => new Response("<html>", { status: 503 })) as typeof fetch);
    await expect(down.expansions()).rejects.toMatchObject({ code: "CARDTRADER_UNAVAILABLE" });
    const offline = new CardTraderClient(async () => "jeton-valide", (async () => { throw new TypeError("fetch failed"); }) as typeof fetch);
    await expect(offline.account()).rejects.toMatchObject({ code: "CARDTRADER_UNAVAILABLE" });
  });

  it("keeps the Pokémon expansions and the single cards only", async () => {
    const { client } = fakeCardTrader();
    expect((await client.expansions()).map((e) => e.id)).toEqual([2082, 3403, 3387, 9001]);
    expect((await client.blueprints(2082)).map((b) => b.id)).not.toContain(150000);
  });
});

describe("CardTrader blueprints", () => {
  it("reads what a blueprint accepts", () => {
    expect(blueprintRow(BLUEPRINTS[2082]![0]!)).toEqual({
      id: 145397, name: "Card 145397", collector_number: "136", cardmarket_ids: [483559], tcgplayer_id: 219333,
      languages: WESTERN, conditions: ["Mint", "Near Mint", "Slightly Played", "Moderately Played", "Played", "Poor"], reverse: true, first_edition: false,
    });
    expect(blueprintRow({ id: 1, name: "x", category_id: 73, expansion_id: 1 })).toMatchObject({ collector_number: null, cardmarket_ids: [], tcgplayer_id: null, languages: [] });
  });

  it("maps the card languages to CardTrader's codes", () => {
    expect(["fr", "en", "ja", "ko", "pt-br", "zh-tw"].map(cardTraderLanguage)).toEqual(["fr", "en", "jp", "kr", "pt", "zh-tw"]);
  });

  it("caches the expansions for a day and replaces an expansion's blueprints", async () => {
    const { client, calls } = fakeCardTrader();
    expect(await syncCardTraderExpansions(sql, client)).toBe(4);
    expect(await syncCardTraderExpansions(sql, client)).toBe(4);
    expect(calls.filter((c) => c === "/expansions")).toHaveLength(1);

    await sql`insert into cardtrader_blueprints (id, expansion_id, name) values (999, 2082, 'Retirée depuis')`;
    expect(await syncCardTraderBlueprints(sql, client, 2082)).toBe(6);
    const rows = await sql<{ id: number; numberNormalized: string | null }[]>`select id, number_normalized from cardtrader_blueprints where expansion_id = 2082 order by id`;
    expect(rows.map((r) => r.id)).toEqual([145397, 145398, 145399, 145400, 145401, 145402]);
    expect(rows[0]!.numberNormalized).toBe("136");
  });
});

describe("CardTrader coverage of the stock", () => {
  it("finds each card's blueprint by its Cardmarket id, its TCGplayer id, then its number, and says why one is missing", async () => {
    await set("swsh3", "fr", "Ténèbres Embrasées", "DAA");
    await set("sv03.5", "fr", "151", "MEW");
    await set("SV2a", "ja", "ポケモンカード151", null);
    await set("sm1", "fr", "Soleil et Lune", "SUM");
    await set("xy0", "fr", "Bienvenue à Kalos", "KSS");
    const byCardmarket = await stocked({ setId: "swsh3", number: "136", cardmarketId: 483559 });
    const byTcgplayer = await stocked({ setId: "swsh3", number: "137", cardmarketId: 111, tcgplayerId: 219334 });
    const byNumber = await stocked({ setId: "swsh3", number: "138" });
    const ambiguousNumber = await stocked({ setId: "swsh3", number: "139", name: "Deux fiches" });
    const wrongLanguage = await stocked({ setId: "swsh3", number: "140", cardmarketId: 483570, name: "Anglais seulement" });
    const japanese = await stocked({ setId: "SV2a", number: "001", language: "ja", cardmarketId: 800001 });
    // Série reconnue par son seul identifiant (« sm1 » est une autre extension chez CardTrader) : le numéro ne suffit pas.
    const untrusted = await stocked({ setId: "sm1", number: "1", name: "Mauvaise extension" });
    const unknownSet = await stocked({ setId: "xy0", number: "1", name: "Série inconnue" });
    void [byCardmarket, byTcgplayer, byNumber, japanese];

    const { client, calls } = fakeCardTrader();
    // Deux extensions par passage : il en reste une à lire, et ses cartes attendent.
    const first = await cardTraderCoverage(sql, client, { maxExpansions: 2 });
    expect(first).toMatchObject({ cards: 8, pending: 1 });
    const done = await cardTraderCoverage(sql, client, { maxExpansions: 2 });
    expect(done).toMatchObject({ cards: 8, matched: 4, pending: 0, unmatchedCount: 4 });
    expect(Object.fromEntries(done.unmatched.map((u) => [u.variantId, u.reason]))).toEqual({
      [ambiguousNumber]: "NO_BLUEPRINT", [wrongLanguage]: "LANGUAGE", [untrusted]: "NO_BLUEPRINT", [unknownSet]: "NO_EXPANSION",
    });
    expect(done.unmatched.find((u) => u.variantId === wrongLanguage)).toMatchObject({ name: "Anglais seulement", setName: "Ténèbres Embrasées", number: "140", language: "fr" });

    // Tout est en cache : un nouveau passage ne redemande rien à CardTrader.
    const before = calls.length;
    expect(await cardTraderCoverage(sql, client)).toMatchObject({ matched: 4, pending: 0 });
    expect(calls).toHaveLength(before);
    // Seules les extensions des séries du stock ont été lues.
    expect(calls.filter((c) => c.startsWith("/blueprints")).sort()).toEqual(["/blueprints/export?expansion_id=2082", "/blueprints/export?expansion_id=3387", "/blueprints/export?expansion_id=9001"]);
  });

  it("answers an empty stock without reading any blueprint", async () => {
    const { client, calls } = fakeCardTrader();
    expect(await cardTraderCoverage(sql, client)).toEqual({ cards: 0, matched: 0, pending: 0, unmatchedCount: 0, unmatched: [] });
    expect(calls.filter((c) => c.startsWith("/blueprints"))).toEqual([]);
  });
});

describe("CardTrader account", () => {
  it("keeps the encrypted token and the account name, and forgets them", async () => {
    expect(await cardTraderAccount(sql)).toBeNull();
    await saveCardTraderAccount(sql, { encryptedToken: "chiffré-1", username: "Boutique Test" });
    await saveCardTraderAccount(sql, { encryptedToken: "chiffré-2", username: "Boutique Test" });
    expect(await cardTraderAccount(sql)).toMatchObject({ username: "Boutique Test" });
    expect(await cardTraderEncryptedToken(sql)).toBe("chiffré-2");
    expect(await removeCardTraderAccount(sql)).toBe(true);
    expect(await removeCardTraderAccount(sql)).toBe(false);
    expect(await cardTraderEncryptedToken(sql)).toBeNull();
  });
});

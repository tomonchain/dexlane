import { describe, expect, it } from "vitest";
import { setTestMarket, useTestDb } from "@dexlane/db/testing";
import { attachPhotos, createLocation, receiveCard, recordPhoto, saveListingPhoto } from "@dexlane/inventory";
import { DEFAULT_LISTING_SETTINGS, defaultTemplates, getListingSettings, listListingOffers, listingLanguage, saveEbaySettings, saveListingSettings, stockSuggestions } from "../src";

const sql = useTestDb("listings");
const ACTOR = "test";
let seq = 0;
const file = (name: string) => ({ storageKey: `${name}-${++seq}`, url: `https://blob.test/${name}-${seq}.jpg`, contentType: "image/jpeg", byteSize: 10 });

async function stockCharizard(opts: { draft?: boolean } = {}) {
  await sql`insert into catalog_sets (id, language, name, serie_name, card_count_official) values ('base1', 'fr', 'Set de Base', 'Wizards', 102) on conflict do nothing`;
  const [card] = await sql<{ id: string }[]>`
    insert into catalog_cards (set_id, local_number, name, language, rarity) values ('base1', ${String(++seq)}, 'Dracaufeu', 'fr', 'Rare') returning id`;
  const [variant] = await sql<{ id: string }[]>`insert into card_variants (catalog_card_id, finish) values (${card!.id}, 'holo') returning id`;
  await createLocation(sql, { code: "BOX-01" });
  return receiveCard(sql, { variantId: variant!.id, condition: "EX", quantity: 2, location: { code: "BOX-01" }, unitCostCents: 0, draft: opts.draft, actor: ACTOR });
}

describe("listing settings", () => {
  it("starts from the defaults, saves changes with an audit trail and refuses invalid ones", async () => {
    expect(await getListingSettings(sql)).toEqual({ ...DEFAULT_LISTING_SETTINGS, language: "fr", conditionScale: "EU" });
    const next = { ...DEFAULT_LISTING_SETTINGS, titleTemplate: "{nom} {etat}", photo: { ...DEFAULT_LISTING_SETTINGS.photo, caption: "ma boutique" } };
    await saveListingSettings(sql, next, ACTOR);
    expect(await getListingSettings(sql)).toEqual({ ...next, language: "fr", conditionScale: "EU" });
    expect(await sql`select actor from audit_events where action = 'listing_settings_changed'`).toHaveLength(1);
    await expect(saveListingSettings(sql, { ...next, descriptionTemplate: "" }, ACTOR)).rejects.toMatchObject({ code: "INVALID_LISTING_SETTINGS", details: { reason: "DESCRIPTION_EMPTY" } });
  });

  it("only accepts a background image that was uploaded as one", async () => {
    const scan = await recordPhoto(sql, { ...file("scan"), kind: "SCAN_FRONT" });
    const background = await recordPhoto(sql, { ...file("fond"), kind: "BACKGROUND" });
    const withImage = (photoId: string) => ({ ...DEFAULT_LISTING_SETTINGS, photo: { ...DEFAULT_LISTING_SETTINGS.photo, background: { type: "image" as const, photoId } } });
    await expect(saveListingSettings(sql, withImage(scan.id), ACTOR)).rejects.toMatchObject({ code: "INVALID_LISTING_SETTINGS", details: { reason: "BACKGROUND_MISSING" } });
    await saveListingSettings(sql, withImage(background.id), ACTOR);
    expect((await getListingSettings(sql)).photo.background).toEqual({ type: "image", photoId: background.id });
  });

  it("keeps a shop logo uploaded as one, placed in a corner next to the powered-by mention", async () => {
    // Réglages enregistrés avant l'arrivée du logo : la mention « powered by » est là par défaut, sans logo.
    expect((await getListingSettings(sql)).photo).toMatchObject({ logoPhotoId: null, brandPosition: "bottom-left", poweredBy: true });
    const background = await recordPhoto(sql, { ...file("fond"), kind: "BACKGROUND" });
    const logo = await recordPhoto(sql, { ...file("logo"), kind: "LOGO" });
    const withLogo = (logoPhotoId: string) => ({ ...DEFAULT_LISTING_SETTINGS, photo: { ...DEFAULT_LISTING_SETTINGS.photo, logoPhotoId, brandPosition: "top-right" as const, poweredBy: false } });
    await expect(saveListingSettings(sql, withLogo(background.id), ACTOR)).rejects.toMatchObject({ code: "INVALID_LISTING_SETTINGS", details: { reason: "LOGO_MISSING" } });
    await saveListingSettings(sql, withLogo(logo.id), ACTOR);
    expect((await getListingSettings(sql)).photo).toMatchObject({ logoPhotoId: logo.id, brandPosition: "top-right", poweredBy: false });
  });
});

describe("offers to list", () => {
  it("returns sellable offers with their rendered text and photos, and skips drafts", async () => {
    const received = await stockCharizard();
    await stockCharizard({ draft: true });
    const scan = await recordPhoto(sql, { ...file("scan"), kind: "SCAN_FRONT" });
    await attachPhotos(sql, [scan.id], { stockItemId: received.stockItem.id, offerId: received.offer.id });

    const { items, total } = await listListingOffers(sql);
    expect(total).toBe(1);
    expect(items[0]).toMatchObject({ offerId: received.offer.id, cardName: "Dracaufeu", condition: "EX", available: 2 });
    expect(items[0]!.text.title).toMatch(/^Dracaufeu \d+\/102 Set de Base Holo FR EX Carte Pokémon$/);
    expect(items[0]!.photos.map((p) => p.kind)).toEqual(["SCAN_FRONT"]);
    expect((await listListingOffers(sql, { q: "pikachu" })).total).toBe(0);
  });

  it("keeps one composed listing photo per scan, attached like the scan", async () => {
    const received = await stockCharizard();
    const scan = await recordPhoto(sql, { ...file("scan"), kind: "SCAN_FRONT" });
    await attachPhotos(sql, [scan.id], { stockItemId: received.stockItem.id, offerId: received.offer.id });

    const first = await saveListingPhoto(sql, scan.id, file("annonce"));
    expect(first).toMatchObject({ replacedUrl: null, photo: { kind: "LISTING", offerId: received.offer.id, stockItemId: received.stockItem.id, sourcePhotoId: scan.id } });
    const second = await saveListingPhoto(sql, scan.id, file("annonce"));
    expect(second.replacedUrl).toBe(first.photo.url);
    const listed = (await listListingOffers(sql)).items[0]!;
    expect(listed.photos.map((p) => p.kind)).toEqual(["LISTING", "SCAN_FRONT"]);
    await expect(saveListingPhoto(sql, second.photo.id, file("annonce"))).rejects.toMatchObject({ code: "PHOTO_NOT_FOUND" });
  });
});

describe("listings in the language of the sales site (#223)", () => {
  it("proposes the template of the site's language, and lets an untouched template follow the site", async () => {
    // Un compte américain en dollars vend sur eBay.com : ses annonces partent en anglais sans rien régler.
    await setTestMarket(sql, "US", "USD");
    expect(await listingLanguage(sql)).toBe("en");
    const english = await getListingSettings(sql);
    expect(english).toMatchObject({ language: "en", conditionScale: "US", ...defaultTemplates("en") });
    expect(english.titleTemplate).toBe("{nom} {numero} {serie} {variante} {langue} {etat} Pokémon Card");
    expect(english.descriptionTemplate).toContain("Condition: {etat_nom} ({etat})");

    // Enregistrer autre chose que les modèles ne les fige pas dans la langue du moment.
    await saveListingSettings(sql, { ...english, photo: { ...english.photo, caption: "my shop" } }, ACTOR);
    const [row] = await sql<{ settings: Record<string, unknown> }[]>`select settings from listing_settings`;
    for (const derived of ["titleTemplate", "descriptionTemplate", "language", "conditionScale"]) expect(Object.keys(row!.settings)).not.toContain(derived);
    await saveEbaySettings(sql, { marketplaceId: "EBAY_DE" }, ACTOR);
    expect(await getListingSettings(sql)).toMatchObject({ language: "de", conditionScale: "EU", ...defaultTemplates("de"), photo: { caption: "my shop" } });

    // Un modèle écrit par le vendeur reste le sien, quel que soit le site.
    const mine = { ...(await getListingSettings(sql)), titleTemplate: "{nom} {numero} — mint from my binder" };
    expect(await saveListingSettings(sql, mine, ACTOR)).toMatchObject({ titleTemplate: mine.titleTemplate, language: "de" });
    await saveEbaySettings(sql, { marketplaceId: "EBAY_FR" }, ACTOR);
    expect(await getListingSettings(sql)).toMatchObject({ language: "fr", titleTemplate: mine.titleTemplate, descriptionTemplate: defaultTemplates("fr").descriptionTemplate });
  });

  it("keeps following the site for an account that saved the French template before languages existed", async () => {
    await sql`insert into listing_settings (settings) values (${sql.json(DEFAULT_LISTING_SETTINGS as never)})`;
    expect(await getListingSettings(sql)).toMatchObject({ language: "fr", titleTemplate: DEFAULT_LISTING_SETTINGS.titleTemplate });
    await saveEbaySettings(sql, { marketplaceId: "EBAY_IT" }, ACTOR);
    expect(await getListingSettings(sql)).toMatchObject({ language: "it", ...defaultTemplates("it") });
  });

  it("writes the listing and its title in the language of the site", async () => {
    await setTestMarket(sql, "GB", "GBP");
    const { offer } = await stockCharizard();
    const [listed] = (await listListingOffers(sql)).items;
    expect(listed!.text.title).toMatch(/^Dracaufeu \d+\/102 Set de Base Holo FR EX Pokémon Card$/);
    expect(listed!.text.description).toContain("Language: French");
    expect(listed!.text.description).toContain("Condition: Excellent (EX)");
    expect(listed!.text.description).toContain("Authentic card, kept in a sleeve.");
    expect(listed!.text.description).toContain(`Reference: ${offer.offerSku}`);
    const { title } = await stockSuggestions(sql, offer.id);
    expect(title.current).toBe(listed!.text.title);
    expect(title.suggested).toMatch(/^Dracaufeu \d+\/102 Set de Base EX Holo FR Rare/);
  });

  it("writes the condition in the scale of the site: TCGplayer's on eBay.com, Cardmarket's elsewhere", async () => {
    await setTestMarket(sql, "US", "USD");
    const { offer } = await stockCharizard();
    // La carte est enregistrée « EX » : un acheteur américain lit « Lightly Played (LP) ».
    expect(offer.offerSku).toMatch(/-EX$/);
    const [american] = (await listListingOffers(sql)).items;
    expect(american!.condition).toBe("EX");
    expect(american!.text.title).toMatch(/^Dracaufeu \d+\/102 Set de Base Holo FR LP Pokémon Card$/);
    expect(american!.text.description).toContain("Condition: Lightly Played (LP)");
    expect((await stockSuggestions(sql, offer.id)).title.suggested).toMatch(/Set de Base LP Holo FR/);

    await saveEbaySettings(sql, { marketplaceId: "EBAY_GB" }, ACTOR);
    const [british] = (await listListingOffers(sql)).items;
    expect(british!.text.title).toMatch(/Holo FR EX Pokémon Card$/);
    expect(british!.text.description).toContain("Condition: Excellent (EX)");
  });
});

import { describe, expect, it } from "vitest";
import {
  DEFAULT_LISTING_SETTINGS, LISTING_LANGUAGES, buildListingText, defaultTemplates, isDefaultTemplate, listingLanguageOf, lotWords, renderTemplate, truncateTitle, unknownVariables, validateListingSettings, variablesOf,
  type ListingSubject,
} from "../src";

const charizard: ListingSubject = {
  name: "Dracaufeu", localNumber: "004", setId: "base1", setName: "Set de Base", serieName: "Wizards", officialCount: 102, language: "fr",
  rarity: "Rare", finish: "holo", edition: "1st", subtype: "", stamp: "", condition: "NM", offerSku: "OF-BASE1-004-FR-H1-NM",
  targetPriceCents: 25000,
};

describe("listing variables", () => {
  it("prints the collector number the way it is printed on the card", () => {
    expect(variablesOf(charizard).numero).toBe("4/102");
    expect(variablesOf({ ...charizard, localNumber: "TG05" }).numero).toBe("TG05");
    expect(variablesOf({ ...charizard, officialCount: null }).numero).toBe("004");
  });

  it("names the variant, the language, the condition and the price in plain words", () => {
    expect(variablesOf(charizard)).toMatchObject({
      variante: "Holo Édition 1", langue: "FR", langue_nom: "Français", etat: "NM", etat_nom: "Near Mint", serie_code: "BASE1", bloc: "Wizards",
    });
    expect(variablesOf(charizard).prix).toMatch(/^250\s€$/);
    expect(variablesOf({ ...charizard, targetPriceCents: 150 }).prix).toMatch(/^1,50\s€$/);
    expect(variablesOf({ ...charizard, targetPriceCents: null }).prix).toBe("");
  });

  it("writes the price in the currency of the account, the way its country reads it (#219)", () => {
    expect(variablesOf({ ...charizard, currency: "USD", country: "US" }).prix).toBe("$250");
    expect(variablesOf({ ...charizard, currency: "USD", country: "US", targetPriceCents: 150 }).prix).toBe("$1.50");
    expect(variablesOf({ ...charizard, currency: "GBP", country: "GB", targetPriceCents: 1250 }).prix).toBe("£12.50");
    expect(variablesOf({ ...charizard, currency: "JPY", country: "JP", targetPriceCents: 1250 }).prix).toMatch(/^[¥￥]1,250$/);
    expect(variablesOf({ ...charizard, currency: "EUR", country: "DE", targetPriceCents: 150 }).prix).toMatch(/^1,50\s€$/);
  });
});

describe("rendering a template", () => {
  it("fills the default title and description", () => {
    const text = buildListingText(charizard, DEFAULT_LISTING_SETTINGS);
    expect(text.title).toBe("Dracaufeu 4/102 Set de Base Holo Édition 1 FR NM Carte Pokémon");
    expect(text.description).toContain("Dracaufeu — Set de Base (4/102)");
    expect(text.description).toContain("État : Near Mint (NM)");
    expect(text.description).toContain("Référence : OF-BASE1-004-FR-H1-NM");
    expect(text.warnings).toEqual([]);
  });

  it("drops a line whose variables are all empty and tightens the gaps left by an empty one", () => {
    const values = { nom: "Pikachu", rarete: "", bloc: "" };
    expect(renderTemplate("{nom}\nRareté : {rarete}\nFin", values)).toBe("Pikachu\nFin");
    expect(renderTemplate("{nom} {rarete} ({bloc}) carte", values)).toBe("Pikachu carte");
    expect(renderTemplate("A\n\n{rarete}\n\nB", values)).toBe("A\n\nB");
  });

  it("flags a title over the channel limit and cuts it at a word boundary", () => {
    const text = buildListingText({ ...charizard, name: "Dracaufeu de Giovanni brillant chromatique obscur" }, DEFAULT_LISTING_SETTINGS);
    expect(text.warnings).toContain("TITLE_TOO_LONG");
    expect(text.title.length).toBeLessThanOrEqual(80);
    expect(text.title.endsWith(" ")).toBe(false);
    expect(truncateTitle("a".repeat(100))).toHaveLength(80);
  });

  it("announces a graded card by its grade, whichever form of the condition the title uses", () => {
    const graded = { ...charizard, grader: "PSA", grade: "10" };
    expect(buildListingText(graded, DEFAULT_LISTING_SETTINGS).title).toContain("PSA 10");
    const long = buildListingText(graded, { titleTemplate: "Pokémon {nom} {numero} - {etat_nom}", descriptionTemplate: "État : {etat_nom}" });
    expect(long.title).toBe("Pokémon Dracaufeu 4/102 - PSA 10");
    expect(long.description).toBe("État : Gradée PSA 10");
    expect(buildListingText(graded, { titleTemplate: "{nom} {gradation} {etat}", descriptionTemplate: "x" }).title).toBe("Dracaufeu PSA 10 NM");
  });

  it("reports unknown variables instead of silently publishing them", () => {
    expect(unknownVariables("{nom} {nmo} {prix} {nmo}")).toEqual(["nmo"]);
    expect(buildListingText(charizard, { titleTemplate: "{nom} {nmo}", descriptionTemplate: "x" })).toMatchObject({
      title: "Dracaufeu {nmo}", warnings: ["UNKNOWN_VARIABLE"],
    });
  });
});

describe("validating listing settings", () => {
  it("accepts the defaults and refuses empty templates, odd sizes and invalid colors", () => {
    const d = DEFAULT_LISTING_SETTINGS;
    expect(validateListingSettings(d)).toBeNull();
    expect(validateListingSettings({ ...d, titleTemplate: "  " })).toMatch(/titre/);
    expect(validateListingSettings({ ...d, photo: { ...d.photo, size: 200 } })).toMatch(/taille/);
    expect(validateListingSettings({ ...d, photo: { ...d.photo, background: { type: "color", color: "red" } } })).toMatch(/Couleur/);
    expect(validateListingSettings({ ...d, photo: { ...d.photo, background: { type: "image", photoId: "x" } } })).toBeNull();
  });
});

describe("listing words by language (#223)", () => {
  it("reads the language of a listing from the language of the sales site", () => {
    expect(["fr-FR", "en-US", "en-GB", "de-DE", "it-IT", "es-ES"].map(listingLanguageOf)).toEqual(["fr", "en", "en", "de", "it", "es"]);
    // Une langue sans textes (néerlandais, polonais) : l'anglais.
    expect([listingLanguageOf("nl-NL"), listingLanguageOf(null), listingLanguageOf("")]).toEqual(["en", "en", "en"]);
  });

  it("has a template in each language, with the same variables, and French as before", () => {
    expect(defaultTemplates("fr")).toEqual({ titleTemplate: DEFAULT_LISTING_SETTINGS.titleTemplate, descriptionTemplate: DEFAULT_LISTING_SETTINGS.descriptionTemplate });
    expect(DEFAULT_LISTING_SETTINGS.titleTemplate).toBe("{nom} {numero} {serie} {variante} {langue} {etat} Carte Pokémon");
    expect(DEFAULT_LISTING_SETTINGS.descriptionTemplate).toContain("État : {etat_nom} ({etat})");
    const variables = (text: string) => [...text.matchAll(/\{([a-z_]+)\}/g)].map((m) => m[1]).join(",");
    for (const language of LISTING_LANGUAGES) {
      const templates = defaultTemplates(language);
      expect(variables(templates.titleTemplate)).toBe(variables(DEFAULT_LISTING_SETTINGS.titleTemplate));
      expect(variables(templates.descriptionTemplate)).toBe(variables(DEFAULT_LISTING_SETTINGS.descriptionTemplate));
      expect(unknownVariables(templates.titleTemplate + templates.descriptionTemplate)).toEqual([]);
      expect(isDefaultTemplate("titleTemplate", templates.titleTemplate)).toBe(true);
      expect(isDefaultTemplate("descriptionTemplate", templates.descriptionTemplate)).toBe(true);
    }
    expect(new Set(LISTING_LANGUAGES.map((l) => defaultTemplates(l).descriptionTemplate)).size).toBe(LISTING_LANGUAGES.length);
    expect(isDefaultTemplate("titleTemplate", "{nom} {etat}")).toBe(false);
  });

  it("writes the words of the variables in the language of the listing", () => {
    const stamped = { ...charizard, stamp: "Staff", language: "ja" };
    expect(variablesOf({ ...stamped, textLanguage: "en" })).toMatchObject({ variante: "Holo 1st Edition Staff stamp", langue: "JA", langue_nom: "Japanese", etat_nom: "Near Mint" });
    expect(variablesOf({ ...stamped, textLanguage: "de" })).toMatchObject({ variante: "Holo 1. Edition Stempel Staff", langue_nom: "Japanisch" });
    expect(variablesOf({ ...stamped, textLanguage: "it" })).toMatchObject({ variante: "Holo 1ª Edizione timbro Staff", langue_nom: "Giapponese" });
    expect(variablesOf({ ...stamped, textLanguage: "es" })).toMatchObject({ variante: "Holo 1ª Edición sello Staff", langue_nom: "Japonés" });
    expect(variablesOf(stamped)).toMatchObject({ variante: "Holo Édition 1 tampon Staff", langue_nom: "Japonais" });
    expect(variablesOf({ ...charizard, finish: "reverse", edition: "", textLanguage: "en" }).variante).toBe("Reverse Holo");
    expect(variablesOf({ ...charizard, language: "zh-tw", textLanguage: "en" }).langue_nom).toBe("Chinese");
  });

  it("builds a whole listing in English from the settings of an English site", () => {
    const text = buildListingText(charizard, { ...defaultTemplates("en"), language: "en" });
    expect(text.title).toBe("Dracaufeu 4/102 Set de Base Holo 1st Edition FR NM Pokémon Card");
    expect(text.description.split("\n")).toEqual([
      "Dracaufeu — Set de Base (4/102)", "", "Variant: Holo 1st Edition", "Rarity: Rare", "Language: French", "Condition: Near Mint (NM)", "",
      "Authentic card, kept in a sleeve. Shipped with care in rigid protection.", "Reference: OF-BASE1-004-FR-H1-NM",
    ]);
    const graded = buildListingText({ ...charizard, grader: "PSA", grade: "10", certNumber: "12345678" }, { ...defaultTemplates("en"), language: "en" });
    expect(graded.title).toContain("PSA 10");
    expect(graded.description).toContain("Condition: Graded PSA 10, certificate no. 12345678");
    // L'échelle des états du site : « EX » se lit « LP » sur eBay.com.
    const played = buildListingText({ ...charizard, condition: "EX" }, { ...defaultTemplates("en"), language: "en", conditionScale: "US" });
    expect(played.title).toBe("Dracaufeu 4/102 Set de Base Holo 1st Edition FR LP Pokémon Card");
    expect(played.description).toContain("Condition: Lightly Played (LP)");
    expect(variablesOf({ ...charizard, condition: "PO", conditionScale: "US" })).toMatchObject({ etat: "DMG", etat_nom: "Damaged" });
    expect(variablesOf({ ...charizard, condition: "EX" })).toMatchObject({ etat: "EX", etat_nom: "Excellent" });
    expect(lotWords("en", 3)).toEqual({ heading: "Lot of 3 Pokémon cards:", reference: "Reference:" });
    expect(lotWords("fr", 3)).toEqual({ heading: "Lot de 3 cartes Pokémon :", reference: "Référence :" });
  });
});

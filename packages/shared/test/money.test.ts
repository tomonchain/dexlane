import { describe, expect, it } from "vitest";
import {
  CARD_LANGUAGES, COUNTRIES, CURRENCIES, amountString, cardLanguageOf, convertAmount, countryLocale, currencyDecimals, currencyOf, currencySymbol, defaultAmount, defaultPriceSource,
  formatAmount, isCountry, isCurrency, parseAmount, toMajor,
} from "../src";

describe("amounts in the currency of the account (#219)", () => {
  it("counts in the minor unit of each currency: cents, or the yen itself", () => {
    expect([currencyDecimals("EUR"), currencyDecimals("USD"), currencyDecimals("GBP"), currencyDecimals("JPY"), currencyDecimals("KRW")]).toEqual([2, 2, 2, 0, 0]);
    expect(currencyDecimals("not a currency")).toBe(2);
    expect([toMajor(1234, "EUR"), toMajor(1234, "JPY")]).toEqual([12.34, 1234]);
  });

  it("writes an amount for an API with the decimals of the currency", () => {
    expect([amountString(1250, "EUR"), amountString(5, "USD"), amountString(1250, "JPY")]).toEqual(["12.50", "0.05", "1250"]);
  });

  it("reads what a seller types or an API sends, and refuses what the currency cannot hold", () => {
    expect([parseAmount("12.34", "USD"), parseAmount("12,3", "EUR"), parseAmount(" 12 ", "GBP"), parseAmount("0", "EUR")]).toEqual([1234, 1230, 1200, 0]);
    expect([parseAmount("1250", "JPY"), parseAmount("12.5", "JPY")]).toEqual([1250, null]);
    expect([parseAmount("12.345", "EUR"), parseAmount("-1", "EUR"), parseAmount("1e3", "EUR"), parseAmount("", "EUR"), parseAmount("12 €", "EUR")])
      .toEqual([null, null, null, null, null]);
    expect([parseAmount("9999999.99", "EUR"), parseAmount("10000000", "EUR"), parseAmount("999999999", "JPY")]).toEqual([999_999_999, null, 999_999_999]);
  });

  it("formats an amount the way a language writes it", () => {
    expect(formatAmount(1250, "EUR", "fr-FR")).toMatch(/^12,50\s€$/);
    expect(formatAmount(1250, "USD", "en-US")).toBe("$12.50");
    expect(formatAmount(1250, "GBP", "en-GB")).toBe("£12.50");
    expect(formatAmount(1250, "JPY", "ja-JP")).toMatch(/^[¥￥]1,250$/);
    expect(formatAmount(1200, "USD", "en-US", { trailingZeroDisplay: "stripIfInteger" })).toBe("$12");
    expect([currencySymbol("EUR", "fr-FR"), currencySymbol("USD", "en-US"), currencySymbol("GBP", "en-GB")]).toEqual(["€", "$", "£"]);
  });

  it("knows the countries and the currencies an account can choose", () => {
    expect([isCountry("FR"), isCountry("US"), isCountry("fr"), isCountry("XX"), isCountry(null)]).toEqual([true, true, false, false, false]);
    expect([isCurrency("EUR"), isCurrency("USD"), isCurrency("usd"), isCurrency("XXX"), isCurrency(12)]).toEqual([true, true, false, false, false]);
    expect(new Set(COUNTRIES).size).toBe(COUNTRIES.length);
    expect(new Set(CURRENCIES).size).toBe(CURRENCIES.length);
  });

  it("proposes the currency of a country, the dollar when the account cannot choose it", () => {
    expect([currencyOf("FR"), currencyOf("DE"), currencyOf("US"), currencyOf("GB"), currencyOf("JP"), currencyOf("CA")]).toEqual(["EUR", "EUR", "USD", "GBP", "JPY", "CAD"]);
    expect(currencyOf("AR")).toBe("USD");
    for (const country of COUNTRIES) expect(isCurrency(currencyOf(country))).toBe(true);
  });

  it("writes a price the way the buyers of a country read it", () => {
    expect([countryLocale("FR"), countryLocale("US"), countryLocale("GB"), countryLocale("JP"), countryLocale("DE")]).toEqual(["fr-FR", "en-US", "en-GB", "ja-JP", "de-DE"]);
    expect(countryLocale("??")).toBe("en-001");
    for (const country of COUNTRIES) expect(() => formatAmount(100, "EUR", countryLocale(country))).not.toThrow();
  });
});

describe("amounts from one currency to another (#220)", () => {
  it("converts between the minor units of two currencies", () => {
    expect(convertAmount(1000, "EUR", "USD", 1.0625)).toBe(1063);
    expect(convertAmount(1234, "EUR", "JPY", 160)).toBe(1974);
    expect(convertAmount(1974, "JPY", "EUR", 1 / 160)).toBe(1234);
    expect(convertAmount(5600, "USD", "GBP", 0.64)).toBe(3584);
    expect(convertAmount(0, "EUR", "USD", 1.0625)).toBe(0);
  });

  it("proposes starting thresholds that read well in each currency", () => {
    expect([defaultAmount(100, "EUR"), defaultAmount(100, "USD"), defaultAmount(100, "GBP"), defaultAmount(100, "CAD")]).toEqual([100, 100, 100, 100]);
    expect([defaultAmount(100, "JPY"), defaultAmount(100, "KRW"), defaultAmount(100, "SEK"), defaultAmount(50, "CZK")]).toEqual([100, 1000, 1000, 1250]);
    for (const currency of CURRENCIES) expect(Number.isInteger(defaultAmount(50, currency))).toBe(true);
  });

  it("reads the prices of TCGplayer in the United States, of Cardmarket elsewhere", () => {
    expect([defaultPriceSource("US"), defaultPriceSource("FR"), defaultPriceSource("GB"), defaultPriceSource("CA"), defaultPriceSource("JP")])
      .toEqual(["tcgplayer", "cardmarket", "cardmarket", "cardmarket", "cardmarket"]);
  });

  it("only offers currencies whose rate the European Central Bank publishes", () => {
    expect(CURRENCIES).toHaveLength(27);
    for (const gone of ["TWD", "AED", "IDR"]) expect(isCurrency(gone)).toBe(false);
    expect([currencyOf("TW"), currencyOf("AE"), currencyOf("ID")]).toEqual(["USD", "USD", "USD"]);
  });
});

describe("card language of a country (#223)", () => {
  it("proposes the language of the country when the catalog has it, English otherwise", () => {
    const of = (countries: string) => countries.split(" ").map(cardLanguageOf);
    expect(of("FR MC")).toEqual(["fr", "fr"]);
    expect(of("US GB CA AU IE NZ")).toEqual(["en", "en", "en", "en", "en", "en"]);
    expect(of("DE AT IT ES MX PT BR JP")).toEqual(["de", "de", "it", "es", "es", "pt", "pt", "ja"]);
    // Une langue que le catalogue ne propose pas (néerlandais, polonais, coréen), un pays inconnu : l'anglais.
    expect(of("NL PL KR ZZ")).toEqual(["en", "en", "en", "en"]);
    for (const country of COUNTRIES) expect(CARD_LANGUAGES).toContain(cardLanguageOf(country));
  });
});

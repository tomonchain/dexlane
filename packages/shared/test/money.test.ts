import { describe, expect, it } from "vitest";
import {
  COUNTRIES, CURRENCIES, amountString, countryLocale, currencyDecimals, currencyOf, currencySymbol, formatAmount, isCountry, isCurrency, parseAmount,
  toMajor,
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

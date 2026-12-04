import { describe, expect, it } from "vitest";
import { CARD_CONDITIONS, conditionChoices, conditionCode, conditionName, conditionScaleOf } from "../src";

describe("condition scale by market (#223)", () => {
  it("reads the TCGplayer scale in North America, the Cardmarket one elsewhere", () => {
    expect(["US", "CA"].map(conditionScaleOf)).toEqual(["US", "US"]);
    expect(["FR", "DE", "GB", "AU", "JP", "MX"].map(conditionScaleOf)).toEqual(["EU", "EU", "EU", "EU", "EU", "EU"]);
  });

  it("keeps the stored condition as it is in Europe", () => {
    expect(CARD_CONDITIONS.map((c) => conditionCode(c, "EU"))).toEqual(["MT", "NM", "EX", "GD", "LP", "PL", "PO"]);
    expect(CARD_CONDITIONS.map((c) => conditionName(c, "EU"))).toEqual(["Mint", "Near Mint", "Excellent", "Good", "Light Played", "Played", "Poor"]);
    expect(conditionChoices("EU").map((c) => c.value)).toEqual([...CARD_CONDITIONS]);
  });

  it("shows each stored condition at the more careful level of the American scale", () => {
    expect(CARD_CONDITIONS.map((c) => conditionCode(c, "US"))).toEqual(["NM", "NM", "LP", "MP", "MP", "HP", "DMG"]);
    expect(conditionName("EX", "US")).toBe("Lightly Played");
    expect(conditionName("PO", "US")).toBe("Damaged");
    // Un code que l'échelle ne connaît pas est rendu tel quel.
    expect([conditionCode("??", "US"), conditionName("??", "EU")]).toEqual(["??", "??"]);
  });

  it("offers the five American levels, each with the condition it stores, plus one already stored outside them", () => {
    expect(conditionChoices("US")).toEqual([
      { value: "NM", code: "NM", name: "Near Mint" },
      { value: "EX", code: "LP", name: "Lightly Played" },
      { value: "GD", code: "MP", name: "Moderately Played" },
      { value: "PL", code: "HP", name: "Heavily Played" },
      { value: "PO", code: "DMG", name: "Damaged" },
    ]);
    // Chaque niveau proposé se relit sous le code choisi.
    for (const choice of conditionChoices("US")) expect(conditionCode(choice.value, "US")).toBe(choice.code);
    expect(conditionChoices("US", "LP").map((c) => [c.value, c.code])).toEqual([["NM", "NM"], ["EX", "LP"], ["GD", "MP"], ["LP", "MP"], ["PL", "HP"], ["PO", "DMG"]]);
    expect(conditionChoices("US", null)).toHaveLength(5);
  });
});

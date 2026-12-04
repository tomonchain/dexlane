import { describe, expect, it } from "vitest";
import { INTERFACE_LOCALES, INTERFACE_LOCALE_CODES, interfaceLocale, preferredLocale } from "../src/locales";

describe("interface languages (#225)", () => {
  it("lists French, the source language, first, each language with its default formats", () => {
    expect(INTERFACE_LOCALE_CODES[0]).toBe("fr");
    for (const l of INTERFACE_LOCALES) expect(l.intl.startsWith(`${l.value}-`)).toBe(true);
  });

  it("keeps a known language and nothing else", () => {
    expect(interfaceLocale("en")).toBe("en");
    expect(interfaceLocale("xx")).toBeNull();
    expect(interfaceLocale(undefined)).toBeNull();
    expect(interfaceLocale("EN")).toBeNull();
  });

  it("picks the first language of the browser that the interface speaks", () => {
    expect(preferredLocale(null)).toBe("fr");
    expect(preferredLocale("")).toBe("fr");
    expect(preferredLocale("fr-CA,fr;q=0.9,en;q=0.8")).toBe("fr");
    expect(preferredLocale("en-US,en;q=0.9")).toBe("en");
    // Aucune langue connue : l'anglais ; une langue connue plus loin dans la liste passe avant.
    expect(preferredLocale("xx-XX,yy;q=0.9")).toBe("en");
    expect(preferredLocale("xx-XX,fr;q=0.8,en;q=0.5")).toBe("fr");
  });
});

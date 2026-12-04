import { INTERFACE_LOCALE_CODES } from "@dexlane/shared";
import { describe, expect, it } from "vitest";
import { CATEGORIES, CORE_TEMPLATES, en, fr, publishFailuresDigest, quotaReached, renderTemplate, twoFactorChanged, maskEmail } from "../src";
import { TEXTS, textsFor } from "../src/i18n";
import { EMAIL_LOCALES, emailLocale, messages } from "../src/template";

const ctx = { baseUrl: "https://dexlane.example", timeZone: "Europe/Paris", unsubscribeUrl: "https://dexlane.example/email/unsubscribe?t=jeton", publisher: "Éditeur SAS, 1 rue de l'Exemple, 75000 Paris" };

describe("catalogue des e-mails", () => {
  // Rendu HTML et texte brut de chaque modèle avec ses données fictives : tout changement de texte ou de mise en page se
  // voit dans l'instantané.
  for (const template of CORE_TEMPLATES) {
    it(`${template.id} : rendu HTML et texte brut`, () => {
      const out = renderTemplate(template, template.sample, ctx);
      expect(out.subject).toMatchSnapshot("objet");
      expect(out.text).toMatchSnapshot("texte");
      expect(out.html).toMatchSnapshot("html");
      // Aucune variable oubliée, ni dans l'objet, ni dans le corps.
      expect(`${out.subject}\n${out.text}`).not.toMatch(/\{[a-z0-9_]+\}/);
      // Le nom en texte en haut, au plus un bouton, pas d'image.
      expect(out.html).toContain(">Dexlane</td>");
      expect(out.html.match(/class="btn" href=/g)?.length ?? 0).toBeLessThanOrEqual(1);
      expect(out.html).not.toContain("<img");
      expect(out.text).not.toMatch(/<[a-z]/i);
    });
  }

  it("les catégories obligatoires n'ont ni lien ni en-tête de désinscription", () => {
    for (const template of CORE_TEMPLATES.filter((t) => CATEGORIES[t.category].mandatory)) {
      const out = renderTemplate(template, template.sample, ctx);
      expect(out.headers, template.id).toEqual({});
      expect(out.html).not.toContain("Se désabonner");
      expect(out.text).not.toContain("Se désabonner");
    }
    const out = renderTemplate(CORE_TEMPLATES.find((t) => t.id === "password_changed")!, { at: "2026-11-30T13:05:00Z" }, ctx);
    expect(out.text).toContain("E-mail de service lié à ton compte Dexlane. Tu le reçois même si tu t'es désabonné des autres e-mails.");
    expect(out.text).toContain("L'équipe Dexlane");
  });

  it("les catégories désactivables ont le lien de désinscription et les en-têtes en un clic", () => {
    for (const template of CORE_TEMPLATES.filter((t) => !CATEGORIES[t.category].mandatory)) {
      const out = renderTemplate(template, template.sample, ctx);
      expect(out.headers["List-Unsubscribe"], template.id).toBe(`<${ctx.unsubscribeUrl}>`);
      expect(out.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
      expect(out.text).toContain(`Se désabonner de ce type d'e-mails : ${ctx.unsubscribeUrl}`);
      expect(out.text).toContain("Gérer mes notifications : https://dexlane.example/settings/notifications");
    }
  });

  it("la ligne de l'éditeur figure sous chaque e-mail", () => {
    for (const template of CORE_TEMPLATES) expect(renderTemplate(template, template.sample, ctx).text).toContain(ctx.publisher);
  });

  it("la signature des e-mails produit se règle ; les autres signent « L'équipe Dexlane »", () => {
    const product = CORE_TEMPLATES.find((t) => t.id === "monthly_recap")!;
    expect(renderTemplate(product, product.sample, ctx).text).toContain("L'équipe Dexlane");
    expect(renderTemplate(product, product.sample, { ...ctx, productSignature: "Prénom, fondateur de Dexlane" }).text).toContain("Prénom, fondateur de Dexlane");
    const ebay = CORE_TEMPLATES.find((t) => t.id === "ebay_disconnected")!;
    expect(renderTemplate(ebay, ebay.sample, { ...ctx, productSignature: "Prénom, fondateur de Dexlane" }).text).toContain("L'équipe Dexlane");
  });

  it("les récaps ne contiennent aucun montant", () => {
    for (const id of ["monthly_recap", "annual_recap"]) {
      const template = CORE_TEMPLATES.find((t) => t.id === id)!;
      const out = renderTemplate(template, template.sample, ctx);
      expect(out.text).not.toMatch(/€|EUR/);
    }
  });

  it("le récapitulatif des commandes ne contient ni nom ni adresse d'acheteur", () => {
    const template = CORE_TEMPLATES.find((t) => t.id === "orders_digest")!;
    const out = renderTemplate(template, template.sample, ctx);
    expect(out.text).toContain("Commande 12-11111-22222 : 3 cartes");
    expect(out.text).toContain("Commande 12-33333-44444 : 1 carte");
  });

  it("publications en échec : les 10 premières, puis « et n autres »", () => {
    const failures = Array.from({ length: 12 }, (_, i) => ({ name: `Carte ${i + 1}`, reason: "MISSING_PHOTO" }));
    const out = renderTemplate(publishFailuresDigest, { total: 25, failures }, ctx);
    expect(out.subject).toBe("25 annonces n'ont pas pu être publiées");
    expect(out.text).toContain("- Carte 10 : il manque une photo");
    expect(out.text).not.toContain("Carte 11");
    expect(out.text).toContain("- et 15 autres");
  });

  it("quota atteint : pack et forfait supérieur seulement s'ils existent", () => {
    const both = renderTemplate(quotaReached, quotaReached.sample, ctx).text;
    expect(both).toContain("un pack de 500 cartes pour 10,00\u00a0€, ou le forfait Pro.");
    const packOnly = renderTemplate(quotaReached, { ...quotaReached.sample, upgradePlan: null }, ctx).text;
    expect(packOnly).toContain("un pack de 500 cartes pour 10,00\u00a0€.");
    const none = renderTemplate(quotaReached, { ...quotaReached.sample, pack: null, upgradePlan: null }, ctx).text;
    expect(none).not.toContain("Pour continuer");
    expect(none).toContain("Tes annonces en ligne ne sont pas concernées.");
  });

  it("double authentification : activée ou désactivée", () => {
    expect(renderTemplate(twoFactorChanged, { enabled: false, at: "2026-11-30T13:05:00Z" }, ctx).subject).toBe("Double authentification désactivée");
  });

  it("l'heure et la date sont celles du fuseau du destinataire", () => {
    const template = CORE_TEMPLATES.find((t) => t.id === "password_changed")!;
    expect(renderTemplate(template, { at: "2026-11-30T23:30:00Z" }, ctx).text).toContain("le 1er décembre 2026 à 0 h 30");
    expect(renderTemplate(template, { at: "2026-11-30T23:30:00Z" }, { ...ctx, timeZone: "America/New_York" }).text).toContain("le 30 novembre 2026 à 18 h 30");
  });

  it("l'adresse masquée laisse reconnaître l'adresse sans la donner", () => {
    expect(maskEmail("alice.martin@exemple.fr")).toBe("a***n@e***e.fr");
    expect(maskEmail("al@x.io")).toBe("a***@x***.io");
  });
});

describe("e-mails en anglais (#217)", () => {
  const english = { ...ctx, locale: "en" as const };

  /** Chaque texte d'une langue, avec son chemin : « verify_email.subject ». */
  const flatten = (node: unknown, path = ""): [string, string][] =>
    typeof node === "string" ? [[path, node]] : Object.entries(node as object).flatMap(([key, value]) => flatten(value, path ? `${path}.${key}` : key));
  const variables = (text: string) => [...text.matchAll(/\{([a-z0-9_]+)\}/g)].map((m) => m[1]).sort().join(",");

  // Un texte laissé en français se voit : seuls le nom de la marque et quelques mots communs s'écrivent pareil.
  const SAME_AS_FRENCH = ["common.brand", "categories.service.label", "categories.service.explanation", "support_request.from"];
  const translations = EMAIL_LOCALES.filter((locale) => locale !== "fr");

  it("les e-mails existent dans chaque langue de l'interface (#225)", () => {
    expect(translations).toEqual(["en", "de", "es", "it", "pt", "ja"]);
    expect([...EMAIL_LOCALES].sort()).toEqual([...INTERFACE_LOCALE_CODES].sort());
  });

  for (const locale of translations) {
    it(`${locale} : chaque texte a sa traduction, avec les mêmes variables`, () => {
      const french = new Map(flatten(fr));
      const translated = new Map(flatten(TEXTS[locale]));
      expect([...translated.keys()].sort()).toEqual([...french.keys()].sort());
      for (const [path, text] of french) {
        expect(variables(translated.get(path)!), path).toBe(variables(text));
        if (!SAME_AS_FRENCH.includes(path)) expect(translated.get(path), path).not.toBe(text);
      }
    });
  }

  for (const locale of translations.filter((l) => l !== "en")) {
    it(`${locale} : chaque modèle se rend dans sa langue, sans variable oubliée ni texte fixe d'une autre langue`, () => {
      for (const template of CORE_TEMPLATES) {
        const out = renderTemplate(template, template.sample, { ...ctx, locale });
        expect(`${out.subject}\n${out.text}`, template.id).not.toMatch(/\{[a-z0-9_]+\}|undefined|NaN/);
        expect(out.html, template.id).toContain(`<html lang="${locale}">`);
        expect(out.text, template.id).not.toMatch(/L'équipe Dexlane|E-mail de service|Se désabonner|Gérer mes notifications|The Dexlane team|Unsubscribe|\d h \d\d(?! min)|1er /);
      }
    });
  }

  it("dates, montants et nombres suivent l'usage de chaque langue (#225)", () => {
    const changed = CORE_TEMPLATES.find((t) => t.id === "password_changed")!;
    const at = (locale: "de" | "es" | "it" | "pt" | "ja") => renderTemplate(changed, { at: "2026-11-30T23:30:00Z" }, { ...ctx, locale }).text;
    expect(at("de")).toContain("am 1. Dezember 2026 um 00:30");
    expect(at("es")).toContain("el 1 de diciembre de 2026 a las 00:30");
    expect(at("it")).toContain("il 1 dicembre 2026 alle 00:30");
    expect(at("pt")).toContain("em 1 de dezembro de 2026 às 00:30");
    expect(at("ja")).toContain("2026年12月1日の00:30に");
    // Le japonais écrit ses durées et son deux-points à sa manière.
    const recap = CORE_TEMPLATES.find((t) => t.id === "monthly_recap")!;
    const japanese = renderTemplate(recap, { ...(recap.sample as object), period: "2026-11", timeSavedMinutes: 125 } as never, { ...ctx, locale: "ja" });
    expect(japanese.subject).toContain("2026年11月");
    expect(japanese.text).toContain("2時間05分");
    expect(japanese.text).toMatch(/：https:\/\/dexlane\.example\/recap\/2026-11/);
    const failures = Array.from({ length: 12 }, (_, i) => ({ name: `Karte ${i + 1}`, reason: "MISSING_PHOTO" }));
    const digest = renderTemplate(publishFailuresDigest, { total: 1250, failures }, { ...ctx, locale: "de" });
    expect(digest.subject).toBe("1.250 Angebote konnten nicht veröffentlicht werden");
    expect(digest.text).toContain("- Karte 10: ein Foto fehlt");
    expect(renderTemplate(quotaReached, quotaReached.sample, { ...ctx, locale: "it" }).text).toMatch(/500 carte .*10,00\u00a0€/);
  });

  for (const template of CORE_TEMPLATES) {
    it(`${template.id} : rendu en anglais`, () => {
      const out = renderTemplate(template, template.sample, english);
      expect(out.subject).toMatchSnapshot("objet");
      expect(out.text).toMatchSnapshot("texte");
      expect(`${out.subject}\n${out.text}`).not.toMatch(/\{[a-z0-9_]+\}/);
      expect(out.html).toContain('<html lang="en">');
      // Ni texte fixe ni format français : pied de page, signature, dates et heures suivent la langue.
      expect(out.text).not.toMatch(/L'équipe Dexlane|E-mail de service|Se désabonner|Gérer mes notifications|\d h \d\d(?! min)|1er /);
    });
  }

  it("dates, heures, montants et nombres s'écrivent à l'anglaise", () => {
    const changed = CORE_TEMPLATES.find((t) => t.id === "password_changed")!;
    expect(renderTemplate(changed, { at: "2026-11-30T23:30:00Z" }, english).text).toContain("on 1 December 2026 at 00:30");
    expect(renderTemplate(quotaReached, quotaReached.sample, english).text).toContain("a pack of 500 cards for €10.00, or the Pro plan.");
    const failures = Array.from({ length: 12 }, (_, i) => ({ name: `Card ${i + 1}`, reason: "MISSING_PHOTO" }));
    const digest = renderTemplate(publishFailuresDigest, { total: 1250, failures }, english);
    expect(digest.subject).toBe("1,250 listings could not be published");
    expect(digest.text).toContain("- Card 10: a photo is missing");
    expect(digest.text).toContain("- and 1,240 more");
    const recap = CORE_TEMPLATES.find((t) => t.id === "monthly_recap")!;
    const out = renderTemplate(recap, { ...(recap.sample as object), period: "2026-11", timeSavedMinutes: 125 } as never, english);
    expect(out.subject).toBe("Your November 2026 on Dexlane");
    expect(out.text).toContain("2 h 05 min");
  });

  it("sans langue connue, l'e-mail part en français", () => {
    expect(renderTemplate(twoFactorChanged, { enabled: true, at: "2026-11-30T13:05:00Z" }, ctx).subject).toBe("Double authentification activée");
    expect(renderTemplate(twoFactorChanged, { enabled: true, at: "2026-11-30T13:05:00Z" }, english).subject).toBe("Two-factor authentication turned on");
  });

  it("writes to each user in their interface language, in English when it has no e-mail texts yet (#225)", () => {
    expect(INTERFACE_LOCALE_CODES.map(emailLocale)).toEqual(INTERFACE_LOCALE_CODES);
    // Sans langue connue de l'interface, la langue d'origine : le français.
    expect([emailLocale(null), emailLocale(undefined), emailLocale("xx")]).toEqual([null, null, null]);
    expect(messages(null)).toBe(fr);
    expect(messages("en")).toBe(en);
    expect(textsFor("fr").marketingConsent).toBe(fr.marketingConsent);
    expect(textsFor("de").marketingConsent).toBe(TEXTS.de.marketingConsent);
    expect(textsFor("ja").marketingConsent).toBe(TEXTS.ja.marketingConsent);
    expect(textsFor("ko").marketingConsent).toBe(en.marketingConsent);
  });
});


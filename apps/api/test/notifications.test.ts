import { INTERFACE_LOCALE_CODES } from "@dexlane/shared";
import { describe, expect, it } from "vitest";
import { digestMessage, ebayDealsMessage, quotaMessage, reviewsMessage, suppliesMessage, testMessage, type Digest, type PushLocale } from "../src/notifications";

/** Les espaces insécables des nombres et des montants, ramenées à l'espace pour la lecture. */
const plain = (text: string) => text.replace(/[  ]/g, " ");
const digest: Digest = { newOrders: 2, toPrepare: 3, targets: [{ name: "Mew-ex", cents: 123450 }], published: 1, failed: 1, suppliesToReorder: 2 };
const deal = { cardName: "Mew-ex", totalCents: 1250, currency: "GBP", discountPercent: 20, url: "https://ebay.example/1" };

/** Chaque notification de l'application, dans une langue : titre et texte. */
const every = (locale: PushLocale) =>
  [
    digestMessage(digest, locale)!,
    digestMessage({ ...digest, newOrders: 1, targets: [digest.targets[0]!, digest.targets[0]!], failed: 2, published: 4 }, locale)!,
    digestMessage({ ...digest, newOrders: 0 }, locale)!,
    suppliesMessage([{ name: "Toploader", onHand: 0 }], locale),
    suppliesMessage([{ name: "Toploader", onHand: 4 }], locale),
    suppliesMessage([{ name: "Toploader", onHand: 4 }, { name: "Sleeves", onHand: 0 }], locale),
    reviewsMessage([{ orderId: "o1", externalId: "12-345", buyerName: "Alex" }], locale),
    reviewsMessage([{ orderId: "o1", externalId: "12-345", buyerName: null }, { orderId: "o2", externalId: "12-346", buyerName: null }], locale),
    testMessage(locale),
    quotaMessage(100, 500, 500, locale),
    quotaMessage(80, 400, 500, locale),
    ebayDealsMessage([deal], locale),
    ebayDealsMessage([deal, { ...deal, cardName: "Pikachu" }], locale),
  ].map((m) => `${m.title} | ${plain(m.body)}`);

describe("notifications dans la langue de l'appareil (#225)", () => {
  it("chaque langue de l'interface a ses notifications, différentes de celles des autres langues", () => {
    const all = Object.fromEntries(INTERFACE_LOCALE_CODES.map((locale) => [locale, every(locale)]));
    for (const locale of INTERFACE_LOCALE_CODES) {
      expect(all[locale]!.join("\n"), locale).not.toMatch(/undefined|NaN|\[object/);
      for (const other of INTERFACE_LOCALE_CODES) {
        if (other === locale) continue;
        // Aucune notification ne s'écrit pareil dans deux langues : une langue sans ses textes se verrait ici.
        all[locale]!.forEach((text, i) => expect(text, `${locale} / ${other}`).not.toBe(all[other]![i]));
      }
    }
  });

  it("le français et l'anglais s'écrivent comme avant", () => {
    expect(plain(digestMessage(digest, "fr")!.body)).toBe("2 nouvelles ventes à préparer · Mew-ex est sous votre prix cible (1 234,50 €) · 1 mise en ligne en échec · 1 carte mise en ligne · 2 fournitures à commander");
    expect(plain(digestMessage(digest, "en")!.body)).toBe("2 new sales to prepare · Mew-ex is below your target price (€1,234.50) · 1 listing could not be published · 1 card listed · 2 supplies to reorder");
  });

  it("singulier, pluriel, nombres et montants suivent l'usage de la langue", () => {
    expect(plain(digestMessage(digest, "de")!.body)).toBe("2 neue Verkäufe vorzubereiten · Mew-ex liegt unter deinem Zielpreis (1.234,50 €) · 1 Angebot konnte nicht veröffentlicht werden · 1 Karte eingestellt · 2× Versandmaterial nachzubestellen");
    expect(plain(digestMessage({ ...digest, newOrders: 1, targets: [], failed: 0 }, "de")!.body)).toContain("1 neuer Verkauf vorzubereiten");
    expect(plain(digestMessage(digest, "es")!.body)).toContain("(1234,50 €)");
    expect(plain(digestMessage(digest, "it")!.body)).toContain("(1234,50 €)");
    // Le prix d'une annonce eBay reste dans sa devise (#220), écrit à la manière de la langue.
    expect(plain(ebayDealsMessage([deal], "de").body)).toBe("Mew-ex: 12,50 £ inkl. Versand, 20 % unter dem Verkaufspreis.");
    expect(testMessage("it").body).toBe("Le notifiche sono attive su questo dispositivo.");
    expect(testMessage("es").body).toBe("Las notificaciones están activadas en este dispositivo.");
    expect(plain(digestMessage(digest, "pt")!.body)).toBe("2 novas vendas para preparar · Mew-ex está abaixo do seu preço-alvo (€ 1.234,50) · 1 anúncio não pôde ser publicado · 1 carta anunciada · 2 materiais de envio para repor");
    // Le japonais n'accorde pas en nombre, et écrit l'euro devant le montant.
    expect(plain(digestMessage(digest, "ja")!.body)).toBe("新しい注文 2 件の準備が必要です · Mew-ex が目標価格を下回りました（€1,234.50） · 1 件を出品できませんでした · 1 枚を出品しました · 梱包資材 2 種類の補充が必要です");
  });
});

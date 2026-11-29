import { describe, expect, it } from "vitest";
import { EbayBrowse, browseConfigFromEnv, parseDetail, parseSummary } from "../src";

/* Lecture des annonces eBay en cours (API Browse) pour le scanner de bonnes affaires (#128). */

type Call = { url: URL; headers: Headers; body: string | undefined };

let app = 0;

/** Faux eBay ; chaque appel a ses propres clés d'application, sauf `clientId` donné (les jetons sont partagés par clés). */
function fakeBrowse(responses: { search?: unknown; item?: unknown; tokenStatus?: number }, clientId = `app-${++app}`) {
  const calls: Call[] = [];
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ url, headers: new Headers(init?.headers), body: typeof init?.body === "string" ? init.body : undefined });
    if (url.pathname === "/identity/v1/oauth2/token") {
      return responses.tokenStatus
        ? new Response(JSON.stringify({ error: "invalid_client" }), { status: responses.tokenStatus })
        : new Response(JSON.stringify({ access_token: "app-token", expires_in: 7200 }));
    }
    if (url.pathname === "/buy/browse/v1/item_summary/search") return new Response(JSON.stringify(responses.search ?? {}));
    if (url.pathname.startsWith("/buy/browse/v1/item/")) return new Response(JSON.stringify(responses.item ?? {}));
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  const make = () => new EbayBrowse({ environment: "production", clientId, clientSecret: "cert" }, "EBAY_FR", "183454", fetcher);
  return { browse: make(), make, calls };
}

describe("eBay Browse", () => {
  it("needs only the application keys", () => {
    expect(browseConfigFromEnv({ EBAY_CLIENT_ID: "app", EBAY_CLIENT_SECRET: "cert" })).toEqual({ environment: "sandbox", clientId: "app", clientSecret: "cert" });
    expect(browseConfigFromEnv({ EBAY_CLIENT_ID: "app" })).toBeNull();
  });

  it("searches fixed-price ungraded listings delivered to the site's country, with an application token kept between calls", async () => {
    const { browse, calls } = fakeBrowse({
      search: {
        itemSummaries: [
          {
            itemId: "v1|1|0", title: "Dracaufeu 4/102", itemWebUrl: "https://www.ebay.fr/itm/1", image: { imageUrl: "https://i.ebayimg.com/1.jpg" },
            seller: { username: "vendeur" }, price: { value: "72.50", currency: "EUR" },
            shippingOptions: [{ shippingCost: { value: "3.00", currency: "EUR" } }, { shippingCost: { value: "2.10", currency: "EUR" } }],
          },
          { itemId: "v1|2|0", title: "Dracaufeu 4/102", itemWebUrl: "https://www.ebay.fr/itm/2", price: { value: "50.00", currency: "GBP" } },
        ],
      },
    });
    const found = await browse.search({ keywords: "Dracaufeu 4", maxCents: 8000, limit: 50 });
    expect(found).toEqual([{
      itemId: "v1|1|0", title: "Dracaufeu 4/102", url: "https://www.ebay.fr/itm/1", imageUrl: "https://i.ebayimg.com/1.jpg", seller: "vendeur",
      priceCents: 7250, shippingCents: 210, currency: "EUR",
    }]);
    await browse.search({ keywords: "Dracaufeu 4", maxCents: 8000, limit: 50 });

    const token = calls.filter((c) => c.url.pathname === "/identity/v1/oauth2/token");
    expect(token).toHaveLength(1);
    expect(token[0]!.body).toContain("grant_type=client_credentials");
    const search = calls.find((c) => c.url.pathname === "/buy/browse/v1/item_summary/search")!;
    expect(search.url.searchParams.get("q")).toBe("Dracaufeu 4");
    expect(search.url.searchParams.get("category_ids")).toBe("183454");
    expect(search.url.searchParams.get("sort")).toBe("price");
    expect(search.url.searchParams.get("filter")).toBe("buyingOptions:{FIXED_PRICE},conditionIds:{4000},deliveryCountry:FR,price:[..80.00],priceCurrency:EUR");
    expect(search.headers.get("Authorization")).toBe("Bearer app-token");
    expect(search.headers.get("X-EBAY-C-MARKETPLACE-ID")).toBe("EBAY_FR");
    expect(search.headers.get("X-EBAY-C-ENDUSERCTX")).toBe("contextualLocation=country=FR");
  });

  it("reads the card condition and language on the listing", async () => {
    const { browse } = fakeBrowse({
      item: {
        conditionDescriptors: [{ name: "40001", values: [{ content: "Lightly played (Excellent)", value: "400011" }] }],
        localizedAspects: [{ name: "Langue", value: "Français" }, { name: "Jeu", value: "Pokémon TCG" }],
      },
    });
    expect(await browse.detail("v1|1|0")).toEqual({ condition: "EX", language: "fr" });
    expect(parseDetail({ conditionDescriptors: [{ name: "Card Condition", values: [{ content: "Near mint or better" }] }], localizedAspects: [{ name: "Language", value: "Japanese" }] }))
      .toEqual({ condition: "NM", language: "ja" });
    expect(parseDetail({})).toEqual({ condition: null, language: null });
  });

  it("counts free shipping and leaves an unknown postage unknown", () => {
    const base = { itemId: "1", title: "x", itemWebUrl: "https://www.ebay.fr/itm/1", price: { value: "10.00", currency: "EUR" } };
    expect(parseSummary({ ...base, shippingOptions: [{ shippingCostType: "FREE" }] }, "EUR")?.shippingCents).toBe(0);
    expect(parseSummary(base, "EUR")?.shippingCents).toBeNull();
  });

  it("says when eBay refuses the application keys", async () => {
    const { browse } = fakeBrowse({ tokenStatus: 401 });
    await expect(browse.search({ keywords: "x", maxCents: 100, limit: 10 })).rejects.toMatchObject({ code: "EBAY_BAD_CREDENTIALS" });
  });

  it("shares the application token between instances, and asks again after a refusal", async () => {
    const { make, calls } = fakeBrowse({ search: { itemSummaries: [] } });
    // Une instance par requête : un seul jeton demandé, même pour des appels simultanés.
    await Promise.all([make().search({ keywords: "a", maxCents: 100, limit: 1 }), make().search({ keywords: "b", maxCents: 100, limit: 1 })]);
    expect(calls.filter((c) => c.url.pathname === "/identity/v1/oauth2/token")).toHaveLength(1);

    const refused = fakeBrowse({ tokenStatus: 500 }, "app-refused");
    await expect(refused.browse.search({ keywords: "x", maxCents: 100, limit: 1 })).rejects.toMatchObject({ code: "EBAY_UNAVAILABLE" });
    await expect(refused.make().search({ keywords: "x", maxCents: 100, limit: 1 })).rejects.toMatchObject({ code: "EBAY_UNAVAILABLE" });
    expect(refused.calls.filter((c) => c.url.pathname === "/identity/v1/oauth2/token")).toHaveLength(2);
  });

  it("treats a network failure as eBay being unavailable", async () => {
    const browse = new EbayBrowse({ environment: "production", clientId: "app-offline", clientSecret: "cert" }, "EBAY_FR", "183454",
      (async () => { throw new TypeError("fetch failed"); }) as typeof fetch);
    await expect(browse.search({ keywords: "x", maxCents: 100, limit: 1 })).rejects.toMatchObject({ code: "EBAY_UNAVAILABLE" });
  });
});

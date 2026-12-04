import type { CardCondition } from "@dexlane/inventory";
import { DomainError } from "@dexlane/shared";
import { EBAY_HOSTS, describeErrors, type EbayEnvironment, type EbayErrorDetail } from "./api";
import { EBAY_CARD_CONDITION_DESCRIPTOR } from "./adapter";
import { DEFAULT_CATEGORY_ID, EBAY_MARKETPLACES, type EbayMarketplaceId } from "./setup";

/**
 * Lecture des annonces eBay en cours (API Browse), pour le scanner de bonnes affaires d'Achats (#128). Elle ne demande
 * qu'un jeton d'application (App ID et Cert ID), sans compte vendeur connecté. Les ventes réussies, elles, ne sont
 * exposées que par l'API Marketplace Insights, réservée aux développeurs approuvés.
 */

export interface BrowseConfig {
  environment: EbayEnvironment;
  clientId: string;
  clientSecret: string;
}

/** État d'objet « Non gradée » des cartes à collectionner (« Gradée » : 2750). */
export const EBAY_UNGRADED_CONDITION_ID = "4000";

/** Configuration d'après l'environnement : EBAY_CLIENT_ID et EBAY_CLIENT_SECRET suffisent (pas de RuName). */
export function browseConfigFromEnv(env: Record<string, string | undefined>): BrowseConfig | null {
  const clientId = env.EBAY_CLIENT_ID?.trim();
  const clientSecret = env.EBAY_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return null;
  return { environment: env.EBAY_ENV?.trim().toLowerCase() === "production" ? "production" : "sandbox", clientId, clientSecret };
}

/** Une annonce trouvée par la recherche. Les montants sont en centimes de `currency`. */
export interface MarketListing {
  itemId: string;
  title: string;
  url: string;
  imageUrl: string | null;
  seller: string | null;
  priceCents: number;
  /** Port vers le pays du site ; null : inconnu. */
  shippingCents: number | null;
  currency: string;
}

/** Ce que dit l'annonce elle-même : l'état de la carte et sa langue. */
export interface ListingDetail {
  condition: CardCondition | null;
  /** Code ISO (fr, en, ja…) ; null : non renseignée. */
  language: string | null;
}

/**
 * Descripteur 40001 (état d'une carte non gradée) ramené à l'échelle Dexlane. eBay n'a que quatre niveaux : chacun prend
 * l'état Dexlane qui lui correspond à la publication (EX pour « Excellent », GD pour « Very good », PL pour « Poor »).
 */
export const EBAY_CONDITION_FROM_DESCRIPTOR: Record<string, CardCondition> = {
  "400010": "NM",
  "400011": "EX",
  "400012": "GD",
  "400013": "PL",
};

/** Noms de la caractéristique « Langue » selon le site, et valeurs reconnues. */
const LANGUAGE_ASPECTS = new Set(["language", "langue", "sprache", "lingua", "idioma"]);
const LANGUAGES: Record<string, string> = {
  french: "fr", français: "fr", francais: "fr", französisch: "fr", francese: "fr", francés: "fr", frances: "fr",
  english: "en", anglais: "en", englisch: "en", inglese: "en", inglés: "en", ingles: "en",
  japanese: "ja", japonais: "ja", japanisch: "ja", giapponese: "ja", japonés: "ja", japones: "ja",
  german: "de", allemand: "de", deutsch: "de", tedesco: "de", alemán: "de", aleman: "de",
  italian: "it", italien: "it", italienisch: "it", italiano: "it",
  spanish: "es", espagnol: "es", spanisch: "es", spagnolo: "es", español: "es", espanol: "es",
  korean: "ko", coréen: "ko", coreen: "ko", koreanisch: "ko", coreano: "ko",
  chinese: "zh", chinois: "zh", chinesisch: "zh", cinese: "zh", chino: "zh",
};

interface BrowseItemSummary {
  itemId?: string;
  title?: string;
  itemWebUrl?: string;
  image?: { imageUrl?: string };
  seller?: { username?: string };
  price?: { value?: string; currency?: string };
  shippingOptions?: { shippingCost?: { value?: string; currency?: string }; shippingCostType?: string }[];
}

interface BrowseItem {
  conditionDescriptors?: { name?: string; values?: { content?: string; value?: string }[] }[];
  localizedAspects?: { name?: string; value?: string }[];
}

const cents = (value: string | undefined): number | null => {
  if (value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
};

export function parseSummary(item: BrowseItemSummary, currency: string): MarketListing | null {
  const price = cents(item.price?.value);
  if (!item.itemId || !item.title || !item.itemWebUrl || price === null || item.price?.currency !== currency) return null;
  // Le port le moins cher vers le pays du site ; une option en autre devise ne compte pas.
  const shipping = (item.shippingOptions ?? [])
    .filter((o) => o.shippingCost?.currency === currency || o.shippingCostType === "FREE")
    .map((o) => (o.shippingCostType === "FREE" ? 0 : cents(o.shippingCost?.value)))
    .filter((v): v is number => v !== null);
  return {
    itemId: item.itemId,
    title: item.title,
    url: item.itemWebUrl,
    imageUrl: item.image?.imageUrl ?? null,
    seller: item.seller?.username ?? null,
    priceCents: price,
    shippingCents: shipping.length ? Math.min(...shipping) : null,
    currency,
  };
}

export function parseDetail(item: BrowseItem): ListingDetail {
  const descriptor = item.conditionDescriptors?.find((d) => d.name === EBAY_CARD_CONDITION_DESCRIPTOR || /card condition|état de la carte/i.test(d.name ?? ""));
  const code = descriptor?.values?.map((v) => v.value ?? v.content).find((v) => v && EBAY_CONDITION_FROM_DESCRIPTOR[v]);
  const byLabel = (label: string | undefined): CardCondition | null => {
    if (!label) return null;
    if (/near mint|quasi neuf|comme neuf/i.test(label)) return "NM";
    if (/excellent|lightly played/i.test(label)) return "EX";
    if (/very good|moderately played|très bon/i.test(label)) return "GD";
    if (/poor|heavily played/i.test(label)) return "PL";
    return null;
  };
  const condition = code ? EBAY_CONDITION_FROM_DESCRIPTOR[code]! : byLabel(descriptor?.values?.[0]?.content);
  const aspect = item.localizedAspects?.find((a) => LANGUAGE_ASPECTS.has((a.name ?? "").trim().toLowerCase()));
  const language = aspect?.value ? (LANGUAGES[aspect.value.trim().toLowerCase()] ?? null) : null;
  return { condition, language };
}

/**
 * Jetons d'application, partagés par toutes les instances d'un même processus (une par requête) : eBay limite le nombre
 * de jetons délivrés par jour, et un jeton vaut deux heures. Une demande en cours est partagée, pas répétée.
 */
const appTokens = new Map<string, Promise<{ value: string; expiresAt: number }>>();

/** Annonces eBay en cours sur un site, par l'API Browse et un jeton d'application. */
export class EbayBrowse {
  readonly currency: string;
  private readonly hosts: { api: string };

  constructor(
    readonly config: BrowseConfig,
    readonly marketplaceId: EbayMarketplaceId = "EBAY_FR",
    readonly categoryId: string = DEFAULT_CATEGORY_ID,
    private readonly fetcher: typeof fetch = fetch,
  ) {
    this.currency = EBAY_MARKETPLACES[marketplaceId].currency;
    this.hosts = EBAY_HOSTS[config.environment];
  }

  /** Coupure réseau ou délai dépassé : eBay est injoignable, comme une réponse 5xx. */
  private async send(url: string, init: RequestInit): Promise<Response> {
    try {
      return await this.fetcher(url, init);
    } catch {
      throw new DomainError("EBAY_UNAVAILABLE", "eBay ne répond pas : réessayez plus tard");
    }
  }

  private get tokenKey(): string {
    return `${this.config.environment}:${this.config.clientId}`;
  }

  private async appToken(): Promise<string> {
    const cached = appTokens.get(this.tokenKey);
    if (cached) {
      const token = await cached.catch(() => null);
      if (token && token.expiresAt - 5 * 60_000 > Date.now()) return token.value;
      if (appTokens.get(this.tokenKey) === cached) appTokens.delete(this.tokenKey);
    }
    const pending = this.requestToken();
    appTokens.set(this.tokenKey, pending);
    // Un refus n'est pas gardé : la demande suivante réessaie.
    pending.catch(() => appTokens.get(this.tokenKey) === pending && appTokens.delete(this.tokenKey));
    return (await pending).value;
  }

  private async requestToken(): Promise<{ value: string; expiresAt: number }> {
    const basic = Buffer.from(`${this.config.clientId}:${this.config.clientSecret}`).toString("base64");
    const res = await this.send(`${this.hosts.api}/identity/v1/oauth2/token`, {
      method: "POST",
      headers: { Authorization: `Basic ${basic}`, "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({ grant_type: "client_credentials", scope: "https://api.ebay.com/oauth/api_scope" }).toString(),
      signal: AbortSignal.timeout(20_000),
    });
    const body = (await res.json().catch(() => null)) as { access_token?: string; expires_in?: number; error?: string } | null;
    if (res.ok && body?.access_token) return { value: body.access_token, expiresAt: Date.now() + (body.expires_in ?? 7200) * 1000 };
    if (res.status >= 500) throw new DomainError("EBAY_UNAVAILABLE", `eBay ne répond pas (HTTP ${res.status}) : réessayez plus tard`);
    throw new DomainError("EBAY_BAD_CREDENTIALS", "eBay refuse les identifiants de l'application : vérifiez EBAY_CLIENT_ID, EBAY_CLIENT_SECRET et EBAY_ENV");
  }

  private async get<T>(path: string): Promise<T> {
    const market = EBAY_MARKETPLACES[this.marketplaceId];
    for (let attempt = 1; ; attempt++) {
      const res = await this.send(`${this.hosts.api}${path}`, {
        headers: {
          Authorization: `Bearer ${await this.appToken()}`,
          Accept: "application/json",
          "X-EBAY-C-MARKETPLACE-ID": this.marketplaceId,
          // Le port est calculé pour une livraison dans le pays du site.
          "X-EBAY-C-ENDUSERCTX": `contextualLocation=country=${market.country}`,
          "Accept-Language": market.language,
        },
        signal: AbortSignal.timeout(20_000),
      });
      if (res.status === 401 && attempt === 1) {
        appTokens.delete(this.tokenKey);
        continue;
      }
      const body = (await res.json().catch(() => null)) as (T & { errors?: EbayErrorDetail[] }) | null;
      if (res.ok && body) return body;
      if (res.status >= 500 || res.status === 429) throw new DomainError("EBAY_UNAVAILABLE", `eBay ne répond pas (HTTP ${res.status}) : réessayez plus tard`);
      const detail = describeErrors(body?.errors ?? []) || `HTTP ${res.status}`;
      throw new DomainError("EBAY_REJECTED", `eBay : ${detail}`, { detail });
    }
  }

  /** Annonces à prix fixe, cartes non gradées, livrables dans le pays du site, au plus `maxCents` (prix seul), les moins chères d'abord. */
  async search(query: { keywords: string; maxCents: number; limit: number }): Promise<MarketListing[]> {
    const market = EBAY_MARKETPLACES[this.marketplaceId];
    const filter = [
      "buyingOptions:{FIXED_PRICE}",
      `conditionIds:{${EBAY_UNGRADED_CONDITION_ID}}`,
      `deliveryCountry:${market.country}`,
      `price:[..${(query.maxCents / 100).toFixed(2)}]`,
      `priceCurrency:${this.currency}`,
    ].join(",");
    const params = new URLSearchParams({
      q: query.keywords,
      category_ids: this.categoryId,
      filter,
      sort: "price",
      limit: String(Math.min(Math.max(query.limit, 1), 200)),
    });
    const body = await this.get<{ itemSummaries?: BrowseItemSummary[] }>(`/buy/browse/v1/item_summary/search?${params}`);
    return (body.itemSummaries ?? []).flatMap((item) => parseSummary(item, this.currency) ?? []);
  }

  async detail(itemId: string): Promise<ListingDetail> {
    return parseDetail(await this.get<BrowseItem>(`/buy/browse/v1/item/${encodeURIComponent(itemId)}`));
  }
}

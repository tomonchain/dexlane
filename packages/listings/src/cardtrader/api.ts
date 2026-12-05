import { DomainError } from "@dexlane/shared";

/*
 * Accès à l'API de CardTrader (#258). Chaque vendeur a un jeton personnel, pris dans les réglages de son compte
 * CardTrader : pas d'application à déclarer, pas de consentement à renouveler. Ce client ne fait que lire (compte,
 * extensions, fiches) et écrit les produits du vendeur (créer, modifier, retirer) ; il lit aussi ses commandes.
 *
 * Formes relevées sur l'API réelle le 5 décembre 2026 (annonce d'essai) : créer, modifier et retirer un produit
 * répondent `{ result: "ok", resource: { id, quantity, price: { cents, currency }, … } }` ; le prix s'envoie en unités
 * de la devise du compte CardTrader (9999 → 999 900 centimes) ; un refus répond 422 avec `extra.message` ; un produit
 * disparu, 404. La liste des commandes valide ses paramètres `from` (date) et `sort`.
 */

export const CARDTRADER_API = "https://api.cardtrader.com/api/v2";
/** Le jeu Pokémon chez CardTrader, et sa catégorie des cartes à l'unité. */
export const CARDTRADER_POKEMON_GAME = 5;
export const CARDTRADER_SINGLES_CATEGORY = 73;

export interface CardTraderExpansion {
  id: number;
  game_id: number;
  code: string;
  name: string;
}

/** Une fiche du catalogue de CardTrader : ce qu'on y lit pour retrouver une carte et savoir ce qu'elle accepte. */
export interface CardTraderBlueprint {
  id: number;
  name: string;
  category_id: number;
  expansion_id: number;
  fixed_properties?: { collector_number?: string | null } | null;
  editable_properties?: { name: string; possible_values?: unknown[] | null }[] | null;
  card_market_ids?: number[] | null;
  tcg_player_id?: number | null;
}

export interface CardTraderMoney {
  cents: number;
  currency: string;
}

/** Ce qu'on envoie pour créer ou modifier un produit. `price` : en unités de la devise du compte CardTrader. */
export interface CardTraderProductInput {
  price?: number;
  quantity?: number;
  /** Référence libre du vendeur : celle de l'offre. */
  user_data_field?: string;
  properties?: Record<string, string | boolean>;
}

/** Un produit tel que CardTrader le renvoie après une écriture. */
export interface CardTraderProduct {
  id: number;
  quantity: number;
  price: CardTraderMoney;
  blueprint_id?: number;
}

/** Un produit dans l'export du vendeur (`GET /products/export`). */
export interface CardTraderExportedProduct {
  id: number;
  blueprint_id: number;
  quantity: number;
  price_cents: number;
  price_currency: string;
  user_data_field?: string | null;
}

/**
 * Une commande, réduite à ce qu'on en lit. Sa forme vient de la documentation de CardTrader (aucune commande n'existait
 * sur le compte d'essai) : tout y est facultatif, et ce qui manque d'indispensable est signalé par le connecteur.
 */
export interface CardTraderOrder {
  id?: number;
  code?: string | null;
  state?: string | null;
  via_cardtrader_zero?: boolean | null;
  paid_at?: string | null;
  created_at?: string | null;
  buyer?: { username?: string | null } | null;
  order_shipping_address?: {
    name?: string | null; street?: string | null; zip?: string | null; city?: string | null; state_or_province?: string | null;
    country?: string | null; country_code?: string | null;
  } | null;
  order_shipping_method?: { tracked?: boolean | null; seller_price?: Partial<CardTraderMoney> | null } | null;
  seller_subtotal?: Partial<CardTraderMoney> | null;
  seller_fee_amount?: Partial<CardTraderMoney> | null;
  order_items?: {
    id?: number | null; product_id?: number | null; quantity?: number | null; seller_price?: Partial<CardTraderMoney> | null;
  }[] | null;
}

const ORDERS_PER_PAGE = 50;
/** Garde-fou : au plus ce nombre de pages de commandes par lecture. */
const ORDER_PAGES_MAX = 40;

export class CardTraderClient {
  /**
   * `token` donne le jeton du vendeur au moment de l'appel (il est gardé chiffré : le déchiffrer revient à qui construit
   * le client). `fetcher` : remplaçable dans les tests.
   */
  constructor(private readonly token: () => Promise<string>, private readonly fetcher: typeof fetch = fetch) {}

  private get<T>(path: string): Promise<T> {
    return this.request<T>("GET", path) as Promise<T>;
  }

  /**
   * Appel au nom du vendeur. `allowNotFound` : un 404 renvoie `undefined` (produit déjà disparu). Jamais le jeton, le
   * corps envoyé ni le corps reçu dans les journaux : la méthode, le chemin et le statut suffisent.
   */
  private async request<T>(method: string, path: string, opts: { body?: unknown; allowNotFound?: boolean } = {}): Promise<T | undefined> {
    // Hors du `try` : un compte sans jeton est une erreur à part, pas une panne de CardTrader.
    const token = await this.token();
    let res: Response;
    try {
      res = await this.fetcher(`${CARDTRADER_API}${path}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json", ...(opts.body === undefined ? {} : { "Content-Type": "application/json" }) },
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new DomainError("CARDTRADER_UNAVAILABLE", "CardTrader ne répond pas : réessayez plus tard");
    }
    if (res.status === 401 || res.status === 403) throw new DomainError("CARDTRADER_TOKEN_REFUSED", "CardTrader refuse ce jeton");
    if (res.status === 404 && opts.allowNotFound) return undefined;
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      // Page d'erreur d'un intermédiaire : seul le statut compte.
    }
    if (res.ok && body !== null) return body as T;
    console.warn(`[cardtrader] ${method} ${path.split("?")[0]} → HTTP ${res.status}`);
    // Une demande refusée (valeur que la fiche n'accepte pas, prix invalide…) : les mots de CardTrader, pour le vendeur.
    if (res.status === 422 || res.status === 400) {
      const detail = (body as { extra?: { message?: unknown } } | null)?.extra?.message;
      const text = typeof detail === "string" && detail ? detail.slice(0, 300) : `HTTP ${res.status}`;
      throw new DomainError("CARDTRADER_REJECTED", `CardTrader a refusé la demande : ${text}`, { status: res.status, detail: text });
    }
    throw new DomainError("CARDTRADER_UNAVAILABLE", res.ok
      ? "CardTrader a renvoyé une réponse illisible : réessayez plus tard"
      : `CardTrader ne répond pas (HTTP ${res.status}) : réessayez plus tard`, { status: res.status });
  }

  /** Le compte du jeton : son nom, pour l'afficher. Le reste de la réponse (secret partagé) n'est pas gardé. */
  async account(): Promise<{ name: string }> {
    const info = await this.get<{ name?: unknown }>("/info");
    if (typeof info?.name !== "string" || !info.name) throw new DomainError("CARDTRADER_UNAVAILABLE", "CardTrader a renvoyé une réponse illisible : réessayez plus tard");
    return { name: info.name };
  }

  /** Toutes les extensions Pokémon. */
  async expansions(): Promise<CardTraderExpansion[]> {
    const all = await this.get<CardTraderExpansion[]>("/expansions");
    if (!Array.isArray(all)) throw new DomainError("CARDTRADER_UNAVAILABLE", "CardTrader a renvoyé une réponse illisible : réessayez plus tard");
    return all.filter((e) => e.game_id === CARDTRADER_POKEMON_GAME && Number.isInteger(e.id) && typeof e.code === "string" && typeof e.name === "string");
  }

  /** Le produit d'une réponse d'écriture ; une réponse sans produit lisible est une panne, pas un succès. */
  private written(answer: { resource?: Partial<CardTraderProduct> | null } | undefined): CardTraderProduct {
    const r = answer?.resource;
    if (!r || !Number.isInteger(r.id) || !Number.isInteger(r.quantity) || !Number.isInteger(r.price?.cents) || typeof r.price?.currency !== "string") {
      throw new DomainError("CARDTRADER_UNAVAILABLE", "CardTrader a renvoyé une réponse illisible : réessayez plus tard");
    }
    return r as CardTraderProduct;
  }

  /** Met un produit en vente sur une fiche. `error_mode: strict` : une propriété refusée fait échouer la demande, rien n'est corrigé en silence. */
  async createProduct(blueprintId: number, input: CardTraderProductInput): Promise<CardTraderProduct> {
    return this.written(await this.request("POST", "/products", { body: { blueprint_id: blueprintId, error_mode: "strict", ...input } }));
  }

  /** Modifie un produit ; `undefined` s'il n'existe plus (vendu jusqu'au dernier, ou retiré sur CardTrader). */
  async updateProduct(productId: number, input: CardTraderProductInput): Promise<CardTraderProduct | undefined> {
    const answer = await this.request<{ resource?: Partial<CardTraderProduct> }>("PUT", `/products/${productId}`, { body: { error_mode: "strict", ...input }, allowNotFound: true });
    return answer === undefined ? undefined : this.written(answer);
  }

  /** Retire un produit ; déjà disparu, c'est fait. */
  async deleteProduct(productId: number): Promise<void> {
    await this.request("DELETE", `/products/${productId}`, { allowNotFound: true });
  }

  /** Les produits en vente du vendeur sur une fiche. */
  async products(blueprintId: number): Promise<CardTraderExportedProduct[]> {
    const all = await this.get<CardTraderExportedProduct[]>(`/products/export?blueprint_id=${blueprintId}`);
    if (!Array.isArray(all)) throw new DomainError("CARDTRADER_UNAVAILABLE", "CardTrader a renvoyé une réponse illisible : réessayez plus tard");
    return all.filter((p) => Number.isInteger(p.id));
  }

  /** Les commandes reçues comme vendeur depuis une date, les plus récentes d'abord. */
  async orders(from: Date): Promise<CardTraderOrder[]> {
    const out: CardTraderOrder[] = [];
    for (let page = 1; page <= ORDER_PAGES_MAX; page++) {
      const batch = await this.get<CardTraderOrder[]>(`/orders?order_as=seller&sort=date.desc&from=${from.toISOString().slice(0, 10)}&page=${page}&limit=${ORDERS_PER_PAGE}`);
      if (!Array.isArray(batch)) throw new DomainError("CARDTRADER_UNAVAILABLE", "CardTrader a renvoyé une réponse illisible : réessayez plus tard");
      out.push(...batch);
      if (batch.length < ORDERS_PER_PAGE) break;
    }
    return out;
  }

  /** Les fiches des cartes à l'unité d'une extension (sans ses produits scellés ni ses accessoires). */
  async blueprints(expansionId: number): Promise<CardTraderBlueprint[]> {
    const all = await this.get<CardTraderBlueprint[]>(`/blueprints/export?expansion_id=${expansionId}`);
    if (!Array.isArray(all)) throw new DomainError("CARDTRADER_UNAVAILABLE", "CardTrader a renvoyé une réponse illisible : réessayez plus tard");
    return all.filter((b) => b.category_id === CARDTRADER_SINGLES_CATEGORY && Number.isInteger(b.id) && typeof b.name === "string");
  }
}

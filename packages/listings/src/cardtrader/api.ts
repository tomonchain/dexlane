import { DomainError } from "@dexlane/shared";

/*
 * Accès à l'API de CardTrader (#258). Chaque vendeur a un jeton personnel, pris dans les réglages de son compte
 * CardTrader : pas d'application à déclarer, pas de consentement à renouveler. Ce client ne fait que lire (compte,
 * extensions, fiches) ; l'écriture des annonces viendra avec la publication.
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

export class CardTraderClient {
  /**
   * `token` donne le jeton du vendeur au moment de l'appel (il est gardé chiffré : le déchiffrer revient à qui construit
   * le client). `fetcher` : remplaçable dans les tests.
   */
  constructor(private readonly token: () => Promise<string>, private readonly fetcher: typeof fetch = fetch) {}

  private async get<T>(path: string): Promise<T> {
    // Hors du `try` : un compte sans jeton est une erreur à part, pas une panne de CardTrader.
    const token = await this.token();
    let res: Response;
    try {
      res = await this.fetcher(`${CARDTRADER_API}${path}`, {
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new DomainError("CARDTRADER_UNAVAILABLE", "CardTrader ne répond pas : réessayez plus tard");
    }
    if (res.status === 401 || res.status === 403) throw new DomainError("CARDTRADER_TOKEN_REFUSED", "CardTrader refuse ce jeton");
    if (!res.ok) {
      // Jamais le jeton ni le corps reçu dans les journaux : le chemin et le statut suffisent.
      console.warn(`[cardtrader] GET ${path.split("?")[0]} → HTTP ${res.status}`);
      throw new DomainError("CARDTRADER_UNAVAILABLE", `CardTrader ne répond pas (HTTP ${res.status}) : réessayez plus tard`, { status: res.status });
    }
    try {
      return (await res.json()) as T;
    } catch {
      throw new DomainError("CARDTRADER_UNAVAILABLE", "CardTrader a renvoyé une réponse illisible : réessayez plus tard");
    }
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

  /** Les fiches des cartes à l'unité d'une extension (sans ses produits scellés ni ses accessoires). */
  async blueprints(expansionId: number): Promise<CardTraderBlueprint[]> {
    const all = await this.get<CardTraderBlueprint[]>(`/blueprints/export?expansion_id=${expansionId}`);
    if (!Array.isArray(all)) throw new DomainError("CARDTRADER_UNAVAILABLE", "CardTrader a renvoyé une réponse illisible : réessayez plus tard");
    return all.filter((b) => b.category_id === CARDTRADER_SINGLES_CATEGORY && Number.isInteger(b.id) && typeof b.name === "string");
  }
}

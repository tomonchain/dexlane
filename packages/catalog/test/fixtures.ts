import { readFileSync } from "node:fs";
import type { TcgdexCard, TcgdexClient, TcgdexSet } from "../src";

const dir = new URL("./fixtures/", import.meta.url);
export const fixture = <T>(name: string): T => JSON.parse(readFileSync(new URL(name, dir), "utf8")) as T;
/**
 * Les cotes enregistrées datent de leur capture (mi-novembre 2026). Au-delà de 14 jours, une cote est jugée périmée et
 * la carte n'a plus de prix : les dates des cotes sont donc avancées d'autant de jours qu'il en est passé depuis, une
 * fois pour toute l'exécution. Les écarts entre elles, et la déduplication qui repose dessus, ne changent pas.
 */
const CAPTURED = Date.UTC(2026, 10, 16);
const SHIFT_MS = Math.max(0, Math.floor((Date.now() - CAPTURED) / 86_400_000)) * 86_400_000;
function freshen(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(freshen);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, k === "updated" && typeof v === "string" ? new Date(new Date(v).getTime() + SHIFT_MS).toISOString() : freshen(v)]));
  }
  return value;
}
export const card = (id: string): TcgdexCard => {
  // Toutes les cotes (de la carte et de chaque variante) ; la date de mise à jour de la carte elle-même ne bouge pas.
  const { updated, ...rest } = fixture<TcgdexCard & { updated?: string }>(`card-fr-${id}.json`);
  return { ...(freshen(rest) as TcgdexCard), ...(updated === undefined ? {} : { updated }) } as TcgdexCard;
};

/** Client TCGdex hors ligne, alimenté par les réponses réelles enregistrées dans fixtures/. */
export function fakeClient(cards: TcgdexCard[], overrides: Partial<TcgdexClient> = {}): TcgdexClient {
  const byId = new Map(cards.map((c) => [c.id, c]));
  return {
    listSets: async () => [],
    getSet: async (_lang, setId) => {
      const real = fixture<TcgdexSet>("set-fr-swsh3.json");
      const inSet = cards.filter((c) => c.set.id === setId);
      const first = inSet[0]?.set;
      return {
        ...(setId === real.id ? real : { id: setId, name: first?.name ?? setId, cardCount: first?.cardCount }),
        cards: inSet.map((c) => ({ id: c.id, localId: c.localId, name: c.name })),
      };
    },
    getCard: async (_lang, id) => structuredClone(byId.get(id)) ?? null,
    listSeries: async () => [],
    getSerie: async () => null,
    ...overrides,
  };
}

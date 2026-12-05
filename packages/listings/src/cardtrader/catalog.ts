import { withTx, type Db } from "@dexlane/db";
import type { CardTraderBlueprint, CardTraderClient } from "./api";

/*
 * Correspondance entre les cartes du stock et le catalogue de CardTrader (#258). Vendre une carte sur CardTrader,
 * c'est créer un produit sur sa fiche (« blueprint ») : il faut donc la retrouver. Une fiche porte l'identifiant
 * Cardmarket et l'identifiant TCGplayer de la carte, que le catalogue de Dexlane garde aussi : c'est par eux qu'on
 * la reconnaît, sans rien deviner. Le numéro de carte ne sert qu'à défaut, dans une extension reconnue sans doute.
 *
 * Les fiches se lisent extension par extension (un appel chacune) et se gardent en commun : on ne lit que les
 * extensions dont un stock a besoin, quelques-unes par passage.
 */

/** Les extensions sont relues une fois par jour, les fiches d'une extension une fois par semaine. */
const EXPANSIONS_MAX_AGE_HOURS = 24;
const BLUEPRINTS_MAX_AGE_DAYS = 7;
/** Extensions lues par passage : la demande reste courte, l'interface relance tant qu'il en reste. */
const EXPANSIONS_PER_PASS = 5;
/** Cartes sans fiche renvoyées dans le détail ; leur nombre total est toujours donné. */
const UNMATCHED_SHOWN = 50;

/**
 * Le code d'une langue de carte chez CardTrader : celui du catalogue, sauf le japonais (« jp »), le coréen (« kr ») et
 * le portugais, qui n'y a qu'un code. Comparé sans tenir compte de la casse (« zh-TW »).
 */
export function cardTraderLanguage(language: string): string {
  const lower = language.toLowerCase();
  if (lower === "ja") return "jp";
  if (lower === "ko") return "kr";
  if (lower.startsWith("zh-")) return lower;
  return lower.slice(0, 2);
}

const values = (blueprint: CardTraderBlueprint, property: string): unknown[] =>
  blueprint.editable_properties?.find((p) => p.name === property)?.possible_values ?? [];

/** Ce qu'on garde d'une fiche. */
export function blueprintRow(blueprint: CardTraderBlueprint) {
  const number = blueprint.fixed_properties?.collector_number;
  return {
    id: blueprint.id,
    name: blueprint.name,
    // « 136/189 » → « 136 » : le dénominateur n'identifie pas la carte.
    collector_number: typeof number === "string" && number.trim() ? number.split("/")[0]!.trim() : null,
    cardmarket_ids: (blueprint.card_market_ids ?? []).filter((id) => Number.isInteger(id)),
    tcgplayer_id: Number.isInteger(blueprint.tcg_player_id) ? blueprint.tcg_player_id! : null,
    languages: values(blueprint, "pokemon_language").filter((v): v is string => typeof v === "string"),
    conditions: values(blueprint, "condition").filter((v): v is string => typeof v === "string"),
    reverse: values(blueprint, "pokemon_reverse").includes(true),
    first_edition: values(blueprint, "first_edition").includes(true),
  };
}

/** Relit la liste des extensions Pokémon si elle date ; renvoie leur nombre. */
export async function syncCardTraderExpansions(sql: Db, client: CardTraderClient, opts: { force?: boolean } = {}): Promise<number> {
  const [state] = await sql<{ n: number; fresh: boolean }[]>`
    select count(*)::int as n, coalesce(max(synced_at) > now() - make_interval(hours => ${EXPANSIONS_MAX_AGE_HOURS}), false) as fresh
      from cardtrader_expansions`;
  if (!opts.force && state!.n > 0 && state!.fresh) return state!.n;
  const expansions = await client.expansions();
  if (expansions.length === 0) return state!.n;
  await sql`
    insert into cardtrader_expansions (id, code, name)
    select r.id, r.code, r.name from jsonb_to_recordset(${sql.json(expansions.map(({ id, code, name }) => ({ id, code, name })))}) as r(id int, code text, name text)
    on conflict (id) do update set code = excluded.code, name = excluded.name, synced_at = now()`;
  return expansions.length;
}

/** Relit les fiches d'une extension : celles qui n'y sont plus sont retirées. */
export async function syncCardTraderBlueprints(sql: Db, client: CardTraderClient, expansionId: number): Promise<number> {
  const rows = (await client.blueprints(expansionId)).map(blueprintRow);
  await withTx(sql, async (tx) => {
    await tx`delete from cardtrader_blueprints where expansion_id = ${expansionId} and not (id = any(${rows.map((r) => r.id)}::int[]))`;
    if (rows.length > 0) {
      await tx`
        insert into cardtrader_blueprints (id, expansion_id, name, collector_number, cardmarket_ids, tcgplayer_id, languages, conditions, reverse, first_edition)
        select r.id, ${expansionId}, r.name, r.collector_number, r.cardmarket_ids, r.tcgplayer_id, r.languages, r.conditions, r.reverse, r.first_edition
          from jsonb_to_recordset(${tx.json(rows)}) as r(
            id int, name text, collector_number text, cardmarket_ids int[], tcgplayer_id int, languages text[], conditions text[],
            reverse boolean, first_edition boolean)
        on conflict (id) do update set
          expansion_id = excluded.expansion_id, name = excluded.name, collector_number = excluded.collector_number,
          cardmarket_ids = excluded.cardmarket_ids, tcgplayer_id = excluded.tcgplayer_id, languages = excluded.languages,
          conditions = excluded.conditions, reverse = excluded.reverse, first_edition = excluded.first_edition`;
    }
    await tx`update cardtrader_expansions set blueprints_synced_at = now() where id = ${expansionId}`;
  });
  return rows.length;
}

/**
 * Les extensions CardTrader où chercher les cartes d'une série du catalogue. `trusted` : reconnue par son abréviation
 * officielle ou par son nom anglais exact, assez sûr pour y retrouver une carte par son seul numéro ; l'identifiant de
 * la série (« sv2a ») ne sert qu'à savoir quelles fiches lire.
 */
const setExpansions = (sql: Db, setIds: string[]) => sql<{ setId: string; expansionId: number; trusted: boolean; stale: boolean }[]>`
  select s.id as set_id, e.id as expansion_id,
         bool_or(lower(e.code) = lower(s.abbreviation) or (s.language = 'en' and lower(e.name) = lower(s.name))) as trusted,
         (e.blueprints_synced_at is null or e.blueprints_synced_at < now() - make_interval(days => ${BLUEPRINTS_MAX_AGE_DAYS})) as stale
    from catalog_sets s
    join cardtrader_expansions e
      on lower(e.code) = lower(s.abbreviation) or lower(e.code) = lower(s.id) or (s.language = 'en' and lower(e.name) = lower(s.name))
   where s.id = any(${setIds})
   group by s.id, e.id
   order by e.id`;

/** Pourquoi une carte n'a pas de fiche : extension inconnue de CardTrader, carte absente de l'extension, ou langue que la fiche n'accepte pas. */
export type CardTraderMismatch = "NO_EXPANSION" | "NO_BLUEPRINT" | "LANGUAGE";

export interface CardTraderCoverage {
  /** Cartes différentes du stock vendable (une par carte et par langue, quels que soient l'état et la quantité). */
  cards: number;
  /** Celles dont la fiche CardTrader est trouvée. */
  matched: number;
  /** Extensions dont les fiches restent à lire : relancer tant qu'il en reste. */
  pending: number;
  unmatchedCount: number;
  /** Les premières cartes sans fiche, avec la raison. */
  unmatched: { variantId: string; name: string; setName: string | null; number: string; language: string; reason: CardTraderMismatch }[];
}

/**
 * Où en est le stock vendable face au catalogue de CardTrader : lit au passage les fiches des extensions qui manquent
 * (quelques-unes par appel), puis compte les cartes dont la fiche est trouvée.
 */
export async function cardTraderCoverage(sql: Db, client: CardTraderClient, opts: { maxExpansions?: number } = {}): Promise<CardTraderCoverage> {
  await syncCardTraderExpansions(sql, client);
  const cards = await sql<{
    variantId: string; name: string; setId: string; setName: string | null; number: string; numberNormalized: string; language: string;
    cardmarketId: number | null; tcgplayerId: number | null;
  }[]>`
    select distinct v.id as variant_id, c.name, c.set_id, s.name as set_name, c.local_number as number, c.number_normalized, c.language,
           v.cardmarket_product_id as cardmarket_id, v.tcgplayer_product_id as tcgplayer_id
      from offers o
      join card_variants v on v.id = o.variant_id
      join catalog_cards c on c.id = v.catalog_card_id
      left join catalog_sets s on s.id = c.set_id and s.language = c.language
     where o.kind = 'CARD'
       and exists (select 1 from stock_items si where si.offer_id = o.id and si.lifecycle = 'ACTIVE' and si.on_hand > 0)
     order by c.name, v.id`;
  if (cards.length === 0) return { cards: 0, matched: 0, pending: 0, unmatchedCount: 0, unmatched: [] };

  const setIds = [...new Set(cards.map((c) => c.setId))];
  let expansions = await setExpansions(sql, setIds);
  const stale = [...new Set(expansions.filter((e) => e.stale).map((e) => e.expansionId))];
  const now = stale.slice(0, opts.maxExpansions ?? EXPANSIONS_PER_PASS);
  for (const id of now) await syncCardTraderBlueprints(sql, client, id);
  if (now.length > 0) expansions = await setExpansions(sql, setIds);
  const pendingSets = new Set(expansions.filter((e) => e.stale).map((e) => e.setId));

  // Par identifiant d'abord, où que soit la fiche ; puis par numéro, seulement dans une extension reconnue sans doute
  // et si une seule fiche y porte ce numéro.
  const trusted = expansions.filter((e) => e.trusted && !e.stale);
  const found = await sql<{ variantId: string; languages: string[] }[]>`
    select q.variant_id, b.languages
      from jsonb_to_recordset(${sql.json(cards.map((c) => ({
        variant_id: c.variantId, cardmarket_id: c.cardmarketId, tcgplayer_id: c.tcgplayerId, number: c.numberNormalized,
        expansions: trusted.filter((e) => e.setId === c.setId).map((e) => e.expansionId),
      })))}) as q(variant_id uuid, cardmarket_id int, tcgplayer_id int, number text, expansions int[])
      join lateral (
        select coalesce(
          (select min(b.id) from cardtrader_blueprints b where q.cardmarket_id is not null and b.cardmarket_ids @> array[q.cardmarket_id]),
          (select min(b.id) from cardtrader_blueprints b where q.tcgplayer_id is not null and b.tcgplayer_id = q.tcgplayer_id),
          (select case when count(*) = 1 then min(b.id) end from cardtrader_blueprints b
            where b.expansion_id = any(q.expansions) and b.number_normalized = q.number)
        ) as id
      ) m on m.id is not null
      join cardtrader_blueprints b on b.id = m.id`;
  const blueprintOf = new Map(found.map((f) => [f.variantId, f.languages.map((l) => l.toLowerCase())]));
  const withExpansion = new Set(expansions.map((e) => e.setId));

  let matched = 0;
  const unmatched: CardTraderCoverage["unmatched"] = [];
  for (const card of cards) {
    const languages = blueprintOf.get(card.variantId);
    if (languages?.includes(cardTraderLanguage(card.language))) {
      matched++;
      continue;
    }
    // Les fiches de sa série ne sont pas encore toutes lues : on ne conclut pas.
    if (!languages && pendingSets.has(card.setId)) continue;
    const reason: CardTraderMismatch = languages ? "LANGUAGE" : withExpansion.has(card.setId) ? "NO_BLUEPRINT" : "NO_EXPANSION";
    unmatched.push({ variantId: card.variantId, name: card.name, setName: card.setName, number: card.number, language: card.language, reason });
  }
  return {
    cards: cards.length, matched, pending: Math.max(0, stale.length - now.length),
    unmatchedCount: unmatched.length, unmatched: unmatched.slice(0, UNMATCHED_SHOWN),
  };
}

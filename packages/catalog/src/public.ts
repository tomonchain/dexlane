/**
 * Le catalogue tel que le site public le montre : séries, cartes, variantes et cotes, pour une langue.
 *
 * Seules les tables communes (catalogue et cotes du marché) sont lues : jamais le stock, les ventes ni rien qui
 * appartienne à un compte. La connexion du serveur n'étant pas cloisonnée, ces requêtes ne doivent pas joindre une
 * table de compte (`stock_items`, `offers`…) : elles additionneraient les données de tous les vendeurs.
 */
import type { Db } from "@dexlane/db";
import { currencyDecimals, type PriceSourceId } from "@dexlane/shared";

/** « Écarlate et Violet — 151 » → « ecarlate-et-violet-151 ». */
export function slugify(s: string): string {
  return s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Segment d'adresse d'une série : son identifiant, puis son nom (« sv03.5-151 », « swsh3-tenebres-embrasees »). */
export const setSlug = (s: { id: string; name: string }) => [s.id.toLowerCase(), slugify(s.name)].filter(Boolean).join("-");
/** Segment d'adresse d'une carte dans sa série : son numéro, puis son nom (« 4-dracaufeu »). */
export const cardSlug = (c: { localNumber: string; name: string }) =>
  [encodeURIComponent(c.localNumber.toLowerCase()), slugify(c.name)].filter(Boolean).join("-");

/**
 * Identifiants possibles au début d'un segment d'adresse : tous ses préfixes coupés à un tiret, du plus long au plus
 * court. Un identifiant peut contenir un tiret (« P-A ») : on garde le plus long qui existe.
 */
export function slugPrefixes(segment: string): string[] {
  let decoded = segment.toLowerCase();
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // segment déjà décodé et contenant un « % » : pris tel quel
  }
  const parts = decoded.split("-");
  return parts.map((_, i) => parts.slice(0, parts.length - i).join("-")).filter(Boolean);
}

export interface PublicSet {
  id: string;
  name: string;
  serieId: string | null;
  serieName: string | null;
  /** AAAA-MM-JJ. */
  releaseDate: string | null;
  cardCountOfficial: number | null;
  cardCountTotal: number | null;
  logoUrl: string | null;
  symbolUrl: string | null;
  /** Code d'extension usuel (« EB03 »). */
  code: string;
  /** Cartes de la série dans le catalogue. */
  cards: number;
  /** Cartes qui ont une cote. */
  pricedCards: number;
  /** Dernière mise à jour des cartes ou des cotes. */
  updatedAt: Date | null;
}

/** Une source de cotes et la façon de la lire dans la devise du marché servi (#247). */
export interface PublicQuoteSource {
  source: PriceSourceId;
  /** Devise des cotes de la source : l'euro pour Cardmarket, le dollar pour TCGplayer. */
  sourceCurrency: string;
  /** Unités de la devise du marché pour une unité de celle de la source ; 1 sans conversion. */
  rate: number;
  /** Jour du taux (« 2026-12-04 ») ; null sans conversion. */
  rateDay: string | null;
}

/**
 * Le marché pour lequel les cotes publiques sont servies (#247) : sa devise, la source de son pays (TCGplayer aux
 * États-Unis, Cardmarket ailleurs) et, quand la source est TCGplayer, Cardmarket en relais pour une carte qu'elle ne
 * cote pas. Les pages publiques n'ont pas de compte : c'est l'appelant qui dit pour quel pays il affiche.
 */
export interface PublicMarket {
  country: string;
  /** Devise de tous les montants servis (`trendCents`, `fromCents`, historique). */
  currency: string;
  source: PublicQuoteSource;
  fallback: PublicQuoteSource | null;
}

/** Le marché d'avant #247, servi quand rien n'est demandé : la tendance Cardmarket, en euros. */
export const DEFAULT_PUBLIC_MARKET: PublicMarket = {
  country: "FR", currency: "EUR", source: { source: "cardmarket", sourceCurrency: "EUR", rate: 1, rateDay: null }, fallback: null,
};

/** Ce qui se lit de chaque source : la tendance des annonces de Cardmarket, le prix du marché de TCGplayer. */
const QUOTE_TYPE: Record<PriceSourceId, string> = { cardmarket: "LISTED_TREND", tcgplayer: "MARKET" };
const sourcesOf = (market: PublicMarket): PublicQuoteSource[] => (market.fallback ? [market.source, market.fallback] : [market.source]);
/** Multiplie une cote de la source pour l'écrire en unités mineures de la devise du marché (le yen n'a pas de centimes). */
const factorOf = (q: PublicQuoteSource, market: PublicMarket) => q.rate * 10 ** (currencyDecimals(market.currency) - currencyDecimals(q.sourceCurrency));
/** Les relevés `ps` d'une source. */
const quotesOf = (sql: Db, q: PublicQuoteSource) => sql`ps.quote_type = ${QUOTE_TYPE[q.source]} and ps.currency = ${q.sourceCurrency}`;
/** Les relevés `ps` de l'une des sources du marché. */
const anyQuote = (sql: Db, market: PublicMarket) =>
  sourcesOf(market).map((q) => sql`(${quotesOf(sql, q)})`).reduce((a, b) => sql`${a} or ${b}`);

/**
 * Les séries de Pokémon TCG Pocket (bloc `tcgp` de TCGdex) : des cartes numériques, sans cote ni vente possible. Elles
 * n'ont pas leur place dans les pages de cotes (#304). Alias `s` pour la série.
 */
const physicalSet = (sql: Db) => sql`s.serie_id is distinct from 'tcgp'`;

/**
 * La variante `v` est montrée. À la sortie d'une série, TCGdex ne documente souvent pas encore ses variantes : il n'en
 * donne qu'une provisoire (identifiant « generated ») ou des drapeaux, d'où une variante sans identifiant TCGdex, marquée
 * incomplète, avec la cote de la carte en général, parfois celle d'un autre produit. Dès que la carte a une variante
 * documentée, la provisoire n'est plus montrée ni lue : elle reste en base, du stock pouvant la référencer (#304).
 */
const shownVariant = (sql: Db) => sql`
  not (v.incomplete and v.tcgdex_variant_id is null and exists (
    select 1 from card_variants d where d.catalog_card_id = v.catalog_card_id and not (d.incomplete and d.tcgdex_variant_id is null)))`;

/** La dernière cote de la variante `v`, dans la devise du marché : celle de sa source, sinon celle du relais. */
function latestCents(sql: Db, market: PublicMarket) {
  const one = (q: PublicQuoteSource) => sql`
    (select round(ps.amount_cents * ${factorOf(q, market)}::numeric)::int from price_snapshots ps
      where ps.variant_id = v.id and ${quotesOf(sql, q)} order by ps.observed_at desc limit 1)`;
  return sourcesOf(market).map(one).reduce((a, b) => sql`coalesce(${a}, ${b})`);
}

/** La plus basse des dernières cotes des variantes de la carte `c` (« à partir de »). */
const fromCents = (sql: Db, market: PublicMarket) => sql`
  (select min(${latestCents(sql, market)})::int from card_variants v where v.catalog_card_id = c.id and ${shownVariant(sql)})`;

export interface PublicPrice {
  /** La cote, en unités mineures de la devise du marché : tendance Cardmarket ou prix du marché TCGplayer. */
  trendCents: number;
  /** La source de cette cote (#247). */
  source: PriceSourceId;
  observedAt: Date;
  /** La source ne distingue pas cette variante d'une autre : la cote peut être celle de la carte en général. */
  ambiguous: boolean;
}

export interface PublicSetCard {
  localNumber: string;
  name: string;
  rarity: string | null;
  imageUrl: string | null;
  /** « Pokémon », « Dresseur » ou « Énergie » (dans la langue du catalogue), null si TCGdex ne la donne pas. */
  category: string | null;
  types: string[] | null;
  /** Numéro(s) du Pokédex national ; null pour un Dresseur, une Énergie, ou une série pas encore reprise. */
  dexIds: number[] | null;
  /** La plus basse des cotes des variantes (« à partir de »), null sans cote. */
  fromCents: number | null;
}

export interface PublicVariant {
  finish: string;
  edition: string;
  subtype: string;
  stamp: string;
  price: PublicPrice | null;
  /** Cotes tendance des 180 derniers jours, la plus ancienne d'abord. */
  history: { day: string; cents: number }[];
}

/** Une carte d'une autre page : voisine dans la série, même Pokémon ou même illustrateur. */
export interface PublicCardLink {
  setId: string;
  setName: string;
  setReleaseDate: string | null;
  setCardCountOfficial: number | null;
  localNumber: string;
  name: string;
  imageUrl: string | null;
  /** La plus basse des cotes des variantes, null sans cote. */
  fromCents: number | null;
}

export interface PublicCard {
  localNumber: string;
  name: string;
  rarity: string | null;
  category: string | null;
  imageUrl: string | null;
  /** Numéro(s) du Pokédex national ; null pour un Dresseur, une Énergie, ou une série pas encore reprise. */
  dexIds: number[] | null;
  illustrator: string | null;
  hp: number | null;
  types: string[] | null;
  stage: string | null;
  set: PublicSet;
  variants: PublicVariant[];
  /** Cartes voisines dans la numérotation de la série, pour la navigation. */
  previous: PublicCardLink | null;
  next: PublicCardLink | null;
  /** Le même Pokémon dans d'autres séries (par numéro de Pokédex), ou, sans numéro, la même carte ailleurs (par nom). */
  related: PublicCardLink[];
  relatedBy: "pokedex" | "name";
  /** D'autres cartes du même illustrateur. */
  sameIllustrator: PublicCardLink[];
}

/** Colonnes d'un lien vers une carte (alias `c` pour la carte, `s` pour sa série). */
const linkColumns = (sql: Db, market: PublicMarket) => sql`
  c.set_id, s.name as set_name, s.release_date::text as set_release_date, s.card_count_official as set_card_count_official,
  c.local_number, c.name, c.image_url,
  ${fromCents(sql, market)} as from_cents`;

/** Tri par numéro imprimé : 2 avant 10, puis les numéros à lettres (« TG01 »). */
const numberOrder = (sql: Db) => sql`nullif(left(regexp_replace(c.local_number, '\\D', '', 'g'), 9), '')::int nulls last, c.local_number`;

function setsQuery(sql: Db, language: string, market: PublicMarket, setId?: string) {
  return sql<PublicSet[]>`
    select s.id, s.name, s.serie_id, s.serie_name, s.release_date::text as release_date,
           s.card_count_official, s.card_count_total, s.logo_url, s.symbol_url,
           set_code(s.id, s.language, s.code_override, s.abbreviation) as code,
           count(c.id)::int as cards,
           count(c.id) filter (where exists (
             select 1 from card_variants v join price_snapshots ps on ps.variant_id = v.id
              where v.catalog_card_id = c.id and ${shownVariant(sql)} and (${anyQuote(sql, market)})))::int as priced_cards,
           greatest(max(c.synced_at), s.synced_at) as updated_at
      from catalog_sets s
      join catalog_cards c on c.set_id = s.id and c.language = s.language
     where s.language = ${language} and ${physicalSet(sql)} ${setId === undefined ? sql`` : sql`and s.id = ${setId}`}
     group by s.id, s.language
     order by s.release_date desc nulls last, s.name`;
}

/** Séries qui ont au moins une carte dans le catalogue, les plus récentes d'abord. */
export function listPublicSets(sql: Db, language: string, market: PublicMarket = DEFAULT_PUBLIC_MARKET): Promise<PublicSet[]> {
  return setsQuery(sql, language, market);
}

/** La série désignée par un segment d'adresse (« sv03.5-151 »), avec ses cartes dans l'ordre de la numérotation. */
export async function getPublicSet(sql: Db, language: string, segment: string, market: PublicMarket = DEFAULT_PUBLIC_MARKET): Promise<{ set: PublicSet; cards: PublicSetCard[] } | null> {
  const [found] = await sql<{ id: string }[]>`
    select s.id from catalog_sets s
     where s.language = ${language} and lower(s.id) = any(${slugPrefixes(segment)}) and ${physicalSet(sql)}
     order by length(id) desc limit 1`;
  if (!found) return null;
  const [set] = await setsQuery(sql, language, market, found.id);
  if (!set) return null;
  const cards = await sql<PublicSetCard[]>`
    select c.local_number, c.name, c.rarity, c.image_url, c.category, c.types, c.dex_ids, ${fromCents(sql, market)} as from_cents
      from catalog_cards c
     where c.set_id = ${set.id} and c.language = ${language}
     order by ${numberOrder(sql)}`;
  return { set, cards };
}

/** La carte désignée par sa série et un segment d'adresse (« 4-dracaufeu »), avec ses variantes et leurs cotes. */
export async function getPublicCard(sql: Db, language: string, setSegment: string, cardSegment: string, market: PublicMarket = DEFAULT_PUBLIC_MARKET): Promise<PublicCard | null> {
  const found = await getPublicSet(sql, language, setSegment, market);
  if (!found) return null;
  const prefixes = slugPrefixes(cardSegment);
  const [card] = await sql<(Omit<PublicCard, "set" | "variants" | "previous" | "next" | "related" | "relatedBy" | "sameIllustrator"> & { id: string })[]>`
    select c.id, c.local_number, c.name, c.rarity, c.category, c.image_url, c.dex_ids, c.illustrator, c.hp, c.types, c.stage
      from catalog_cards c
     where c.set_id = ${found.set.id} and c.language = ${language} and lower(c.local_number) = any(${prefixes})
     order by length(c.local_number) desc limit 1`;
  if (!card) return null;

  // La cote d'une variante et son historique viennent de la même source : celle du marché, sinon son relais.
  const price = (q: PublicQuoteSource) => sql`
    (select jsonb_build_object('trendCents', round(ps.amount_cents * ${factorOf(q, market)}::numeric)::int, 'source', ${q.source}::text,
                               'observedAt', ps.observed_at, 'ambiguous', ps.variant_ambiguous)
       from price_snapshots ps
      where ps.variant_id = v.id and ${quotesOf(sql, q)}
      order by ps.observed_at desc limit 1)`;
  const history = (q: PublicQuoteSource) => sql`
    (select jsonb_agg(jsonb_build_object('day', d.day, 'cents', d.cents) order by d.day)
       from (select ps.observed_at::date::text as day,
                    round((array_agg(ps.amount_cents order by ps.observed_at desc))[1] * ${factorOf(q, market)}::numeric)::int as cents
               from price_snapshots ps
              where ps.variant_id = v.id and ${quotesOf(sql, q)} and ps.observed_at > now() - interval '180 days'
              group by 1) d)`;
  const variants = await sql<(Omit<PublicVariant, "price"> & { price: (Omit<PublicPrice, "observedAt"> & { observedAt: string }) | null })[]>`
    select v.finish, v.edition, v.subtype, v.stamp,
           ${sourcesOf(market).map(price).reduce((a, b) => sql`coalesce(${a}, ${b})`)} as price,
           coalesce(${sourcesOf(market).map(history).reduce((a, b) => sql`${a}, ${b}`)}, '[]'::jsonb) as history
      from card_variants v
     where v.catalog_card_id = ${card.id} and ${shownVariant(sql)}
     order by v.finish, v.edition, v.subtype, v.stamp`;

  const index = found.cards.findIndex((c) => c.localNumber === card.localNumber);
  const neighbour = (i: number): PublicCardLink | null => {
    const c = found.cards[i];
    if (!c) return null;
    return {
      setId: found.set.id, setName: found.set.name, setReleaseDate: found.set.releaseDate, setCardCountOfficial: found.set.cardCountOfficial,
      localNumber: c.localNumber, name: c.name, imageUrl: c.imageUrl, fromCents: c.fromCents,
    };
  };

  // Le même Pokémon : un numéro de Pokédex en commun (une carte à deux Pokémon les retrouve tous les deux). Sans numéro
  // (Dresseur, Énergie), la carte du même nom dans d'autres séries. Les plus récentes d'abord.
  const relatedBy = card.dexIds?.length ? "pokedex" : "name";
  const related = await sql<PublicCardLink[]>`
    select ${linkColumns(sql, market)}
      from catalog_cards c
      join catalog_sets s on s.id = c.set_id and s.language = c.language
     where c.language = ${language} and c.id <> ${card.id} and ${physicalSet(sql)}
       and ${relatedBy === "pokedex" ? sql`c.dex_ids && ${card.dexIds}::int[]` : sql`lower(c.name) = lower(${card.name})`}
     order by s.release_date desc nulls last, c.set_id, c.local_number
     limit 12`;
  const sameIllustrator = card.illustrator
    ? await sql<PublicCardLink[]>`
        select ${linkColumns(sql, market)}
          from catalog_cards c
          join catalog_sets s on s.id = c.set_id and s.language = c.language
         where c.language = ${language} and c.id <> ${card.id} and ${physicalSet(sql)} and c.illustrator = ${card.illustrator}
         order by s.release_date desc nulls last, c.set_id, c.local_number
         limit 6`
    : [];

  const { id: _id, ...rest } = card;
  return {
    ...rest,
    set: found.set,
    variants: variants.map((v) => ({ ...v, price: v.price ? { ...v.price, observedAt: new Date(v.price.observedAt) } : null })),
    previous: index > 0 ? neighbour(index - 1) : null,
    next: index >= 0 ? neighbour(index + 1) : null,
    related,
    relatedBy,
    sameIllustrator,
  };
}

/** Un Pokémon du catalogue public, par son numéro de Pokédex national (#328). */
export interface PublicPokedexEntry {
  dexId: number;
  /** Ses cartes, toutes séries physiques confondues ; une carte à deux Pokémon compte pour les deux. */
  cards: number;
  /** Celles qui ont une cote. */
  pricedCards: number;
  /** Image de sa carte la plus récente qui en a une. */
  imageUrl: string | null;
}

/** Une carte de la page d'un Pokémon : un lien vers sa fiche, avec sa rareté. */
export type PublicPokemonCard = PublicCardLink & { rarity: string | null };

/** Les Pokémon qui ont au moins une carte dans le catalogue, par numéro de Pokédex croissant (#328). */
export function listPublicPokedex(sql: Db, language: string, market: PublicMarket = DEFAULT_PUBLIC_MARKET): Promise<PublicPokedexEntry[]> {
  return sql<PublicPokedexEntry[]>`
    select d.dex_id, count(*)::int as cards,
           count(*) filter (where exists (
             select 1 from card_variants v join price_snapshots ps on ps.variant_id = v.id
              where v.catalog_card_id = c.id and ${shownVariant(sql)} and (${anyQuote(sql, market)})))::int as priced_cards,
           (array_agg(c.image_url order by s.release_date desc nulls last, c.set_id desc, c.local_number) filter (where c.image_url is not null))[1] as image_url
      from catalog_cards c
      join catalog_sets s on s.id = c.set_id and s.language = c.language
     cross join lateral unnest(c.dex_ids) as d(dex_id)
     where c.language = ${language} and ${physicalSet(sql)}
     group by d.dex_id
     order by d.dex_id`;
}

/** Toutes les cartes d'un Pokémon, par son numéro de Pokédex, les plus récentes d'abord ; null s'il n'en a aucune (#328). */
export async function getPublicPokemon(sql: Db, language: string, dexId: number, market: PublicMarket = DEFAULT_PUBLIC_MARKET): Promise<{ dexId: number; cards: PublicPokemonCard[] } | null> {
  const cards = await sql<PublicPokemonCard[]>`
    select ${linkColumns(sql, market)}, c.rarity
      from catalog_cards c
      join catalog_sets s on s.id = c.set_id and s.language = c.language
     where c.language = ${language} and ${physicalSet(sql)} and c.dex_ids @> array[${dexId}]::int[]
     order by s.release_date desc nulls last, c.set_id, ${numberOrder(sql)}`;
  return cards.length ? { dexId, cards } : null;
}

/**
 * Pages de cartes à proposer aux moteurs : celles qui ont une cote (les autres n'apportent rien de plus que la série), avec
 * l'image de la carte pour un plan du site avec images (#326).
 */
export function listPublicCardsForSitemap(sql: Db, language: string, market: PublicMarket = DEFAULT_PUBLIC_MARKET): Promise<{ setId: string; setName: string; localNumber: string; name: string; imageUrl: string | null; updatedAt: Date }[]> {
  return sql`
    select c.set_id, s.name as set_name, c.local_number, c.name, c.image_url,
           greatest(c.synced_at, (select max(ps.observed_at) from card_variants v join price_snapshots ps on ps.variant_id = v.id
                                   where v.catalog_card_id = c.id and ${shownVariant(sql)} and (${anyQuote(sql, market)}))) as updated_at
      from catalog_cards c
      join catalog_sets s on s.id = c.set_id and s.language = c.language
     where c.language = ${language} and ${physicalSet(sql)}
       and exists (select 1 from card_variants v join price_snapshots ps on ps.variant_id = v.id
                    where v.catalog_card_id = c.id and ${shownVariant(sql)} and (${anyQuote(sql, market)}))
     order by s.release_date desc nulls last, c.set_id, ${numberOrder(sql)}`;
}

/** Une variante classée (#336) : la carte, sa variante, sa cote à la date du classement et au début de la fenêtre. */
export interface PublicRankedCard {
  setId: string;
  setName: string;
  setReleaseDate: string | null;
  setCardCountOfficial: number | null;
  localNumber: string;
  name: string;
  rarity: string | null;
  imageUrl: string | null;
  dexIds: number[] | null;
  finish: string;
  edition: string;
  subtype: string;
  stamp: string;
  /** La cote à la date du classement, dans la devise du marché. */
  cents: number;
  /** Le jour de ce relevé. */
  observedAt: Date;
  /** La cote au début de la fenêtre ; null sans relevé assez proche de cette date. */
  previousCents: number | null;
  source: PriceSourceId;
}

export interface PublicRankings {
  asOf: Date;
  windowDays: number;
  /** Les variantes les plus chères à la date du classement. */
  mostValuable: PublicRankedCard[];
  /** Les plus fortes hausses de cote sur la fenêtre, puis les plus fortes baisses. */
  risers: PublicRankedCard[];
  fallers: PublicRankedCard[];
}

export interface PublicRankingsOptions {
  /** Date du classement ; maintenant par défaut. */
  asOf?: Date;
  /** Fenêtre des hausses et des baisses, en jours. */
  windowDays?: number;
  /** Nombre de cartes de chaque liste de hausses et de baisses, et de la liste des plus chères. */
  movers?: number;
  valuable?: number;
  /** Hausses et baisses : cote minimale aux deux dates, en unités mineures de la devise du marché. */
  minCents?: number;
  /** Hausses et baisses : âge minimal de la série à la date du classement (cotes instables à la sortie, #304). */
  minSetAgeDays?: number;
  /** Une cote relevée plus tôt que ce nombre de jours avant la date voulue n'est pas lue. */
  staleDays?: number;
}

/**
 * Les cartes classées par cote à une date (#336) : les plus chères, et les plus fortes hausses et baisses de cote sur une
 * fenêtre. Ce sont des cotes (prix du marché), pas des volumes de ventes. Une variante dont la source ne distingue pas
 * l'impression porte la cote de la carte : une carte n'apparaît qu'une fois par cote. Les variantes à tampon (Staff,
 * championnats…), à la cote rare et peu fiable, ne sont pas classées (#338).
 */
export async function getPublicRankings(sql: Db, language: string, market: PublicMarket = DEFAULT_PUBLIC_MARKET, opts: PublicRankingsOptions = {}): Promise<PublicRankings> {
  const asOf = opts.asOf ?? new Date();
  const windowDays = opts.windowDays ?? 30;
  const movers = opts.movers ?? 20;
  const valuable = opts.valuable ?? 10;
  const minCents = opts.minCents ?? 2000;
  const minSetAgeDays = opts.minSetAgeDays ?? 120;
  const staleDays = opts.staleDays ?? 21;
  const since = new Date(asOf.getTime() - windowDays * 86_400_000);

  // Pour chaque source du marché, dans l'ordre : la dernière cote avant la date, puis celle d'avant le début de la fenêtre.
  const branch = (q: PublicQuoteSource, priority: number) => {
    const at = (date: Date) => sql`
      (select round(ps.amount_cents * ${factorOf(q, market)}::numeric)::int from price_snapshots ps
        where ps.variant_id = v.id and ${quotesOf(sql, q)}
          and ps.observed_at <= ${date} and ps.observed_at > ${date}::timestamptz - make_interval(days => ${staleDays})
        order by ps.observed_at desc limit 1)`;
    return sql`
      select ${priority} as priority, ${q.source}::text as source, p.cents, p.observed_at, ${at(since)} as previous_cents
        from (select round(ps.amount_cents * ${factorOf(q, market)}::numeric)::int as cents, ps.observed_at from price_snapshots ps
               where ps.variant_id = v.id and ${quotesOf(sql, q)}
                 and ps.observed_at <= ${asOf} and ps.observed_at > ${asOf}::timestamptz - make_interval(days => ${staleDays})
               order by ps.observed_at desc limit 1) p`;
  };
  const branches = sourcesOf(market).map((q, i) => branch(q, i)).reduce((a, b) => sql`${a} union all ${b}`);

  const rows = await sql<(PublicRankedCard & { ratio: number | null; young: boolean })[]>`
    with priced as (
      select distinct on (c.id, p.cents)
             c.set_id, s.name as set_name, s.release_date::text as set_release_date, s.card_count_official as set_card_count_official,
             c.local_number, c.name, c.rarity, c.image_url, c.dex_ids,
             v.finish, v.edition, v.subtype, v.stamp, p.cents, p.observed_at, p.previous_cents, p.source,
             s.release_date is null or s.release_date > ${asOf}::date - ${minSetAgeDays}::int as young
        from catalog_cards c
        join catalog_sets s on s.id = c.set_id and s.language = c.language
        join card_variants v on v.catalog_card_id = c.id
       cross join lateral (select * from (${branches}) x order by x.priority limit 1) p
       where c.language = ${language} and ${physicalSet(sql)} and ${shownVariant(sql)} and p.cents > 0 and v.stamp = ''
       order by c.id, p.cents, v.finish, v.edition, v.subtype, v.stamp
    ),
    -- Une cote que la source donne au centime près à plusieurs cartes d'une série est celle d'un produit commun, pas la
    -- leur (#338) : aucune de ces cartes n'est classée sur cette cote.
    shared as (select set_id, cents from priced group by set_id, cents having count(distinct local_number) > 1),
    ranked as (
      select p.*, case when p.previous_cents > 0 then p.cents::numeric / p.previous_cents end as ratio from priced p
       where not exists (select 1 from shared x where x.set_id = p.set_id and x.cents = p.cents)
    )
    (select *, 'valuable' as list from ranked order by cents desc, set_id, local_number limit ${valuable})
    union all
    (select *, 'riser' as list from ranked
      where not young and cents >= ${minCents} and previous_cents >= ${minCents} and ratio > 1
      order by ratio desc, cents desc limit ${movers})
    union all
    (select *, 'faller' as list from ranked
      where not young and cents >= ${minCents} and previous_cents >= ${minCents} and ratio < 1
      order by ratio asc, cents desc limit ${movers})`;

  const pick = (list: string) =>
    rows.filter((r) => (r as unknown as { list: string }).list === list).map(({ ratio: _r, young: _y, list: _l, ...card }: typeof rows[number] & { list?: string }) => ({
      ...card, observedAt: new Date(card.observedAt),
    }));
  return { asOf, windowDays, mostValuable: pick("valuable"), risers: pick("riser"), fallers: pick("faller") };
}

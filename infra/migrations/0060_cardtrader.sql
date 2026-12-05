-- Catalogue de CardTrader (#258) : pour y vendre une carte, il faut l'identifiant de sa fiche (« blueprint »). On garde
-- ici, en commun pour toute l'installation, ses extensions Pokémon et les fiches des extensions dont un compte a eu
-- besoin. Rien d'un vendeur : le jeton de son compte est dans `channel_accounts`, chiffré.

create table cardtrader_expansions (
  id                   integer primary key,
  code                 text not null,
  name                 text not null,
  synced_at            timestamptz not null default now(),
  -- Dernière lecture des fiches de l'extension ; null : jamais lues.
  blueprints_synced_at timestamptz
);
create index cardtrader_expansions_code_idx on cardtrader_expansions (lower(code));
create index cardtrader_expansions_name_idx on cardtrader_expansions (lower(name));

create table cardtrader_blueprints (
  id               integer primary key,
  expansion_id     integer not null references cardtrader_expansions (id) on delete cascade,
  name             text not null,
  -- Numéro imprimé, sans le dénominateur (« 136 » pour « 136/189 »).
  collector_number text,
  -- Comparaison avec `catalog_cards.number_normalized` : même règle (« 001 » → « 1 », « TG05 » → « tg5 »).
  number_normalized text generated always as (
    regexp_replace(lower(regexp_replace(collector_number, '\s', '', 'g')), '(^|[a-z-])0+([0-9])', '\1\2', 'g')
  ) stored,
  cardmarket_ids   integer[] not null default '{}',
  tcgplayer_id     integer,
  -- Ce que la fiche accepte à la vente : langues, états, et si elle existe en reverse ou en première édition.
  languages        text[] not null default '{}',
  conditions       text[] not null default '{}',
  reverse          boolean not null default false,
  first_edition    boolean not null default false
);
create index cardtrader_blueprints_cardmarket_idx on cardtrader_blueprints using gin (cardmarket_ids);
create index cardtrader_blueprints_tcgplayer_idx on cardtrader_blueprints (tcgplayer_id) where tcgplayer_id is not null;
create index cardtrader_blueprints_number_idx on cardtrader_blueprints (expansion_id, number_normalized);

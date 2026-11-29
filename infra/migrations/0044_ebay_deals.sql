-- Achats : scanner de bonnes affaires eBay sur les cartes suivies (#128, fonctionnalité en test).
--
-- Pour une carte suivie, les annonces eBay à prix fixe sont relevées et comparées au prix auquel la carte se vend dans
-- l'état de l'annonce (cote × coefficient d'état des règles de prix). Une annonce au moins N % sous ce seuil, port
-- compris, est une affaire.

-- Réglages propres à une carte suivie : N % (sinon celui d'Achats), état minimum (sinon tous), dernier relevé eBay.
alter table watched_cards
  add column ebay_discount_percent integer check (ebay_discount_percent between 1 and 90),
  add column ebay_min_condition    text check (ebay_min_condition in ('MT', 'NM', 'EX', 'GD', 'LP', 'PL', 'PO')),
  add column ebay_checked_at       timestamptz;

-- Les annonces eBay vues au dernier relevé d'une carte suivie, sous le prix le plus haut qui puisse être une affaire.
-- L'état et la langue sont lus une fois sur l'annonce et gardés ; le prix, le seuil et l'écart sont recalculés à chaque
-- relevé. Une annonce absente du relevé suivant (terminée, ou repassée au-dessus) est retirée.
create table ebay_listings (
  account_id       uuid not null default current_account_id(),
  watched_id       uuid not null references watched_cards (id) on delete cascade,
  item_id          text not null,
  title            text not null,
  url              text not null,
  image_url        text,
  seller           text,
  price_cents      integer not null check (price_cents >= 0),
  -- Port vers le pays du site eBay ; null : inconnu (l'annonce n'est alors jamais une affaire).
  shipping_cents   integer check (shipping_cents is null or shipping_cents >= 0),
  currency         text not null,
  -- État lu sur l'annonce (descripteur 40001, ramené à l'échelle Dexlane) ; null : non renseigné par le vendeur.
  condition        text check (condition in ('MT', 'NM', 'EX', 'GD', 'LP', 'PL', 'PO')),
  -- Langue de la carte d'après l'annonce (code ISO) ; null : non renseignée.
  language         text,
  detail_read      boolean not null default false,
  -- Seuil de l'état de l'annonce et écart, au dernier relevé ; null sans état connu.
  threshold_cents  integer,
  discount_percent integer,
  is_deal          boolean not null default false,
  first_seen_at    timestamptz not null default now(),
  last_seen_at     timestamptz not null default now(),
  -- Notification envoyée pour cette affaire (une seule fois).
  notified_at      timestamptz,
  primary key (account_id, watched_id, item_id)
);
create index ebay_listings_deals_idx on ebay_listings (account_id, is_deal) where is_deal;

alter table ebay_listings enable row level security;
create policy account_isolation on ebay_listings
  using (account_id = nullif(current_setting('app.account_id', true), '')::uuid)
  with check (account_id = nullif(current_setting('app.account_id', true), '')::uuid);

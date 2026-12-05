-- Produits créés chez CardTrader par un compte (#258). Une commande CardTrader désigne la carte vendue par l'identifiant
-- du produit, et cet identifiant change quand l'annonce est recréée (stock revenu après épuisement) : chaque produit créé
-- est donc gardé avec la référence de son offre et son dernier prix envoyé, pour retrouver la carte d'une commande.
create table cardtrader_products (
  account_id   uuid not null default current_account_id(),
  product_id   bigint not null,
  offer_sku    text not null,
  blueprint_id integer not null,
  price_cents  integer not null,
  created_at   timestamptz not null default now(),
  primary key (account_id, product_id)
);
alter table cardtrader_products enable row level security;
create policy account_isolation on cardtrader_products
  using (account_id = nullif(current_setting('app.account_id', true), '')::uuid)
  with check (account_id = nullif(current_setting('app.account_id', true), '')::uuid);

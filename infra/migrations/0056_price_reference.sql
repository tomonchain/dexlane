-- Prix de référence hors zone euro (#220).

-- Taux de change du jour, publiés par la Banque centrale européenne : unités de la devise pour un euro. Communs à
-- l'installation, relevés une fois par jour ; le dernier taux connu sert tant qu'un nouveau n'est pas publié.
create table exchange_rates (
  day      date not null,
  currency char(3) not null,
  per_eur  numeric(18, 8) not null check (per_eur > 0),
  primary key (day, currency)
);

-- Source des cotes d'un compte : Cardmarket (euro) ou TCGplayer (dollar). Null : celle de son pays.
alter table accounts add column price_source text check (price_source in ('cardmarket', 'tcgplayer'));

-- D'où vient le prix suggéré d'une offre, et le jour du taux quand la cote a été convertie dans la devise du compte.
alter table offers
  add column reference_source text check (reference_source in ('cardmarket', 'tcgplayer')),
  add column reference_rate_day date;

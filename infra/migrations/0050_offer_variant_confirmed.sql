-- Variante confirmée par le vendeur (#164) : une carte d'une série récente a souvent une variante « à confirmer »
-- (TCGdex n'en publie pas encore les finitions). Le vendeur, carte en main, la confirme pour son offre ; le catalogue
-- commun n'est pas touché. Tant que la variante reste incomplète au catalogue, c'est cette date qui lève le blocage.
alter table offers add column variant_confirmed_at timestamptz;

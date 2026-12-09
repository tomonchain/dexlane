-- Séries peu cotées (#316) : la cote Cardmarket de la carte n'était lue que pour une carte à une seule variante, et une
-- carte importée sans cote n'était jamais relue. Les séries dont moins de 90 % des cartes ont une cote sont reprises une
-- fois par l'import de nuit (tâche horaire du catalogue), avec la nouvelle lecture. Pokémon TCG Pocket (bloc `tcgp`,
-- cartes numériques, sans cote) n'est pas concerné.
update catalog_sets s
   set details_synced_at = null, import_attempted_at = null
 where s.serie_id is distinct from 'tcgp'
   and exists (select 1 from catalog_cards c where c.set_id = s.id and c.language = s.language)
   and (select count(*) filter (where exists (
                 select 1 from card_variants v join price_snapshots ps on ps.variant_id = v.id where v.catalog_card_id = c.id))
          from catalog_cards c where c.set_id = s.id and c.language = s.language)
       < 0.9 * (select count(*) from catalog_cards c where c.set_id = s.id and c.language = s.language);

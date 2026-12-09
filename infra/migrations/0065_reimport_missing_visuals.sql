-- Visuels manquants (#319) : une série sans logo ou symbole, ou dont une carte n'a pas d'image dans la langue, est
-- reprise une fois par l'import (tâche horaire du catalogue), qui comble désormais avec le visuel anglais de la même
-- série ou carte. Pokémon TCG Pocket (bloc `tcgp`) n'est pas concerné.
update catalog_sets s
   set details_synced_at = null, import_attempted_at = null
 where s.serie_id is distinct from 'tcgp'
   and s.language <> 'en'
   and exists (select 1 from catalog_cards c where c.set_id = s.id and c.language = s.language)
   and (s.logo_url is null or s.symbol_url is null
        or exists (select 1 from catalog_cards c where c.set_id = s.id and c.language = s.language and c.image_url is null));

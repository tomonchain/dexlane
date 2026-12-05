-- La tâche quotidienne au matin de chaque compte (#234). Jusqu'ici, elle tournait une fois par jour à heure fixe
-- (04:17 UTC) pour tous les comptes : tôt le matin à Paris, mais la veille au soir à New York. Elle passe désormais
-- chaque heure et ne traite que les comptes dont la journée a commencé et qu'elle n'a pas encore traités ce jour-là.

-- Le jour, dans le fuseau du compte, du dernier passage de la tâche quotidienne pour lui. Vide : jamais passée.
alter table accounts add column daily_run_on date;

-- Les comptes déjà là : le jour, chez eux, du dernier passage noté. La tâche ne repasse ainsi pas une seconde fois
-- le jour de la mise à jour, et ne saute aucun jour.
update accounts a
   set daily_run_on = (last.started_at at time zone coalesce(
         (select p.timezone
            from auth_users u left join user_preferences p on p.account_id = a.id and p.user_id = u.id
           where u."accountId" = a.id::text
           order by u."createdAt", u.id limit 1),
         'Europe/Paris'))::date
  from (select max(started_at) as started_at from cron_runs where task = 'daily') last
 where last.started_at is not null;

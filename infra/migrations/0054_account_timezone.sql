-- Fuseau horaire du compte (#218). Jusqu'ici, les journées de la boutique étaient celles de Paris : planification des
-- mises en ligne, activité par jour, jour de la semaine des ventes, dates affichées. Le fuseau existait par utilisateur
-- (statistiques, e-mails) ; celui du propriétaire du compte devient celui de la boutique.

-- Vide : l'utilisateur n'a pas encore de fuseau. L'application le renseigne à sa première ouverture avec celui de
-- l'appareil ; d'ici là, c'est l'heure de Paris.
alter table user_preferences alter column timezone drop not null, alter column timezone drop default;

-- Les utilisateurs déjà inscrits restent à l'heure de Paris : rien ne change pour eux tant qu'ils ne choisissent pas un
-- autre fuseau dans leur compte.
insert into user_preferences (account_id, user_id, timezone)
select a.id, u.id, 'Europe/Paris'
  from auth_users u join accounts a on a.id::text = u."accountId"
on conflict (account_id, user_id) do update set timezone = coalesce(user_preferences.timezone, excluded.timezone);

-- Le fuseau du compte en cours : celui de son propriétaire (le premier utilisateur inscrit), sinon celui de Paris.
-- Les requêtes d'un compte n'ont pas accès aux utilisateurs (migration 0033) : la fonction s'exécute avec les droits de
-- son propriétaire et ne rend que ce fuseau.
create function account_timezone() returns text language sql stable security definer set search_path = public, pg_temp
  as $$
    select coalesce(
      (select (select p.timezone from user_preferences p where p.account_id = current_account_id() and p.user_id = u.id)
         from auth_users u where u."accountId" = current_account_id()::text
        order by u."createdAt", u.id limit 1),
      'Europe/Paris') $$;

-- Elle ne sert qu'aux requêtes faites pour un compte (et au rôle de connexion, qui en est propriétaire).
revoke execute on function account_timezone() from public;
grant execute on function account_timezone() to dexlane_tenant;

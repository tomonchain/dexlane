-- Le forfait d'un compte est tenu par l'édition (#140) : le cœur ne lit plus accounts.plan ni accounts.plan_changed_at,
-- marquées obsolètes par la migration 0048. Elles partent (#144).
alter table accounts
  drop column plan,
  drop column plan_changed_at;

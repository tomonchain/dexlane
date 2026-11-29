-- Passages des tâches planifiées (/cron/daily, /cron/catalog) : quand, combien de temps, réussi ou non (#54). La
-- surveillance (/health/tasks) s'en sert pour dire qu'une tâche est en retard ou en échec. Pas une donnée de compte.
create table cron_runs (
  id          bigint generated always as identity primary key,
  task        text not null,
  started_at  timestamptz not null,
  finished_at timestamptz not null default now(),
  ok          boolean not null,
  -- Résumé du passage (comptes traités, erreurs), sans donnée personnelle.
  detail      jsonb
);
create index cron_runs_task_idx on cron_runs (task, finished_at desc);
revoke all on cron_runs from dexlane_tenant;

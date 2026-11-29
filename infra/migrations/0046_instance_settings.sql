-- Réglages de l'installation (#132), modifiables par l'administrateur sans redéployer : bandeau d'annonce, accès
-- anticipé ouvert à tous ou aux nouveaux comptes. Une seule ligne, commune à tous les comptes : ils la lisent (le
-- bandeau, l'accès anticipé), seul le serveur l'écrit.
create table instance_settings (
  singleton  boolean primary key default true check (singleton),
  settings   jsonb not null default '{}',
  updated_at timestamptz not null default now(),
  -- Qui l'a changée en dernier : « admin:<adresse> », ou le serveur.
  updated_by text
);
revoke insert, update, delete on instance_settings from dexlane_tenant;
grant select on instance_settings to dexlane_tenant;

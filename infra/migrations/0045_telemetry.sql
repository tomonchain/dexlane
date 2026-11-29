-- Télémétrie anonyme de l'installation (#131) : un identifiant tiré une fois, et le dernier envoi du rapport quotidien.
-- Une seule ligne. Pas une donnée de compte : les comptes n'y ont pas accès.
create table telemetry_state (
  singleton    boolean primary key default true check (singleton),
  instance_id  uuid not null default gen_random_uuid(),
  last_sent_at timestamptz,
  -- Issue du dernier essai : 'sent', ou la raison d'un échec (HTTP 503, injoignable…).
  last_status  text,
  last_try_at  timestamptz
);
revoke all on telemetry_state from dexlane_tenant;

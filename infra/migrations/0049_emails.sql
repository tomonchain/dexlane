-- Notifications par e-mail (#156) : file d'envoi et journal, préférences par catégorie, consentements, adresses qui ne
-- reçoivent plus, appareils connus, changement d'adresse, suppression différée du compte, exports de données.

-- ───────────────────────── File d'envoi et journal ─────────────────────────

-- Chaque e-mail est une ligne : mis en file, envoyé par la tâche de la file (chaque minute), avec ses nouvelles
-- tentatives. La même ligne garde la trace de l'envoi. Un même événement n'envoie jamais deux fois le même e-mail au
-- même destinataire : unicité sur (modèle, clé de déduplication, destinataire).
create table email_log (
  id          uuid primary key default gen_random_uuid(),
  -- Vide pour un e-mail hors compte (demande au support envoyée à l'équipe).
  account_id  uuid default current_account_id(),
  -- Destinataire : un utilisateur (son adresse est relue à l'envoi), ou une adresse figée (ancienne adresse, invitation).
  user_id     text,
  to_address  text,
  recipient   text not null,
  template    text not null,
  category    text not null,
  dedup_key   text not null,
  -- Les variables du modèle, sans secret.
  payload     jsonb not null default '{}',
  -- Les liens d'action à jeton ; effacés dès que l'e-mail est parti ou abandonné.
  secret      jsonb,
  -- 0 : passe avant les autres (sécurité) ; 1 : normal.
  priority    smallint not null default 1,
  status      text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'failed', 'cancelled', 'suppressed')),
  attempts    integer not null default 0,
  send_after  timestamptz not null default now(),
  -- Identifiant de l'e-mail chez le service d'envoi (Resend).
  provider_id text,
  sent_at     timestamptz,
  -- Dernière erreur, ou raison d'un e-mail non envoyé (préférence, adresse invalide).
  error       text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (template, dedup_key, recipient)
);
create index email_log_due_idx on email_log (send_after, priority) where status in ('queued', 'sending');
create index email_log_recipient_sent_idx on email_log (recipient, sent_at) where status = 'sent';
create index email_log_provider_idx on email_log (provider_id) where provider_id is not null;

-- ───────────────────────── Préférences et consentements ─────────────────────────

-- Préférences de chaque utilisateur, par catégorie désactivable : { "operations": false, ... }. Une catégorie absente
-- garde sa valeur par défaut. Les catégories obligatoires n'y figurent pas.
create table email_preferences (
  account_id uuid not null default current_account_id(),
  user_id    text not null,
  categories jsonb not null default '{}',
  updated_at timestamptz not null default now(),
  primary key (account_id, user_id)
);

-- Preuve des consentements (lettre d'information) : chaque accord ou retrait, avec la date, le texte exact de la case et
-- sa source. En ajout seul.
create table email_consents (
  id         uuid primary key default gen_random_uuid(),
  account_id uuid not null default current_account_id(),
  user_id    text not null,
  category   text not null,
  granted    boolean not null,
  text       text not null,
  source     text not null check (source in ('signup', 'settings', 'unsubscribe', 'complaint')),
  created_at timestamptz not null default now()
);
create index email_consents_user_idx on email_consents (user_id, category, created_at);

-- Adresses qui ne reçoivent plus rien : rebond définitif signalé par le service d'envoi. Commune à l'installation (le
-- service signale une adresse, pas un compte) ; effacée avec le compte, ou quand l'utilisateur dit l'avoir corrigée.
create table email_suppressions (
  address    text primary key,
  reason     text not null check (reason in ('bounce')),
  detail     text,
  created_at timestamptz not null default now()
);
revoke all on email_suppressions from dexlane_tenant;

-- L'ancien interrupteur du récap (migration 0039) devient la catégorie « Démarrage et récaps ».
insert into email_preferences (account_id, user_id, categories)
select account_id, user_id, '{"product": false}'::jsonb from user_preferences where not recap_email
on conflict do nothing;

-- ───────────────────────── Sécurité du compte ─────────────────────────

-- Navigateurs déjà vus pour chaque utilisateur (cookie d'appareil, gardé haché) : une connexion depuis un autre prévient
-- l'utilisateur.
create table known_devices (
  account_id    uuid not null default current_account_id(),
  user_id       text not null,
  device_hash   text not null,
  first_seen_at timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  primary key (account_id, user_id, device_hash)
);

-- Changement d'adresse : confirmé depuis la nouvelle adresse (24 h), bloqué depuis l'ancienne (7 jours). Jetons hachés.
create table email_change_requests (
  id                 uuid primary key default gen_random_uuid(),
  account_id         uuid not null default current_account_id(),
  user_id            text not null,
  old_email          text not null,
  new_email          text not null,
  confirm_token_hash text not null unique,
  block_token_hash   text not null unique,
  confirm_expires_at timestamptz not null,
  block_expires_at   timestamptz not null,
  created_at         timestamptz not null default now(),
  confirmed_at       timestamptz,
  blocked_at         timestamptz,
  cancelled_at       timestamptz
);
create index email_change_requests_user_idx on email_change_requests (user_id, created_at);

-- ───────────────────────── Données du compte ─────────────────────────

-- Suppression demandée : le compte est effacé à la date prévue, sauf annulation d'ici là.
create table account_deletions (
  account_id    uuid primary key default current_account_id(),
  requested_by  text not null,
  requested_at  timestamptz not null default now(),
  scheduled_for timestamptz not null
);

-- Exports des données demandés : préparés par la tâche de la file, téléchargeables connecté pendant 7 jours.
create table data_exports (
  id           uuid primary key default gen_random_uuid(),
  account_id   uuid not null default current_account_id(),
  requested_by text not null,
  status       text not null default 'pending' check (status in ('pending', 'ready', 'failed')),
  -- Le fichier JSON compressé (gzip).
  content      bytea,
  size_bytes   integer,
  created_at   timestamptz not null default now(),
  ready_at     timestamptz,
  expires_at   timestamptz
);
create index data_exports_pending_idx on data_exports (created_at) where status = 'pending';

-- ───────────────────────── Événements qui préviennent ─────────────────────────

-- Connexion eBay perdue : depuis quand, et pourquoi (expired, revoked, refused). Remis à zéro à la reconnexion.
alter table channel_accounts add column broken_at timestamptz, add column broken_cause text;

-- Publications planifiées en échec déjà signalées par e-mail (récapitulatif, au plus un toutes les 6 heures).
alter table scheduled_publications add column failure_notified_at timestamptz;
-- Les échecs passés ne partent pas d'un coup au déploiement : seuls les suivants sont signalés.
update scheduled_publications set failure_notified_at = now() where status = 'FAILED';
create index scheduled_publications_failed_unnotified_idx on scheduled_publications (done_at) where status = 'FAILED' and failure_notified_at is null;

-- ───────────────────────── Cloisonnement ─────────────────────────

do $$
declare
  t text;
  cond constant text := 'nullif(current_setting(''app.account_id'', true), '''')::uuid';
begin
  foreach t in array array[
    'email_log', 'email_preferences', 'email_consents', 'known_devices', 'email_change_requests', 'account_deletions', 'data_exports'
  ] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy account_isolation on %I using (account_id = %s) with check (account_id = %s)', t, cond, cond);
  end loop;
end $$;

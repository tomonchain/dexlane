-- Envoi transmis au canal (#311) : au dépôt confirmé dans Dexlane, la commande est marquée expédiée sur la marketplace
-- (eBay), avec transporteur et numéro de suivi. `channel_notified_at` : fait ; sinon la synchronisation horaire
-- retente, et `channel_notify_error` garde le dernier refus du canal pour l'afficher sur la vente.
alter table shipments
  add column channel_notified_at timestamptz,
  add column channel_notify_attempts integer not null default 0,
  add column channel_notify_error text;

-- Les envois déposés avant cette version : le vendeur les a marqués expédiés lui-même sur le canal. Ceux des sept
-- derniers jours sont transmis (une commande déjà expédiée sur le canal est reconnue et laissée telle quelle).
update shipments set channel_notified_at = handover_confirmed_at
 where handover_confirmed_at is not null and handover_confirmed_at < now() - interval '7 days';

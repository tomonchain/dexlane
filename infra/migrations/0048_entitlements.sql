-- Limites fournies par l'édition (#140) : le cœur ne connaît plus de forfaits.

-- Un pack garde ses propres conditions : des cartes et des scans en plus. Les packs déjà ajoutés valaient 500 scans.
alter table quota_packs add column scans integer not null default 500 check (scans >= 0);

-- Le forfait d'un compte appartient désormais à l'édition, qui reprend ces valeurs dans ses tables. La colonne n'est
-- plus lue par le cœur ; elle sera retirée une fois reprise.
comment on column accounts.plan is 'Plus lue par le cœur (#140) : le forfait est tenu par l''édition. À retirer.';
comment on column accounts.plan_changed_at is 'Plus lue par le cœur (#140). À retirer.';

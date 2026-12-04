-- Pays et devise du compte (#219). Jusqu'ici, tous les montants étaient des euros et le vendeur était en France. Chaque
-- compte a maintenant son pays et sa devise : ses prix, ses coûts et ses ventes directes sont dans cette devise, et
-- l'application l'écrit partout (écrans, e-mails, notifications, annonces). Les colonnes `…_cents` gardent leur nom :
-- elles portent des unités mineures de la devise du compte (centimes d'euro, cents de dollar, yens).
-- Les comptes existants restent en France et en euros.
alter table accounts
  add column country  char(2) not null default 'FR',
  add column currency char(3) not null default 'EUR';

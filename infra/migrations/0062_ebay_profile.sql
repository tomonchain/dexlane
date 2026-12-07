-- Profil public du compte vendeur connecté à un canal (#283) : ce que la marketplace montre de lui (pseudo, boutique et
-- son logo, évaluations, ancienneté), relu une fois par jour et à la demande pour l'afficher dans Canaux de vente.
-- Rien de privé : ni adresse, ni e-mail, ni téléphone, ni nom de contact ; d'un compte professionnel, sa raison sociale.
alter table channel_accounts add column profile jsonb, add column profile_fetched_at timestamptz;

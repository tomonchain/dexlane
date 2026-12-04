-- Langue de chaque utilisateur (#217). Jusqu'ici, la langue choisie n'était connue que de l'appareil (cookie) : le
-- serveur écrivait tous les e-mails en français. Elle appartient à la personne, pas à la boutique : elle la suit d'un
-- appareil à l'autre et d'une équipe à l'autre. Vide tant que l'utilisateur ne s'est pas reconnecté depuis cette
-- version : l'application la renseigne alors avec la langue de l'appareil, et les e-mails restent en français d'ici là.
alter table auth_users add column locale text;

-- Langue d'un e-mail adressé à une adresse figée (invitation, changement d'adresse) : celle de la personne qui le
-- déclenche. Vide : la langue de l'utilisateur destinataire, relue à l'envoi.
alter table email_log add column locale text;

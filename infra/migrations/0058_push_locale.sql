-- Langues de l'interface (#225) : la langue d'un appareil abonné aux notifications n'est plus limitée au français et à
-- l'anglais. L'API la valide (`INTERFACE_LOCALES`) ; une langue ajoutée ne demande plus de migration.
alter table push_subscriptions drop constraint if exists push_subscriptions_locale_check;

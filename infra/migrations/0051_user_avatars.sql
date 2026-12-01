-- Photo de profil (#189) : elle appartient à la personne (l'utilisateur), pas à la boutique. Elle la suit quand elle
-- rejoint ou quitte une équipe, et part avec son utilisateur. Comme pour les photos, le fichier vit dans le stockage ;
-- la base n'en garde que la référence. La colonne « image » de BetterAuth n'est pas utilisée : un utilisateur peut y
-- écrire n'importe quelle adresse par l'API de BetterAuth.
create table user_avatars (
  user_id      text primary key references auth_users (id) on delete cascade,
  storage_key  text not null unique,
  url          text not null,
  content_type text not null check (content_type in ('image/jpeg', 'image/png', 'image/webp')),
  byte_size    integer not null check (byte_size > 0),
  updated_at   timestamptz not null default now()
);

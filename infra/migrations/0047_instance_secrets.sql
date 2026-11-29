-- Clés d'API saisies dans l'application (#137), chiffrées (AES-256-GCM, clé tirée de DEXLANE_SECRETS_KEY ou du jeton
-- d'installation). Elles remplacent la variable d'environnement du même nom. Jamais lues par les comptes.
create table instance_secrets (
  name       text primary key,
  -- iv:tag:données, en base64url ; illisible sans la clé de chiffrement du serveur.
  ciphertext text not null,
  -- Les 4 derniers caractères, pour reconnaître la clé sans la montrer (vide pour une valeur courte).
  preview    text not null default '',
  updated_at timestamptz not null default now(),
  updated_by text
);
revoke all on instance_secrets from dexlane_tenant;

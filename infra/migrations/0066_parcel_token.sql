-- Lien du colis (#321) : un jeton aléatoire par commande, que l'encart de l'édition met dans le QR du bon de livraison
-- pour mener à une page qui montre les cartes du colis. 16 octets tirés par gen_random_uuid (122 bits aléatoires), en
-- base64 pour URL : 22 caractères, impossibles à deviner. Les commandes existantes reçoivent chacune le leur.
alter table orders
  add column parcel_token text not null
    default rtrim(translate(encode(uuid_send(gen_random_uuid()), 'base64'), '+/', '-_'), '=');
alter table orders add constraint orders_parcel_token_key unique (parcel_token);

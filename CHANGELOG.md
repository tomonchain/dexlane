# Journal des versions

Les versions suivent le [versionnage sémantique](https://semver.org/lang/fr/) : `MAJEUR.MINEUR.CORRECTIF`.
La version de l'application est celle du `package.json` racine. Elle s'affiche en bas de Réglages, ouvre ce journal dans
l'application (Réglages › Nouveautés) et part dans les statistiques anonymes.

**Choisir le numéro** (avant la 1.0.0, qui sera le lancement public avec la facturation) :
- `0.MINEUR.0` dès qu'il y a un ajout, ou un changement qui demande quelque chose à qui installe (variable retirée ou
  renommée, comportement par défaut changé) ; ces changements-là sont listés dans « À faire en mettant à jour ».
- `0.x.CORRECTIF` quand il n'y a que des corrections.

**Quand publier** : tout de suite après un changement qui demande quelque chose à qui installe, et sinon au moins une
fois par semaine où « Non publié » n'est pas vide.

**Publier une version** : déplacer le contenu de « Non publié » sous un nouveau titre `## [x.y.z] — AAAA-MM-JJ`,
mettre la même version dans `package.json`, mettre à jour les liens de fin de fichier, puis livrer. Une fois sur
`main`, la CI crée l'étiquette `vx.y.z` et la release GitHub avec les notes de cette section. Les notes disent ce qui
change depuis la version précédente : une ligne ajoutée puis retirée avant la publication n'y reste pas.

Chaque changement livré ajoute une ligne sous « Non publié », dans la bonne rubrique (Ajouté, Modifié, Corrigé,
Retiré), avec le numéro de l'issue qu'il traite.

## [Non publié]

### Ajouté
- Suivi des erreurs facultatif : avec `SENTRY_DSN`, les erreurs du serveur et du navigateur partent vers Sentry, sans
  cookies, en-têtes, adresse IP ni compte. Sans la variable, rien ne change (#330).
- Lien du colis : chaque commande a un jeton aléatoire. L'encart du bon de livraison d'une édition peut mener à une
  page propre au colis (`{colis}` dans son adresse), que la route publique `/api/public/parcels/{jeton}` alimente avec
  les cartes du colis seulement : ni acheteur, ni adresse, ni prix, ni vendeur (#321).
- Plan du catalogue public : la route `/api/public/catalog/sitemap` donne aussi l'image de chaque carte, pour un plan
  du site avec images (#326).
- Catalogue public : les cartes de chaque Pokémon, par numéro du Pokédex national (`/api/public/catalog/pokedex` et
  `/api/public/catalog/pokedex/{numéro}`) ; une carte à deux Pokémon compte pour les deux (#328).
- Catalogue public : classement des cartes par cote à une date (`/api/public/catalog/rankings`) : les plus chères, et
  les plus fortes hausses et baisses de cote sur une fenêtre, sans les séries sorties depuis moins de 120 jours ni les
  cotes trop anciennes ; ni les cotes que la source donne à plusieurs cartes d'une série, ni les variantes à tampon
  (#336, #338).

### Corrigé
- Évolution du prix : les dates de l'axe ne se chevauchent plus quand les derniers relevés sont proches (#281).
- Cotes absentes : une carte à plusieurs variantes sans cote propre chez TCGdex (une normale et une reverse, par
  exemple) n'avait aucune cote, alors que celle de son produit Cardmarket était connue. Elle s'applique maintenant à la
  variante seule de sa famille (`trend` pour la normale ou la holo, `trend-holo` pour la reverse), jamais à deux
  variantes qu'elle ne distingue pas. Le relevé quotidien relit chaque semaine les cartes sans cote, et les séries
  cotées à moins de 90 % sont réimportées une fois (#316).
- Visuels manquants : une série ou une carte sans logo ni image dans la langue du catalogue prend celui de sa version
  anglaise quand TCGdex l'a (environ 1 400 cartes françaises, dont le Set de base et les promos). Les séries concernées
  sont réimportées une fois (#319).

## [0.16.0] — 2026-12-09

Les envois des ventes eBay se gèrent entièrement dans Dexlane : au dépôt confirmé, la commande est marquée expédiée sur
eBay avec son numéro de suivi. Le bon de livraison peut porter un encart, les annonces eBay une mention discrète de
Dexlane, et Réglages › Nouveautés montre le journal des versions. Les cotes des séries récentes sont corrigées.

### Ajouté
- Ventes eBay : au dépôt confirmé dans Dexlane, la commande est marquée expédiée sur eBay avec le transporteur et le numéro
  de suivi (sans suivi pour une lettre simple) ; plus rien à refaire sur eBay. Un refus d'eBay s'affiche sur la vente et
  l'envoi est retenté à chaque synchronisation (#311).
- Bon de livraison : une édition peut y imprimer un court encart en pied de page, avec un QR, en noir sur papier
  thermique et avec le logo et l'orange de Dexlane sur A4 (`config/edition.ts`,
  `slipFooter`) ; le vendeur le retire dans Réglages › Boutique et documents. Une installation n'en a pas : son bon
  reste inchangé (#306).
- Réglages › Nouveautés : le numéro de version en bas de Réglages ouvre le journal des versions dans l'application, et
  l'administrateur voit si l'instance tourne la dernière version publiée ou si une plus récente existe
  (`DEXLANE_UPDATE_CHECK=off` coupe la vérification, faite par le serveur auprès de GitHub au plus une fois par heure).
  Une édition peut y ajouter son propre journal (`config/edition.ts`, `release`) (#293).
- Annonces eBay : la description se termine par une ligne discrète « Annonce créée avec Dexlane », dans la langue du
  site, sans lien ; Réglages › Annonces permet de la retirer (#297).

### Corrigé
- Cotes des séries récentes : une carte importée à la sortie de sa série, quand TCGdex n'avait encore ni ses variantes
  ni le bon produit Cardmarket, gardait une cote provisoire souvent très fausse (quelques centimes pour une carte à plus
  de 100 €), ou n'en avait aucune. Le relevé quotidien relit désormais les cartes des séries sorties depuis moins de
  120 jours et, chaque semaine, celles qui n'ont encore qu'une variante provisoire ; une variante provisoire n'est plus
  montrée dans les cotes publiques dès que la carte a sa vraie variante. Les cartes numériques de Pokémon TCG Pocket
  quittent les pages de cotes (#304).
- Une clé d'API saisie dans l'application qui ne se lit plus (clé de chiffrement changée) ne s'arrête plus en silence :
  les journaux la nomment, l'administrateur voit un bandeau qui mène à Réglages › Clés d'API, et `/health/tasks` répond
  503 pour la surveillance (#275).
- Se déconnecter mène toujours à la page de connexion : une requête encore en route ne renvoie plus vers
  `/login?next=/account`, qui ramenait sur Compte à la connexion suivante (#295).

## [0.15.0] — 2026-12-07

Les commandes d'eBay entrent dans Dexlane dans l'heure, et non plus le lendemain matin : une carte vendue y est
réservée et son envoi mis à préparer dans la foulée. La fiche d'une carte du stock met l'essentiel d'abord et s'ouvre
en pleine page, et le compte eBay connecté montre son profil de vendeur. En accès anticipé, CardTrader se connecte en
réel.

### À faire en mettant à jour
- Nouvelle tâche planifiée `/cron/orders`, à appeler chaque heure : déclarée dans `apps/web/vercel.json`. Hors de
  Vercel, l'appeler soi-même avec `Authorization: Bearer $CRON_SECRET` ; une édition qui a son propre `vercel.json` y
  ajoute `{ "path": "/cron/orders", "schedule": "44 * * * *" }`. Sans elle, les commandes entrent une fois par jour,
  comme avant (#287).

### Modifié
- Fiche d'une carte du stock : l'essentiel d'abord — le prix, puis la mise en ligne avec son bouton « Publier » par
  canal, sans défiler — et le détail en blocs repliables (annonce et photos, évolution du prix, positions, gradation,
  mouvements), résumés en quelques mots et rouverts comme on les a laissés ; un bloc qui attend quelque chose (photo
  manquante, position à valider) s'ouvre de lui-même (#284).
- Fonctionnalités en test : un bandeau de chantier « En chantier, pour test only » en haut de l'écran, sur toute la
  largeur du contenu ; Achats l'affiche à la place de son alerte (#278).

### Ajouté
- Canaux de vente : les commandes des canaux réels (eBay, CardTrader) entrent dans Dexlane dans l'heure, sans
  attendre la tâche quotidienne : cartes réservées, envoi à préparer, frais, remboursements et annulations, puis
  quantités mises à jour sur les autres annonces. Nouvelle tâche planifiée `/cron/orders`, chaque heure, pour les
  comptes qui ont un canal en réel et une annonce en cours ; les prix restent revus une fois par jour (#287).
- eBay : dans Réglages › Canaux de vente, le compte connecté montre son profil de vendeur — logo et nom de la boutique
  (ou le pseudo), professionnel ou particulier, nombre d'évaluations et part de positives, année d'inscription, lien
  vers la boutique ou le profil eBay. Il est lu à la connexion, relu chaque jour par la tâche quotidienne et à la
  demande (« Actualiser »), sans nouvelle autorisation : un compte déjà connecté l'obtient au premier relevé (#283).
- CardTrader en réel (en test, accès anticipé) : dans Réglages › Canaux de vente, le vendeur connecte son compte
  CardTrader en collant son jeton personnel — vérifié auprès de CardTrader, gardé chiffré, jamais réaffiché — et le canal
  passe en « Réel ». Une carte publiée devient un produit sur sa fiche CardTrader, retrouvée par son identifiant
  Cardmarket ou TCGplayer (à défaut par son numéro dans sa série), avec son état, sa langue, reverse et première
  édition ; le prix et la quantité suivent le stock, le produit est retiré quand le stock tombe à zéro et recréé à son
  retour. Ce que CardTrader a retenu est vérifié après chaque envoi : un prix ou une quantité autres que ceux demandés
  retirent l'annonce. Les commandes payées arrivent dans Ventes, avec leurs annulations et leurs frais ; leur lecture
  suit la documentation de CardTrader et reste à confirmer sur une première vente réelle. « Vérifier mes cartes » dit
  quelles cartes du stock CardTrader connaît, et pourquoi les autres manquent. Pas encore : les lots, les cartes
  gradées, le numéro de suivi renvoyé à CardTrader. Une installation qui filtre ses sorties réseau autorise
  `api.cardtrader.com` (#258).
- Assistant de démarrage (en test, accès anticipé) : à l'étape « Ta boutique », le propriétaire d'un compte neuf
  choisit son pays et sa devise avant son premier prix. Le pays de l'appareil est proposé, avec sa devise ; les étapes
  suivantes (frais d'envoi, prix) s'affichent aussitôt dans cette devise (#236).
- Stock : la fiche d'une carte s'ouvre aussi en pleine page (`/stock/…`), depuis l'icône « Ouvrir en pleine page » de
  son panneau. Le même contenu — prix, historique, gradation, annonce et publication, positions, derniers mouvements —
  sur toute la largeur, en deux colonnes sur ordinateur (#279).

### Corrigé
- Tâche quotidienne : elle ne dépasse plus sa durée maximale quand la source des cotes répond lentement. Le relevé des
  cotes reçoit un délai tiré du temps qui reste, une requête sans réponse est abandonnée au bout de quinze secondes, et
  un compte qui n'aurait plus le temps d'aller au bout attend le passage suivant. Jusque-là, la tâche pouvait être
  arrêtée en route, sans noter son passage ni faire les étapes suivantes (colis, avis, e-mails, résumé du matin). Une
  étape de plus de trente secondes est écrite dans les journaux (#271).
- Journaux : le pilote de la base n'écrit plus son avertissement SSL à chaque démarrage à froid. L'adresse qui porte
  `sslmode=require` lui est donnée avec le mode qu'il appliquait déjà, `verify-full` : la vérification du certificat ne
  change pas (#273).
- Édition qui ajoute ses propres routes d'API : elle donne le texte de ses codes d'erreur dans `errors` de
  `apps/web/config/edition.ts`, traduit comme ses autres textes. Jusque-là, le contrôle des messages d'erreur échouait
  chez elle et l'interface n'avait qu'un texte général pour ces codes (#276).

## [0.14.0] — 2026-12-05

Dexlane commence à sortir de France : l'interface, les e-mails et les notifications existent en sept langues, les
journées se comptent dans le fuseau horaire du compte, et un bon de livraison s'imprime dans la langue de l'acheteur.
En accès anticipé (« Autres devises »), un compte choisit son pays et sa devise, lit ses prix de référence d'après
TCGplayer ou Cardmarket converti, et publie sur eBay.com, eBay.co.uk, eBay.ca et eBay.com.au. La photo d'une carte
est mise à plat avec ses bords, et son verso se photographie. Rien ne change pour un compte en France et en euros.

### À faire en mettant à jour
- Hors de Vercel : appeler `/cron/daily` chaque heure plutôt qu'une fois par jour, pour que chaque compte soit traité
  au matin de son fuseau. Une installation qui garde un appel par jour fonctionne comme avant. Une édition qui a son
  propre `vercel.json` y reprend l'horaire `17 * * * *` (#234).
- L'installation lit une fois par jour le fichier public des taux de la Banque centrale européenne
  (`www.ecb.europa.eu`) : à autoriser si ses sorties réseau sont filtrées. Sans lui, seuls les comptes hors de la
  devise de leur source de cotes sont touchés (#220).
- Catalogue public : les réponses de `GET /api/public/catalog/*` portent en plus `market`, et chaque cote sa `source`.
  Un site qui les lit n'a rien à changer tant qu'il ne passe pas `country` (#247).

### Ajouté
- Catalogue public selon le marché du visiteur : les routes `GET /api/public/catalog/*` acceptent `country` et servent
  alors les cotes dans la devise de ce pays, d'après sa source (prix du marché TCGplayer en dollars aux États-Unis,
  tendance Cardmarket convertie au taux du jour ailleurs). Chaque réponse dit son marché (`market`) et chaque cote sa
  source. Sans `country`, rien ne change (#247).
- Bon de livraison et reçu dans la langue de l'acheteur : une commande livrée en Allemagne s'imprime en allemand, avec
  les dates et les montants écrits à l'allemande ; l'anglais quand l'interface ne parle pas la langue du pays, la
  langue du vendeur pour une vente directe. La liste de prélèvement reste dans la langue du vendeur. En simulation, un
  acheteur fictif peut commander depuis un pays (`country` de `simulate-order`) (#227).
- Allemand, espagnol, italien, portugais (du Brésil) et japonais : l'interface (Compte › Langue de l'interface, ou en
  bas de la page de connexion), les e-mails et les notifications, avec les dates, les nombres et les montants écrits à
  la manière de chaque langue. L'image de partage d'un récap reste en anglais pour le japonais (#225, #256).
- Pays et devise du compte, en accès anticipé (« Autres devises ») : dans Réglages › Boutique et documents, le
  propriétaire choisit le pays de sa boutique et la devise de ses montants (dollar, livre, yen… 27 devises). Prix,
  coûts, frais d'envoi, ventes directes, statistiques, e-mails et variable `{prix}` des annonces suivent, devises sans
  centimes comprises ; une commande eBay garde sa devise réelle. La devise ne change plus une fois que le compte a des
  prix, des coûts ou des ventes, et un compte ne publie pas sur un site eBay d'une autre devise. Un compte existant
  reste en France et en euros (#219).
- Prix de référence hors zone euro, avec le même accès anticipé : les prix suggérés d'un compte aux États-Unis partent
  du prix du marché de TCGplayer, en dollars ; ailleurs, des cotes de Cardmarket converties dans la devise du compte au
  taux du jour de la Banque centrale européenne. La source se choisit dans Réglages › Boutique et documents, et chaque
  prix suggéré nomme la sienne avec la date du taux. Une carte que TCGplayer ne cote pas prend les ventes de
  Cardmarket, converties. Les seuils de départ des règles de prix, les tranches de prix des statistiques et les
  fourchettes du stock sont à l'échelle de la devise. Dans Achats, chaque cote reste dans sa devise (Cardmarket en
  euros, TCGplayer en dollars, une annonce eBay dans celle de son site). L'installation lit une fois par jour le
  fichier public des taux de la BCE (`www.ecb.europa.eu`). Rien ne change pour un compte en euros (#220).
- eBay hors zone euro, avec le même accès anticipé : eBay.com, eBay.co.uk, eBay.ca et eBay.com.au s'ajoutent aux sites
  en euros dans Réglages › Canaux de vente, chacun avec sa devise. Le site proposé d'office est celui du pays et de la
  devise du compte (eBay.com pour un compte américain en dollars) ; un site dans une autre devise que celle du compte
  est signalé, et on n'y publie pas. Les règles de vente créées par Dexlane portent un nom dans la langue du site,
  avec les durées de retour qu'il accepte (30 ou 60 jours hors d'Europe) et le pays du compte comme lieu d'expédition ;
  les caractéristiques d'une annonce sont remplies en anglais sur ces sites. Les frais de vente de départ des règles de
  prix sont ceux du site, à titre indicatif (à vérifier sur la page des frais d'eBay). Les bonnes affaires eBay
  comparent chaque annonce au prix de référence du compte, converti dans la devise du site. Les liens de recherche
  eBay et Cardmarket ouvrent le site du pays du compte et la langue de l'interface. Rien ne change pour un compte en
  euros (#221).
- Transporteurs hors de France : USPS, UPS, FedEx, Royal Mail, Evri, Deutsche Post / DHL Paket, DHL Express,
  Canada Post et Australia Post s'ajoutent à La Poste et Mondial Relay. À la remise, le numéro de suivi et le pays du
  compte désignent le transporteur (modifiable), ceux du pays sont proposés en premier, et la vente porte le lien vers
  la page de suivi du transporteur. Hors de France, les modes d'envoi s'appellent « Courrier simple », « Courrier
  suivi » et « Colis suivi ». Le suivi automatique reste celui de La Poste et de Mondial Relay : pour les autres, la
  livraison se note à la main (#222).
- Annonces dans la langue du site de vente : le modèle proposé pour le titre et la description, les mots des variables
  (finition, édition, tampon, langue de la carte, gradation), le titre suggéré et l'en-tête d'un lot s'écrivent
  dans la langue du site eBay du compte — anglais sur eBay.com, .co.uk, .ca et .com.au, allemand, italien, espagnol
  sur eBay.de, .it, .es, français sur eBay.fr. Un modèle modifié par le vendeur reste le sien ; un modèle laissé tel
  quel suit le site. Réglages › Modèle d'annonce et photos nomme la langue des annonces (#223).
- Langue des cartes selon le pays du compte : l'ajout d'une carte, les lots de scan, le stock en vrac, le catalogue et
  l'assistant de démarrage partent de la langue des cartes du pays (anglais aux États-Unis ou au Royaume-Uni, allemand
  en Allemagne, japonais au Japon…), plus du français d'office ; chaque écran permet d'en choisir une autre. Le
  catalogue s'importe de lui-même dans cette langue, et une demande à l'API sans langue (recherche, scan, séries) la
  prend aussi. Rien ne change pour un compte en France (#223).
- États des cartes selon le marché : un compte aux États-Unis ou au Canada lit et choisit ses états dans l'échelle de
  TCGplayer (NM, LP, MP, HP, DMG) partout dans l'application, et ses annonces sur eBay.com et eBay.ca écrivent
  « Lightly Played (LP) » là où l'Europe lit « Excellent (EX) ». L'état enregistré ne change pas : rien ne bouge pour
  un compte ailleurs, ni dans les références d'offre (#223).
- Fuseau horaire du compte : les journées de la boutique se comptent dans le fuseau de son propriétaire, plus à l'heure
  de Paris. Mises en ligne planifiées (« aujourd'hui », « demain », le calendrier), activité par jour, jour de la
  semaine et mois des ventes, nom des lots de scan et dates affichées le suivent. Un nouveau compte prend le fuseau de
  l'appareil à sa première ouverture ; il se change dans Compte › Fuseau horaire. Un compte existant reste à l'heure de
  Paris. Le mois des quotas reste celui de Paris (#218).
- Langue par utilisateur : la langue de l'interface est gardée sur le compte, plus seulement sur l'appareil. Elle est
  prise à l'inscription (celle de l'écran), se change dans Compte, et se retrouve à la connexion sur un autre
  appareil. Un compte créé avant cette version prend la langue de l'appareil à sa prochaine ouverture (#217).
- E-mails en anglais : tous les e-mails (compte et sécurité, eBay, quota, récaps, commandes à préparer, invitation)
  partent dans la langue de l'utilisateur, avec ses formats de date, d'heure et de montant ; une invitation ou un
  changement d'adresse part dans la langue de la personne qui le demande (#217).
- Écrans de compte en anglais : inscription, vérification de l'adresse, mot de passe oublié, changement d'adresse,
  désinscription et page introuvable suivent la langue de l'appareil, comme le reste de l'application (#217).
- Ajouter une carte : le verso se photographie après le recto, sur l'écran de confirmation. Il est mis à plat et
  recadré comme le recto (cadrage ajustable à la main), puis rattaché à la position avec lui. Réglage de session
  « Demander le verso » : la validation le rappelle tant qu'il manque, « Sans verso » passe outre pour une carte (#215).
- Ajouter une carte : « Ajuster le cadrage » sur l'écran de confirmation rouvre la photo d'origine avec quatre poignées
  à poser sur les coins de la carte et une loupe sous le doigt ; proposé aussi quand la carte n'a pas été repérée (#214).

### Modifié
- Tâche quotidienne au matin de chaque compte : `/cron/daily` passe chaque heure et traite les comptes dont la journée
  commence, à 5 h dans leur fuseau horaire. Une mise en ligne planifiée par un vendeur de Los Angeles part le matin à
  Los Angeles, plus la veille au soir ; cotes, synchronisation des canaux, récaps et résumé du matin suivent le même
  rythme. À Paris, le passage reste vers 5 h 17 en hiver et avance d'une heure en été (5 h 17 au lieu de 6 h 17). Une
  installation hors de Vercel qui n'appelle `/cron/daily` qu'une fois par jour garde son fonctionnement ; l'appeler
  chaque heure lui donne le même rythme. Un passage trop long reporte les comptes restants à l'heure suivante (#234).
- Mention du reçu : son aide et son exemple suivent le pays du compte (numéro d'entreprise et de TVA, EIN aux
  États-Unis, USt-IdNr. en Allemagne…) ; le SIRET et l'article 293 B ne se montrent plus qu'aux comptes français. Hors
  de France, les frais de départ ne se décrivent plus comme ceux d'eBay.fr pour un particulier, et la page Catalogue ne
  parle plus du « catalogue français » (#227).
- Un lot de scan créé sans nom porte sa date dans la langue de la personne qui le crée, écrite à la manière du pays du
  compte : « Batch of Dec 4, 2026, 4:02 PM » pour un compte américain en anglais (#248).
- Langues de l'interface : le dictionnaire d'une langue ne se télécharge que pour qui lit cette langue (plus rien en
  français), et l'accord en nombre suit les règles de chaque langue. Avant toute connexion, la langue est la première
  du navigateur que l'interface parle. Ajouter une langue se résume à un dictionnaire, que la vérification contrôle
  (#225).
- Dates, nombres et montants suivent la région du navigateur dans la langue choisie : un vendeur américain lit ses
  dates mois en tête, un vendeur britannique jour en tête (#217).
- Photos prises au téléphone : la carte recadrée garde une marge de fond autour d'elle, ses bords et ses quatre angles
  restent visibles au lieu d'être rognés. Le repérage de la carte tient compte des coins arrondis, d'un doigt posé sur
  un coin et des fonds colorés, pour une carte vraiment à plat (#214).
- Messages d'erreur dans la langue de l'utilisateur : l'interface traduit chaque erreur de l'API d'après son code, au
  lieu d'afficher le message du serveur, tantôt en français, tantôt en anglais. Un réglage refusé (site eBay, modèle
  d'annonce, règles de prix, lot) dit son motif dans cette langue ; pour un refus d'eBay, l'explication d'eBay est citée
  telle quelle, dans la langue de son site (#224).

### Corrigé
- Relevé des cotes : le nombre de cotes enregistrées était parfois trop bas, voire nul, quand plusieurs cartes
  étaient relevées en même temps ; les prix suggérés n'étaient alors recalculés qu'au relevé suivant (#240).

## [0.13.0] — 2026-12-01

La demande d'avis part à l'acheteur par la messagerie eBay. Une vente remboursée n'a plus d'action de suivi, et
planifier toutes les cartes prêtes ne déplace plus celles qui ont déjà leur jour. Les anciennes colonnes de forfait
des comptes sont retirées.

### À faire en mettant à jour
- Une édition qui lit encore `accounts.plan` ou `accounts.plan_changed_at` doit avoir repris ses forfaits avant la
  migration 0052, qui retire ces colonnes ; ses propres migrations ne doivent plus y faire référence sur une base
  neuve (#144).

### Modifié
- Vente remboursée : plus d'action de suivi du colis ni de demande d'avis (#199).
- Planifier toutes les cartes prêtes (Mises en ligne, stock sans sélection) ne prend que celles qui n'ont pas encore
  de jour : les cartes déjà planifiées gardent le leur (#200).

### Ajouté
- Vente eBay : « Envoyer la demande d'avis » envoie le message affiché à l'acheteur par la messagerie eBay et note la
  demande, sans jamais l'envoyer deux fois ; un refus d'eBay est rapporté tel quel et ne note rien. La connexion eBay
  existante suffit. La copie du message reste dans le menu « Actions » ; vente directe inchangée (#201).

### Retiré
- Colonnes `accounts.plan` et `accounts.plan_changed_at`, plus lues depuis la migration 0048 (migration 0052) (#144).

## [0.12.0] — 2026-12-01

Publier ou planifier depuis Mises en ligne, carte par carte ou en groupe, et la photo de profil. L'interface se range :
les actions d'une vente en haut à droite, les positions dans le Stock, un bouton « + » sur téléphone ; Achats passe
en accès anticipé. eBay dit à quelle étape une publication échoue.

### Modifié
- La page Achats passe en accès anticipé, avec un bandeau « En test » : son entrée (barre latérale, « Plus », recherche)
  et le bouton « Suivre » des fiches n'apparaissent qu'aux comptes en accès anticipé ; ouverte sans, elle explique
  pourquoi (#185).
- Vente : l'étape suivante en bouton principal en haut à droite (emballer, confirmer le dépôt ou la remise, noter la
  livraison, noter la demande d'avis quand elle est due) et un menu « Actions » avec les autres actions de la vente
  (suivi du colis, message d'avis, annulation ou remboursement à part, en rouge) (#186).
- Les positions physiques sont un onglet du Stock (« Positions ») et non plus une page de Réglages ; l'ancienne adresse
  /inventory y mène, filtre d'emplacement compris (#188).
- Réglages : Règles de prix, Lots de vente et Rangement ont un retour vers Réglages dans leur en-tête ; l'entrée
  « Fournitures », qui renvoyait au stock, quitte Réglages (elle reste dans Stock › Fournitures) (#187).
- Téléphone : « Ajouter des cartes » devient un bouton rond « + » en haut à droite de l'accueil et du stock, à côté de
  la recherche (#183).
- Prix : les frais d'eBay (statut particulier ou professionnel, réglable dans Règles de prix) et les fournitures d'un
  envoi entrent dans un prix minimum rentable pour une vente à l'unité ; une carte qui ne le couvre pas est proposée en
  lot, et la mise en ligne planifiée la laisse de côté (#162).
- Recadrage des photos : OpenCV.js est servi tel que publié (13 Mo au lieu de 24,5 une fois regroupé avec le reste du
  code) ; il se charge et démarre environ deux fois plus vite après la photo (#178).

### Corrigé
- eBay : un refus d'eBay dit à quelle étape il survient (objet, offre, mise en ligne…) et donne son numéro d'erreur ;
  le détail part dans les journaux du serveur. Chaque appel lié à un site parle la langue de ce site (#181).
- eBay : la publication n'échoue plus sur « Invalid value for header Accept-Language » ; chaque appel indique sa
  langue au lieu de l'« Accept-Language: * » que Node envoie par défaut (#175).
- Publication : une carte d'une série récente dont la variante est « à confirmer » au catalogue se confirme carte en
  main depuis sa fiche du stock ; elle n'était plus publiable tant que TCGdex n'avait pas complété ses données
  (migration 0050) (#164).

### Ajouté
- Mises en ligne : un onglet « Prêtes » liste les cartes prêtes non planifiées, à publier tout de suite ou à planifier,
  une par une ou en groupe, sans passer par le stock ; une mise en ligne prévue (calendrier ou liste) se publie aussi
  tout de suite, et une carte publiée avant son jour n'est plus republiée à la date prévue (#184).
- Photo de profil : chacun ajoute, change ou retire la sienne depuis Compte (recadrée au carré) ; elle remplace l'icône
  du compte dans le menu et s'affiche à côté des membres de l'équipe (#189).
- Édition : le code d'offre saisi à l'inscription arrive à `apiEdition.accountCreated`, qui peut l'appliquer (#170).
- Conservation des données : chaque nuit, les sessions expirées et les liens de vérification ou de réinitialisation
  échus sont supprimés ; avant d'effacer un compte, l'édition peut clore ce qu'elle tient au dehors (un abonnement), et
  l'effacement est reporté d'une heure si elle n'y arrive pas (#127).

## [0.11.0] — 2026-11-30

Les notifications par e-mail : peu d'e-mails, tous utiles, par catégorie, avec une file d'envoi, la désinscription en
un clic et les retours de Resend. La suppression du compte devient différée et l'export des données s'annonce par
e-mail.

### À faire en mettant à jour
- Hors de Vercel : appeler `/cron/emails` chaque minute avec `Authorization: Bearer $CRON_SECRET` ; c'est la file des
  e-mails (#156). Sur Vercel, `vercel.json` la déclare.
- Facultatif : `EMAIL_REPLY_TO`, `RESEND_WEBHOOK_SECRET` (webhook Resend vers `/email/webhook`), `SMTP_URL` à la place
  de Resend, `EMAIL_PUBLISHER` (ligne de l'éditeur), `EMAIL_PRODUCT_SIGNATURE` (#156).

### Ajouté
- Notifications par e-mail (migration 0049) : file d'envoi et journal avec nouvelles tentatives, une seule fois par
  événement, au plus 2 e-mails non obligatoires par jour, entre 8 h et 21 h heure locale sauf sécurité. Catégories
  réglables dans Réglages › Notifications, lien de désinscription sans connexion et désinscription en un clic.
  Prévisualisation des modèles à `/dev/emails`, hors production (#156).
- E-mails de sécurité : mot de passe modifié, connexion depuis un nouveau navigateur, accès du support au compte (#156).
- Compte › Adresse e-mail : changer d'adresse, confirmée depuis la nouvelle et bloquable depuis l'ancienne pendant
  7 jours (#156).
- E-mails eBay : connexion qui expire (30 puis 7 jours avant), connexion perdue (tout de suite, puis 3 jours après),
  compte eBay fermé (#156).
- E-mails de fonctionnement : 80 % puis 100 % du quota du mois, publications planifiées en échec (au plus un toutes
  les 6 heures) (#156).
- E-mails de démarrage (deux relances, à 2 et 7 jours) et, à activer dans Réglages › Notifications, la liste des
  commandes à préparer chaque matin à 8 h (#156).
- Réglages › Installation : annoncer à tous les utilisateurs une évolution des conditions ou des tarifs, au moins
  30 jours à l'avance (#156).
- Envoi par un serveur SMTP à la place de Resend ; sans service d'e-mail, les e-mails sont écrits dans les journaux du
  serveur, et `pnpm reset-password` donne un mot de passe provisoire (#156).
- Webhook Resend : une adresse en rebond définitif ne reçoit plus rien et un bandeau demande de la corriger ; une
  plainte pour spam désabonne de tout ce qui est désactivable (#156).

### Modifié
- Supprimer son compte le supprime 7 jours plus tard, annulable d'ici là, avec un e-mail de confirmation et un e-mail
  à la suppression effective (#156).
- L'export des données se prépare en arrière-plan, s'annonce par e-mail et se télécharge pendant 7 jours (#156).
- L'e-mail du récap du mois et de l'année est actif, sans montant ; il se règle avec « Démarrage et récaps » dans
  Réglages › Notifications (#99, #156).
- Le lien « Mot de passe oublié » est valable 30 minutes au lieu d'une heure (#156).
- Une session « se connecter en tant que » est en lecture seule et exige une référence de demande (#156).
- Sans service d'e-mail en production, l'inscription n'échoue plus : les e-mails sont écrits dans les journaux (#156).

### Corrigé
- Notifications de suppression de compte eBay : les clés eBay saisies dans Réglages › Clés d'API servent aussi à les
  vérifier ; elles recevaient 503 et eBay désactivait le jeu de clés de production (#154).
- Notifications de suppression de compte eBay : l'App ID et le Cert ID suffisent pour les vérifier, sans RuName, et
  chaque refus est noté dans les journaux du serveur avec sa raison (#157).
- Connexion eBay : au retour d'eBay sans autorisation, l'écran donne la raison (consentement refusé, RuName en
  Auth'n'Auth au lieu d'OAuth, ou le code d'erreur d'eBay) au lieu de toujours dire « autorisation refusée » (#159).

## [0.10.0] — 2026-11-29

Une installation sert une boutique : le site public, les forfaits et la liste d'attente partent dans l'édition
hébergée, qui s'accroche au cœur par des points d'accroche. Arrivent les statistiques et les récaps, la progression du
vendeur, l'accès anticipé, les clés d'API saisies dans l'application et les réglages de l'installation.

### À faire en mettant à jour
- Les inscriptions se font sur invitation par défaut : `DEXLANE_SIGNUP=open` les rouvre à tous (#116).
- `DEXLANE_PLANS` ne sert plus : sans édition, une installation n'a ni forfait ni quota (#140).
- Les statistiques anonymes sont actives par défaut : `DEXLANE_TELEMETRY=off` les coupe (#131).
- Facultatif : les clés d'API peuvent passer des variables d'environnement à Réglages › Clés d'API ; une variable
  reste prise en compte tant qu'aucune clé n'est saisie. `DEXLANE_SECRETS_KEY` fixe la clé de chiffrement, à défaut
  dérivée du jeton d'installation (#137).

### Ajouté
- Réglages › Clés d'API (administrateur) : les clés d'Anthropic, d'eBay, de Resend et des transporteurs se saisissent
  dans l'application, chiffrées en base, jamais réaffichées, et s'appliquent sans redéployer ; une clé saisie remplace
  la variable d'environnement du même nom (migration 0047) (#137).
- Réglages › Installation (administrateur) : un bandeau d'annonce affiché à tous les utilisateurs, avec date de fin, et
  l'accès anticipé ouvert à tous les comptes ou d'office aux nouveaux (migration 0046) (#132).
- Statistiques anonymes : une fois par jour, l'installation envoie à dexlane.app sa version, ses volumes et les
  réglages utilisés, en nombre de comptes, sans aucune donnée personnelle. Actif par défaut, coupé par
  `DEXLANE_TELEMETRY=off` ; Réglages › Statistiques anonymes montre le rapport mot pour mot (migration 0045) (#131).
- Achats, en test (accès anticipé) : scanner de bonnes affaires eBay sur les cartes suivies. Chaque heure, les annonces
  à prix fixe sont comparées au prix de vente de leur état (ventes Cardmarket × coefficient d'état) ; une annonce au
  moins N % dessous, port compris, est signalée sur la carte et notifiée une fois. N est réglable dans Achats et par
  carte, avec un état minimum. Demande `EBAY_CLIENT_ID` et `EBAY_CLIENT_SECRET` (API Browse, sans compte vendeur)
  (migration 0044) (#128).
- Accès anticipé (avantage du niveau 3, ou ouvert par l'administration) : les fonctionnalités en test se déclarent
  dans `BETA_FEATURES`, se gardent par `requireBeta` côté API et `<Beta>` côté interface, et la page Progression le dit
  (#97).
- Surveillance : les tâches planifiées notent leur passage, et `/health` et `/health/tasks` disent à un service de
  surveillance si le service répond et si les tâches passent (#54).
- Notifications de suppression de compte d'eBay (`/ebay/account-deletion`, `EBAY_DELETION_TOKEN`) : réponse au test
  d'eBay, signature vérifiée, et effacement du nom et de l'adresse de l'acheteur dans les commandes ; l'import garde son
  pseudo eBay pour le retrouver (#120).
- Points d'accroche pour l'édition hébergée (`apps/api/src/edition.ts`, `apps/web/config/edition.ts`) : inscription
  d'une adresse invitée, limites des forfaits, paiement d'un changement de forfait ou d'un pack, abonnement affiché dans
  Réglages, tâche quotidienne et migrations propres à l'édition. Sans édition, rien ne change (#105, #116, #118, #140).
- Frais eBay : relus à chaque synchronisation et déduits de la marge (statistiques, vente, 30 derniers jours) ; la
  mention « Frais eBay non inclus » ne reste que pour les ventes dont les frais ne sont pas encore connus (migration 0041) (#95).
- Remboursements : une vente remise se rembourse (bouton « Rembourser ») ; un remboursement complet ou une annulation
  faits sur eBay sont repris à la synchronisation. Une vente remboursée ne compte plus (#96).
- Fuseau horaire choisi dans Compte (celui de l'appareil est proposé) ; celui du propriétaire sert à la régularité et aux
  récaps (#98).
- Statistiques : onglet « Résumé » par défaut, avec sélecteur de période (ce mois-ci, mois dernier, 90 jours,
  12 mois), chiffre d'affaires par devise, marge et sa couverture, cartes vendues, taux d'écoulement, délai médian de
  vente, temps gagné estimé, ventes par semaine et 10 meilleures ventes, dans le fuseau de l'utilisateur ; journal
  d'événements par compte (`account_events`, migration 0039) (#83).
- Cartes dormantes (en ligne depuis plus de 90 jours sans vente) : baisse de prix avec aperçu puis confirmation,
  regroupement en lot, retrait de la vente ; rappel sur l'accueil à partir de 10 cartes (#83).
- Parcours de démarrage : sept étapes détectées d'après les données, « Compte configuré à x % » sur l'accueil (masquable),
  page Démarrage dans le compte (#84).
- Récaps mensuels et annuels (`/recap`), générés par la tâche quotidienne ; image à partager (publication ou story)
  générée sur le serveur, sans montant par défaut. L'e-mail qui les annonce est prêt, mais coupé pour le moment (#85, #92).
- Niveau de la boutique d'après les ventes confirmées, succès, avantages de niveau, page Progression, notification
  groupée des succès, réglage « Afficher le niveau et les succès » ; attribution rétroactive au lancement (#86).
- Progression : carte vendeur dont le cadre change de matière à chaque niveau (Carton, Bois, Pierre, Fer, Bronze,
  Argent, Or, Platine, Diamant, Légende) ; les 14 succès deviennent des cartes numérotées, avec leur rareté, rangées
  dans un classeur (#92).
- Scans comptés : chaque photo lue par Claude compte, avec son coût estimé, et 60 scans par minute au plus ; dans un
  lot, une carte refusée reste à identifier à la main. Les plafonds mensuels viennent de l'édition, s'il y en a une
  (migration 0038) (#50, #140).
- Compte › Vos données : téléchargement de toutes ses données en JSON (sans mots de passe ni jetons) et suppression du
  compte, confirmée par le mot de passe et le mot « SUPPRIMER » ; un membre d'équipe ne supprime que son accès. Les
  journaux en ajout seul ne s'effacent qu'avec leur compte (migration 0037) (#49).
- Catalogue : numéros de Pokédex, illustrateur, PV, types et stade des cartes (migration 0036) ; les séries déjà
  importées sont reprises par la tâche horaire (#80).
- Code sous licence AGPL-3.0 (`LICENSE`) ; guides de contribution et de sécurité, code de conduite, modèle de pull
  request (#73).
- Accord de contribution (`CLA.md`) : chaque auteur extérieur l'accepte une fois, sur sa première pull request, auprès
  du robot « Accord de contribution » ; les signatures sont gardées dans la branche `cla-signatures` (#106).
- Mesure d'audience sans cookie (Vercel Web Analytics) sur les pages de connexion et d'inscription (#59).

### Modifié
- Inscriptions sur invitation par défaut : une installation sert une boutique ; seules les personnes invitées dans
  l'équipe créent leur compte, et `/signup` le dit. `DEXLANE_SIGNUP=open` les rouvre à tous. La liste d'attente
  appartient à l'édition hébergée (sa table vient de la migration 0042) (#103, #116).
- Les forfaits sortent du cœur : il compte l'usage et applique les limites que lui donne l'édition (cartes et scans par
  mois, fonctionnalités, pack). Sans édition, une installation n'a plus ni quota, ni fonctionnalité verrouillée, ni page
  Forfait, et `DEXLANE_PLANS` disparaît. Chaque pack garde ses scans (migration 0048) (#140).
- E-mails (vérification d'adresse, mot de passe oublié, invitation, support, récap) : un gabarit aux couleurs de
  Dexlane, avec le logo, un titre, un bouton, le mode sombre et un texte d'aperçu ; le récap met ses chiffres en avant
  (#145).
- L'application tutoie partout, comme les e-mails et les nouveaux écrans (#93).
- Niveau 1 : il s'obtient en terminant la configuration du compte, plus à la première vente ; une carte n'est rangée
  qu'à un emplacement précis (sans sous-emplacement) (migration 0040) (#92).
- Les commandes eBay gardent le pays de livraison (#86).
- En production, les adresses `*.vercel.app` redirigent vers `dexlane.app`, hors API, MCP et tâches planifiées (#56).
- Compte : le texte du mot de passe renvoie à « Mot de passe oublié ? » au lieu du jeton d'installation.

### Corrigé
- Vérification d'adresse : se connecter avec le bon mot de passe sur une adresse pas encore vérifiée renvoie un
  nouveau lien ; un e-mail perdu ou expiré ne bloque plus le compte (#149).
- Réglages › Installation et Statistiques anonymes s'ouvrent depuis le navigateur (leurs routes étaient réservées au
  serveur) ; sur téléphone, le bandeau d'annonce ne passe plus sous l'icône de recherche (#135).
- Statistiques anonymes : l'API lancée seule (`pnpm api`) envoie bien sa version, lue dans le `package.json` racine
  (#148).
- Assistant de démarrage : une stratégie de prix choisie avant l'arrivée des réglages enregistrés n'est plus écrasée
  (#122).
- Invitation dans une équipe sans compte : la connexion propose de créer son compte, la vérification de l'adresse ramène
  à l'invitation, et l'assistant de démarrage ne s'ouvre plus par-dessus (#116).
- Photos d'une fiche : après une action, les boutons attendent que la fiche soit relue ; un clic ne vise plus une photo
  déjà remplacée (#110).
- Les liens « Voir les variations » (accueil, alertes de prix) ouvrent bien l'onglet Stock et cotes des statistiques (#83).
- Scans : une lecture refusée par le modèle compte bien (elle est payée), des scans envoyés en même temps ne dépassent
  plus la limite, et un scan refusé ne stocke plus sa photo (#89).
- Le catalogue français complet s'importe en un à deux jours au lieu de plusieurs semaines : la tâche d'import passe
  toutes les heures (#75).
- Une carte gradée s'annonce avec sa note même quand le modèle de titre utilise `{etat_nom}` (« Near Mint ») (#68).

### Retiré
- Le site public (landing, tarifs, docs, contact, pages légales, page du flyer, plan du site, images de partage) quitte
  ce dépôt pour celui de l'édition hébergée, avec ce qui lui avait été ajouté depuis la 0.9.0 (guides, pages des séries
  et des cartes avec leur cote, `llms.txt`, données structurées). Une installation sert sa boutique : sans session, `/`
  mène à la connexion et `robots.txt` ferme l'instance (#105).
- Redirections des anciennes adresses françaises (`/reglages`, `/ventes`, `/annonces`…), utiles seulement à l'outil
  personnel d'avant les comptes (#67).
- Code mort : mode « première connexion » de l'écran de connexion, traductions orphelines, exports inutilisés,
  dépendance `postgres` de `@dexlane/inventory` (#67).

## [0.9.0] — 2026-11-26

Première version numérotée : passage de l'outil personnel au service multi-comptes, sur `dexlane.app`. Version bêta,
sans facturation (Stripe à venir avec la 1.0).

### Ajouté
- Comptes : inscription avec vérification de l'adresse e-mail (BetterAuth), données cloisonnées par compte au niveau
  de Postgres (row-level security), onboarding après l'inscription. Les données existantes forment le compte
  d'installation.
- Forfaits : quota mensuel de cartes publiées, packs, équipes et invitations, support, lots de vente, cartes gradées
  et suggestions. La facturation n'est pas encore branchée.
- Connecteur eBay réel : connexion du compte, création des règles de vente, publication, quantités et import des
  commandes.
- Site public : page d'accueil, tarifs, documentation, contact, pages légales, page d'arrivée du flyer (`/colis`),
  `robots.txt`, `sitemap.xml`, images de partage.
- Domaine `dexlane.app`.

### Déjà en production avant la numérotation
- Scan des cartes par Claude (scanner à défilement ou téléphone), identification dans le catalogue, entrée en stock
  et rangement par emplacements.
- Catalogue français complet importé peu à peu, avec les cotes Cardmarket datées.
- Prix automatiques selon une stratégie, file de revue, alertes de cote.
- Stock unifié (cartes, fournitures, journal des mouvements), fournitures avec alertes de commande.
- Annonces : modèles de texte, photos mises en scène, calendrier et planning des mises en ligne.
- Ventes directes, préparation et remise, suivi des colis (La Poste, Mondial Relay), demandes d'avis, marge.
- Statistiques des ventes et des mises en vente, notifications push.
- Serveur MCP pour les agents.

[Non publié]: https://github.com/tomonchain/dexlane/compare/v0.16.0...HEAD
[0.16.0]: https://github.com/tomonchain/dexlane/compare/v0.15.0...v0.16.0
[0.15.0]: https://github.com/tomonchain/dexlane/compare/v0.14.0...v0.15.0
[0.14.0]: https://github.com/tomonchain/dexlane/compare/v0.13.0...v0.14.0
[0.13.0]: https://github.com/tomonchain/dexlane/compare/v0.12.0...v0.13.0
[0.12.0]: https://github.com/tomonchain/dexlane/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/tomonchain/dexlane/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/tomonchain/dexlane/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/tomonchain/dexlane/releases/tag/v0.9.0

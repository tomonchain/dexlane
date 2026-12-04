# Contribuer à Dexlane

Merci de ton intérêt ! Dexlane est un outil open source (licence [AGPL-3.0](LICENSE)) pour les vendeurs de cartes
Pokémon : scan, stock, prix, publication eBay, ventes et envois. Ce guide dit comment proposer un changement.

## Tout part d'une issue

- **Un bug** : ouvre une issue avec le modèle « Bug » (ce qui se passe, ce qui était attendu, la version affichée en
  bas de Réglages).
- **Une idée, une amélioration** : ouvre une issue avec le modèle « Tâche », avant d'écrire du code. On se met d'accord
  sur le besoin et l'approche, et personne ne travaille pour rien.
- **Une faille de sécurité** : jamais en issue publique. Voir [SECURITY.md](SECURITY.md).
- Le lancement de la 1.0 est suivi dans une issue chapeau (#44).
- Ce dépôt est l'application qu'on installe pour sa boutique. Le service hébergé dexlane.app la reprend et y ajoute son
  site public, qui n'est pas dans ce dépôt (#105) : ses issues (référencement, pages légales) n'y sont pas non plus.

## Installer le projet

Prérequis : Node 22 ou plus, pnpm 11, PostgreSQL 15 ou plus (ou `docker compose -f infra/docker/compose.yml up -d`).

```sh
pnpm install
cp .env.example .env          # adapter DATABASE_URL et DEXLANE_API_TOKEN
pnpm db:migrate
pnpm api                      # dans un terminal
pnpm web                      # dans un autre : http://localhost:3000
```

Le [README](README.md) décrit l'application en détail, écran par écran.

## Proposer une pull request

1. Forke le dépôt et crée une branche depuis `main`, nommée d'après son issue : `<n>-<sujet>`, par exemple
   `152-nommage-des-branches` (minuscules, sans accents, mots séparés par des tirets).
2. Fais un changement par pull request, lié à son issue : `Closes #n` dans la description.
3. Avant de pousser :
   ```sh
   pnpm typecheck
   pnpm test                    # TEST_DATABASE_URL : une base jetable, recréée à chaque fichier de test
   pnpm e2e                     # parcours navigateur, si tu touches à l'interface
   ```
4. Ajoute une ligne sous « Non publié » dans [CHANGELOG.md](CHANGELOG.md) pour tout changement visible. Si ton
   changement demande quelque chose à qui installe (variable retirée ou renommée, comportement par défaut changé),
   dis-le dans la ligne : l'équipe le reporte sous « À faire en mettant à jour » en publiant la version.
5. La CI vérifie la pull request (types, tests, parcours navigateur). À ta première pull request, un robot te demande
   d'accepter l'[accord de contribution](CLA.md) (voir plus bas). Une personne du projet la relit, puis la fusionne.

## Conventions

- **Langue** : l'interface, les commentaires, les messages de commit et les issues sont en français. L'interface est
  traduite en anglais : tout texte affiché passe par `t()`, avec sa traduction dans `apps/web/lib/i18n/en` ; un
  texte d'e-mail s'écrit dans `packages/email/src/i18n/fr.ts` et dans le fichier de chaque langue (`en.ts`,
  `de.ts`…). La vérification fait partie de `pnpm test`.
  Une langue de plus : une ligne dans `INTERFACE_LOCALES` (`packages/shared/src/locales.ts`) et son dictionnaire
  (`apps/web/lib/i18n/dictionaries.ts`) ; la vérification liste ce qui lui manque.
- **Base de données** : on n'édite jamais une migration déjà livrée (`infra/migrations`), on en ajoute une nouvelle.
  Les données d'un vendeur sont cloisonnées par Postgres (row-level security) : une requête qui lit une table de
  compte en dehors de la portée d'un compte est un bug.
- **Argent** : en centimes entiers, jamais en nombres à virgule.
- **Tests** : un bug corrigé arrive avec le test qui l'aurait attrapé.
- **Fonctionnalité en test** : elle s'ajoute à `BETA_FEATURES` (`packages/shared/src/beta.ts`), son API se garde avec
  `requireBeta` (`@dexlane/insights`) et son interface s'enveloppe de `<Beta feature="…">`. Seuls les comptes en accès
  anticipé la voient ; à son lancement, elle quitte la liste.

## Licence des contributions et accord de contribution

Dexlane est publié sous [AGPL-3.0](LICENSE). Son éditeur propose aussi un service hébergé, dexlane.app, construit sur
ce dépôt avec du code qui n'y est pas. Pour pouvoir y intégrer ta contribution, il te demande d'accepter une fois
l'[accord de contribution](CLA.md) :

- tu restes propriétaire de ta contribution ;
- tu autorises l'éditeur à l'utiliser et à la distribuer sous la licence de son choix, y compris dans dexlane.app ;
- en retour, tant qu'elle fait partie de ce dépôt, elle y reste publiée sous AGPL-3.0 ou une autre licence libre.

Sur ta première pull request, le robot « Accord de contribution » te le propose : il suffit de commenter la phrase
qu'il indique. Une pull request dont un auteur n'a pas accepté l'accord n'est pas fusionnée.

## Code de conduite

Ce projet suit un [code de conduite](CODE_OF_CONDUCT.md) : sois respectueux et bienveillant.

# Dexlane — règles de travail

Le README décrit l'application ; ce fichier dit comment y travailler. Le dépôt est public, sous licence AGPL-3.0 :
`CONTRIBUTING.md` est la version de ces règles pour les contributeurs extérieurs, à garder alignée avec celle-ci.

## Tout passe par une issue GitHub

- Chaque changement part d'une issue de `tomonchain/dexlane`. Pas d'issue : en créer une avant de coder (modèles
  « Bug » et « Tâche »), avec l'étiquette du domaine (`go-live`, `billing`, `infra`, `legal`, `security`, `bug`).
- Le suivi d'ensemble est l'issue chapeau #44 (go-live, v1.0) : une nouvelle issue de ce domaine y est rattachée comme
  sous-issue. Le site public, son référencement (`seo-geo`) et ses pages légales se suivent dans le dépôt de l'édition
  hébergée.
- Le commit qui termine une issue la ferme : `Closes #n` dans son message. Un commit partiel la cite (`#n`) sans la fermer.
- Ce qui reste à faire, une idée ou un bug vu en passant : une issue, pas un TODO dans le code ni une liste dans le README.
- Dépôt public : jamais de secret, de donnée d'un vendeur ni d'information personnelle dans le code, les issues ou les
  commits. Une faille se traite en privé (`SECURITY.md`), pas dans une issue.

## Livraison

- Une branche par issue, nommée `claude/<n>-<sujet>` : numéro de l'issue, puis quelques mots en minuscules, sans
  accents, séparés par des tirets (ex. `claude/152-nommage-des-branches`). Elle part de `main` à jour. Le nom tiré au
  hasard par une session ne se garde pas : créer la branche nommée et pousser là, cette règle vaut autorisation. Livrée,
  la branche est supprimée par la CI ; l'issue suivante a sa propre branche.
- Un push sur une branche `claude/**` lance la CI (types, tests, parcours navigateur) sur le résultat
  fusionné avec `main` ; verte, elle fusionne dans `main`. L'édition hébergée reprend alors `main` et Vercel déploie la
  production depuis elle (#105). Étiquette `hold` sur la pull request pour retenir une livraison.
- Les migrations (`infra/migrations`) s'appliquent au déploiement de production : jamais modifier une migration déjà
  appliquée, en ajouter une nouvelle. Préversions et production partagent la base tant que #51 n'est pas fait.

## Versions

- Chaque changement visible ajoute une ligne sous « Non publié » dans `CHANGELOG.md` (Ajouté, Modifié, Corrigé, Retiré),
  avec le numéro de l'issue.
- Publier une version : section `## [x.y.z] — date` dans le CHANGELOG et même version dans le `package.json` racine.
  La CI crée l'étiquette `vx.y.z` et la release GitHub une fois sur `main`. Versionnage sémantique ; 1.0.0 = lancement
  public avec la facturation.
- Avant la 1.0 : `0.MINEUR.0` pour un ajout ou un changement qui demande quelque chose à qui installe (listé sous
  « À faire en mettant à jour »), `0.x.CORRECTIF` pour des corrections seules. On publie tout de suite après un
  changement qui demande quelque chose à qui installe, sinon au moins une fois par semaine où « Non publié » n'est pas
  vide. Les notes disent ce qui change depuis la version précédente : un ajout retiré avant publication n'y reste pas.

## Code

- Textes de l'interface en français dans `t()`, traduction anglaise dans `apps/web/lib/i18n/en` (vérifié par
  `pnpm --filter @dexlane/web test`). Textes des e-mails dans `packages/email/src/i18n/fr.ts` et `en.ts`, de même forme
  (vérifié par les tests du paquet). L'internationalisation se suit dans l'issue chapeau #216.
- Avant de pousser : `pnpm typecheck` et `pnpm test` (base de test : `TEST_DATABASE_URL`).
- Ce dépôt est le cœur : une installation sert une boutique. Ce qui ne sert qu'à l'édition hébergée (site public,
  puis comptes multiples, forfaits, facturation) n'y entre pas ; elle s'y accroche par `apps/web/config/edition.ts`
  (#105). Un réglage nouveau s'y ajoute avec sa valeur pour une installation.
- Fonctionnalité en test (accès anticipé, #97) : `BETA_FEATURES` (`packages/shared/src/beta.ts`), `requireBeta` côté API,
  `<Beta feature="…">` côté interface ; elle quitte la liste à son lancement.
- `apps/web/AGENTS.md` : la version de Next.js utilisée a ses propres conventions, lire sa doc locale.

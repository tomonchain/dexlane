/*
 * Fonctionnalités en test (#97). Les comptes en accès anticipé (avantage du niveau 3, ou ouvert par l'administration)
 * les voient avant les autres. Une fonctionnalité en test :
 *   - figure ici, avec un nom et une description (en français ; leur traduction anglaise est vérifiée par
 *     `pnpm --filter @dexlane/web test`) ;
 *   - est gardée côté API par `requireBeta(sql, id)` (@dexlane/insights) : 403 BETA_ONLY sinon ;
 *   - est montrée côté interface dans `<Beta feature="id">` (apps/web/components/beta.tsx), avec le badge « En test ».
 * À son lancement pour tous, elle quitte cette liste, et ses gardes avec elle.
 */

export interface BetaFeature {
  id: string;
  name: string;
  description: string;
  /** Date d'entrée en test (AAAA-MM-JJ). */
  since: string;
}

export const BETA_FEATURES: BetaFeature[] = [
  {
    id: "ebay-deals",
    name: "Bonnes affaires eBay",
    description: "Les annonces eBay des cartes suivies, comparées au prix de vente de leur état : une alerte dès qu'une carte est assez sous ce prix.",
    since: "2026-11-29",
  },
  {
    id: "buying",
    name: "Achats",
    description: "Les cartes à surveiller avant d'acheter, avec un prix cible, et les bonnes affaires du moment sur les cartes de plus de 10 €.",
    since: "2026-12-01",
  },
  {
    id: "currencies",
    name: "Autres devises",
    description: "Le pays et la devise du compte : prix, coûts et ventes dans une autre monnaie que l'euro. Ils se choisissent dans l'assistant de démarrage ou dans Réglages › Boutique et documents, avant le premier prix. Les prix suggérés partent des cotes de Cardmarket ou de TCGplayer, converties au taux du jour. Les sites eBay hors zone euro : eBay.com, eBay.co.uk, eBay.ca et eBay.com.au.",
    since: "2026-12-04",
  },
  {
    id: "cardtrader",
    name: "CardTrader",
    description: "CardTrader en réel : le compte du vendeur connecté par son jeton personnel, ses cartes publiées sur CardTrader avec un prix et une quantité qui suivent le stock, ses commandes importées dans Ventes. Les lots et les cartes gradées n'y vont pas encore.",
    since: "2026-12-05",
  },
];

export const betaFeature = (id: string): BetaFeature | undefined => BETA_FEATURES.find((f) => f.id === id);

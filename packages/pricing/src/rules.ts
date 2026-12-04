import type { CardCondition } from "@dexlane/inventory";
import { DEFAULT_CURRENCY, defaultAmount } from "@dexlane/shared";
import type { PriceSourceId } from "./reference";

export type QuoteType = "SOLD_AVG_7D" | "SOLD_AVG_30D" | "SOLD_AVG_1D" | "MARKET" | "LISTED_TREND" | "LISTED_LOW";
/**
 * Ce que la source rapporte des ventes réalisées : chez Cardmarket, les moyennes sur 7 jours, 30 jours et la veille ;
 * chez TCGplayer, son « prix du marché », calculé d'après ses ventes récentes (#220).
 */
export const SALE_QUOTES = ["SOLD_AVG_7D", "SOLD_AVG_30D", "SOLD_AVG_1D", "MARKET"] as const;
export type SaleQuoteType = (typeof SALE_QUOTES)[number];
export const QUOTE_TYPES: QuoteType[] = [...SALE_QUOTES, "LISTED_TREND", "LISTED_LOW"];
/** Les cotes que Cardmarket publie, en euros. */
export const CARDMARKET_QUOTES: QuoteType[] = ["SOLD_AVG_7D", "SOLD_AVG_30D", "SOLD_AVG_1D", "LISTED_TREND", "LISTED_LOW"];
/** Ce qui fonde un prix estimé : l'estimation d'après les ventes réussies, ou à défaut une cote d'annonces. */
export type ReferenceType = QuoteType | "SOLD_ESTIMATE";

export type OfferCategory = "BULK" | "LOT" | "SINGLE" | "PREMIUM" | "REVIEW";
export type PriceSource = "NONE" | "AUTO" | "MANUAL";

/**
 * Motifs de revue. Les motifs bloquants empêchent de poser un prix automatiquement et classent l'offre « à revoir » ;
 * les autres sont des signalements sur un prix déjà décidé.
 */
export type PriceReason =
  | "NO_REFERENCE"        // aucune cotation pour cette variante
  | "STALE_REFERENCE"     // cotation trop ancienne
  | "AMBIGUOUS_REFERENCE" // cotation partagée avec une autre variante
  | "VARIANT_INCOMPLETE"  // variante à confirmer dans le catalogue
  | "GREY_ZONE"           // (ancien motif, plus émis) entre lot et vente à l'unité
  | "BELOW_COST"          // le prix décidé ne couvre plus le coût d'achat
  | "HELD_AT_COST"        // le marché est sous le prix d'achat : prix tenu au coût, vente plus lente
  | "PREMIUM_NOT_UNIQUE"  // valeur premium sur une offre interchangeable : à individualiser
  | "SELL_IN_LOT"         // le marché est sous le prix minimum rentable d'une vente seule : à vendre en lot (#162)
  | "DRIFT";              // le prix décidé s'écarte de la suggestion actuelle

export const BLOCKING_REASONS: ReadonlySet<PriceReason> = new Set([
  "NO_REFERENCE", "STALE_REFERENCE", "AMBIGUOUS_REFERENCE", "VARIANT_INCOMPLETE", "BELOW_COST",
]);

/**
 * Où se placer dans la fourchette du marché :
 * FAST — au prix qui part tout de suite ; BALANCED — entre ce prix et le plus haut que le marché soutient ; MARGIN — au plus haut.
 */
export type PricingStrategy = "FAST" | "BALANCED" | "MARGIN";
export const STRATEGIES: PricingStrategy[] = ["FAST", "BALANCED", "MARGIN"];

/** Statut du vendeur sur la marketplace : il décide des frais qu'elle prend (#162). */
export type SellerStatus = "PRIVATE" | "PROFESSIONAL";
export const SELLER_STATUSES: SellerStatus[] = ["PRIVATE", "PROFESSIONAL"];

/** Frais de la marketplace sur une vente. */
export interface MarketplaceFees {
  /** Commission sur le prix de vente, en centièmes de pour cent (1122 = 11,22 %), TVA comprise. */
  feeBasisPoints: number;
  /** Frais fixes par vente, TVA comprise. */
  feePerSaleCents: number;
  /** Frais d'insertion par annonce. */
  feePerListingCents: number;
}

/**
 * Frais d'eBay.fr pour les cartes à collectionner, fin 2026, à vérifier sur la page des frais d'eBay. Professionnel :
 * 9 % + 0,35 % de frais réglementaires, TVA de 20 % comprise, et 0,35 € HT par commande. Particulier de l'EEE : ni
 * commission ni frais par commande ; 0,35 € par annonce seulement au-delà de 150 annonces par mois (non compté ici).
 */
export const FEE_PRESETS: Record<SellerStatus, MarketplaceFees> = {
  PROFESSIONAL: { feeBasisPoints: 1122, feePerSaleCents: 42, feePerListingCents: 0 },
  PRIVATE: { feeBasisPoints: 0, feePerSaleCents: 0, feePerListingCents: 0 },
};

/**
 * Frais de départ d'eBay hors zone euro, par pays du site et dans sa devise (#221) : cartes à collectionner, fin 2026,
 * taxes comprises quand eBay les ajoute. Valeurs indicatives, à vérifier sur la page des frais du site ; le vendeur
 * les corrige dans Prix. eBay.com et eBay.ca : 13,25 % du total de la vente et 0,40 $ par commande au-dessus de 10 $
 * (0,30 $ en dessous), sans distinction de statut. eBay.co.uk : professionnel 10,9 % et 0,40 £ par commande, TVA de
 * 20 % en sus ; particulier sans frais de vente. eBay.com.au : 13,4 % et 0,30 A$ par commande, TPS de 10 % en sus sur
 * ce dernier.
 */
export const SITE_FEES: Record<string, { currency: string; fees: Record<SellerStatus, MarketplaceFees> }> = {
  US: { currency: "USD", fees: { PROFESSIONAL: { feeBasisPoints: 1325, feePerSaleCents: 40, feePerListingCents: 0 }, PRIVATE: { feeBasisPoints: 1325, feePerSaleCents: 40, feePerListingCents: 0 } } },
  CA: { currency: "CAD", fees: { PROFESSIONAL: { feeBasisPoints: 1325, feePerSaleCents: 40, feePerListingCents: 0 }, PRIVATE: { feeBasisPoints: 1325, feePerSaleCents: 40, feePerListingCents: 0 } } },
  GB: { currency: "GBP", fees: { PROFESSIONAL: { feeBasisPoints: 1308, feePerSaleCents: 48, feePerListingCents: 0 }, PRIVATE: { feeBasisPoints: 0, feePerSaleCents: 0, feePerListingCents: 0 } } },
  AU: { currency: "AUD", fees: { PROFESSIONAL: { feeBasisPoints: 1340, feePerSaleCents: 33, feePerListingCents: 0 }, PRIVATE: { feeBasisPoints: 1340, feePerSaleCents: 33, feePerListingCents: 0 } } },
};

/**
 * Frais proposés par statut du vendeur pour un site eBay (son pays) et la devise du compte : ceux du site quand le
 * compte vend dans sa devise, sinon ceux d'eBay.fr, à l'ordre de grandeur de la devise.
 */
export function feePresets(country: string, currency: string): Record<SellerStatus, MarketplaceFees> {
  const site = SITE_FEES[country];
  if (site?.currency === currency) return site.fees;
  if (currency === DEFAULT_CURRENCY) return FEE_PRESETS;
  const scaled = (fees: MarketplaceFees): MarketplaceFees => ({
    feeBasisPoints: fees.feeBasisPoints, feePerSaleCents: defaultAmount(fees.feePerSaleCents, currency), feePerListingCents: defaultAmount(fees.feePerListingCents, currency),
  });
  return { PROFESSIONAL: scaled(FEE_PRESETS.PROFESSIONAL), PRIVATE: scaled(FEE_PRESETS.PRIVATE) };
}

export interface PricingSettings extends MarketplaceFees {
  /** Arbitrage entre vitesse de vente et marge. */
  strategy: PricingStrategy;
  /** Statut du vendeur : pré-remplit les frais ci-dessous, qui restent modifiables. */
  sellerStatus: SellerStatus;
  /** Au-delà, la cotation est jugée périmée (spec : « prix non publiable si donnée trop ancienne »). */
  maxAgeDays: number;
  /** Part de la référence retenue selon l'état, en pourcentage (la source ne distingue pas les états). */
  conditionPercent: Record<CardCondition, number>;
  /** Seuils de catégorie sur le prix estimé, en centimes (spec 4.3, valeurs indicatives de départ). */
  bulkBelowCents: number;
  lotBelowCents: number;
  singleFromCents: number;
  premiumFromCents: number;
  /** Prix plancher = cette part du prix cible… */
  floorPercent: number;
  /** …sans descendre sous le coût moyen, majoré de cette marge pour les ventes à l'unité. */
  minMarginCents: number;
  /** Écart entre prix décidé et suggestion au-delà duquel l'offre revient en revue. */
  driftPercent: number;
  /** À partir de ce montant, les prix calculés sont arrondis au pas ci-dessous (612,37 € → 612 €). */
  roundFromCents: number;
  /** Pas d'arrondi, en centimes : 100 = à l'euro, 500 = aux 5 euros. */
  roundStepCents: number;
}

/** Règles de départ d'un compte en euros ; `defaultSettings` les donne pour une autre devise. */
export const DEFAULT_SETTINGS: PricingSettings = {
  strategy: "BALANCED",
  // Par prudence, les frais d'un professionnel : un prix trop bas coûte plus qu'un prix un peu haut.
  sellerStatus: "PROFESSIONAL",
  ...FEE_PRESETS.PROFESSIONAL,
  maxAgeDays: 14,
  conditionPercent: { MT: 100, NM: 100, EX: 80, GD: 65, LP: 50, PL: 35, PO: 20 },
  bulkBelowCents: 100,
  lotBelowCents: 500,
  singleFromCents: 1500,
  premiumFromCents: 10000,
  floorPercent: 80,
  minMarginCents: 50,
  driftPercent: 20,
  roundFromCents: 1000,
  roundStepCents: 100,
};

/** Les montants des règles de départ, à l'ordre de grandeur de la devise du compte (1 € → $1, ¥100, 10 kr) (#220). */
const AMOUNT_SETTINGS = ["feePerSaleCents", "feePerListingCents", "bulkBelowCents", "lotBelowCents", "singleFromCents", "premiumFromCents", "minMarginCents", "roundFromCents", "roundStepCents"] as const;
export function defaultSettings(currency: string, country = ""): PricingSettings {
  if (currency === DEFAULT_CURRENCY) return DEFAULT_SETTINGS;
  const scaled = Object.fromEntries(AMOUNT_SETTINGS.map((key) => [key, Math.max(defaultAmount(DEFAULT_SETTINGS[key], currency), key === "roundStepCents" ? 1 : 0)]));
  // Les frais de départ sont ceux du site eBay du pays du compte quand il vend dans sa devise (#221).
  return { ...DEFAULT_SETTINGS, ...scaled, ...feePresets(country, currency).PROFESSIONAL };
}

export interface Quote {
  quoteType: QuoteType;
  /** Dans la devise du compte : la cote de la source, convertie s'il le faut. */
  amountCents: number;
  observedAt: Date;
  /** La source ne distingue pas cette variante d'une autre (même produit, même prix). */
  variantAmbiguous: boolean;
  /** D'où vient la cote (Cardmarket quand rien n'est dit) et, si elle a été convertie, le jour du taux (#220). */
  source?: PriceSourceId;
  rateDay?: string | null;
}

export interface PricingInput {
  condition: CardCondition;
  isUnique: boolean;
  variantIncomplete: boolean;
  /** Coût unitaire moyen des cartes en stock de cette offre ; 0 si inconnu. */
  averageCostCents: number;
  /** Dernière cotation connue par type. */
  quotes: Quote[];
  current: { priceSource: PriceSource; targetPriceCents: number | null };
  now: Date;
  /** Fournitures d'un envoi d'une carte seule (sleeve, top-loader, enveloppe) ; 0 si inconnues. */
  saleCostCents?: number;
}

export interface Reference extends Omit<Quote, "quoteType" | "source" | "rateDay"> {
  quoteType: ReferenceType;
  ageDays: number;
  source: PriceSourceId;
  /** Jour du taux de change quand la cote a été convertie dans la devise du compte ; null sinon. */
  rateDay: string | null;
}

/**
 * Fiabilité d'une estimation d'après les ventes :
 * HIGH — des ventes cette semaine et ce mois, à des prix proches ; MEDIUM — le prix bouge entre le mois et la semaine ;
 * LOW — une seule période renseignée (peu de ventes).
 */
export type SalesConfidence = "HIGH" | "MEDIUM" | "LOW";

/** Prix estimé d'après les ventes réussies (toutes langues et tous états confondus, comme la source). */
export interface SalesEstimate {
  cents: number;
  confidence: SalesConfidence;
  /** Moyennes de ventes relevées, pour montrer d'où vient le chiffre. */
  sales: { quoteType: SaleQuoteType; amountCents: number }[];
}

/** Ce que le marché dit d'une carte (état « comme neuf »). */
export interface MarketBand {
  /** Prix du marché : l'estimation d'après les ventes ; à défaut de vente récente, la tendance puis l'annonce la moins chère. */
  marketCents: number;
  /** Prix auquel la carte se vend sans attendre : la plus basse des moyennes de ventes, bornée autour du prix du marché. */
  liquidCents: number;
  /** Plus haut prix que les ventes soutiennent encore, borné de la même façon. */
  richCents: number;
  /** Annonce la moins chère du moment, si connue. */
  lowCents: number | null;
}

export interface PricingResult {
  reference: Reference | null;
  market: MarketBand | null;
  /** Estimation d'après les ventes réussies ; null quand la source ne rapporte aucune vente récente. */
  sales: SalesEstimate | null;
  /** Prix estimé pour cet état : position dans la fourchette du marché × coefficient d'état, jamais sous le coût. */
  suggestedCents: number | null;
  /** Catégorie selon les seuils, sans tenir compte des motifs de revue. */
  tier: Exclude<OfferCategory, "REVIEW"> | null;
  /** Catégorie retenue : « REVIEW » dès qu'un motif bloquant existe. */
  category: OfferCategory;
  floorCents: number | null;
  /** Prix sous lequel une vente à l'unité ne couvre pas coût, fournitures, frais et marge minimale (#162). */
  minimumSingleCents: number | null;
  reasons: PriceReason[];
}

const DAY_MS = 24 * 3600 * 1000;

export function tierOf(priceCents: number, s: PricingSettings): Exclude<OfferCategory, "REVIEW"> {
  if (priceCents < s.bulkBelowCents) return "BULK";
  if (priceCents < s.lotBelowCents) return "LOT";
  if (priceCents < s.premiumFromCents) return "SINGLE";
  return "PREMIUM";
}

/** Arrondit un prix calculé au pas configuré, à partir du seuil ; en dessous, il reste au centime. */
export function roundPrice(cents: number, s: PricingSettings): number {
  if (s.roundStepCents <= 1 || cents < s.roundFromCents) return cents;
  return Math.round(cents / s.roundStepCents) * s.roundStepCents;
}

/** Frais de la marketplace sur une vente à ce prix. */
export function feesFor(priceCents: number, s: MarketplaceFees): number {
  return Math.round((priceCents * s.feeBasisPoints) / 10_000) + s.feePerSaleCents + s.feePerListingCents;
}

/** Ce qu'il reste d'une vente à l'unité, une fois payés les frais, les fournitures et le prix d'achat. */
export function netForSingle(priceCents: number, averageCostCents: number, saleCostCents: number, s: PricingSettings): number {
  return priceCents - feesFor(priceCents, s) - saleCostCents - averageCostCents;
}

/**
 * Prix minimum rentable d'une vente à l'unité : il couvre le prix d'achat, les fournitures d'un envoi, les frais de la
 * marketplace et la marge minimale (#162). Sous ce prix, la carte se vend mieux en lot.
 */
export function minimumSingleCents(averageCostCents: number, saleCostCents: number, s: PricingSettings): number {
  const fixed = averageCostCents + saleCostCents + s.feePerSaleCents + s.feePerListingCents + s.minMarginCents;
  return Math.ceil((fixed * 10_000) / (10_000 - s.feeBasisPoints));
}

/**
 * Prix plancher : une part du prix cible, sans descendre sous le coût. Pour une vente à l'unité, le plancher est le
 * prix minimum rentable (frais et fournitures compris) ; exigé sur des cartes à quelques centimes, il enverrait tout
 * le vrac en revue : le vrac et les lots n'ont que le coût pour plancher.
 */
export function floorFor(targetCents: number, averageCostCents: number, s: PricingSettings, category: OfferCategory | null, saleCostCents = 0): number {
  const fromTarget = roundPrice(Math.round((targetCents * s.floorPercent) / 100), s);
  const single = category === "SINGLE" || category === "PREMIUM";
  const fromCost = single ? minimumSingleCents(averageCostCents, saleCostCents, s) : averageCostCents;
  return Math.max(fromTarget, fromCost);
}

/** Une semaine atypique ne déplace pas l'estimation de plus de 20 % par rapport aux ventes du mois. */
const WEEK_SWAY = 0.2;
/** « Vendre vite » et « marge » restent à 15 % au plus du prix des ventes. */
const BAND_SPREAD = 0.15;
/** Au-delà de cet écart entre la semaine et le mois, le prix est jugé en mouvement. */
const STABLE_GAP = 0.2;
/** « Vendre vite » s'aligne sur l'annonce la moins chère, sans brader de plus de 10 % sous la valeur liquide. */
const FAST_UNDERCUT = 0.9;
/** Les cotes d'un même relevé portent la même date ; une cote plus ancienne n'a pas été confirmée par le dernier relevé. */
const SAME_READING_MS = 36 * 3600 * 1000;

/**
 * Cotes du dernier relevé seulement. La source omet une moyenne de ventes quand il n'y a pas eu de vente sur la période :
 * une vieille moyenne restée en base ne doit pas passer pour une vente récente.
 */
export function latestReading(quotes: Quote[]): Quote[] {
  const valid = quotes.filter((q) => q.amountCents > 0);
  const newest = Math.max(...valid.map((q) => q.observedAt.getTime()));
  return valid.filter((q) => newest - q.observedAt.getTime() <= SAME_READING_MS);
}

/**
 * Estimation d'après les ventes réussies. Les ventes du mois donnent la base (le plus de ventes, donc le plus stable),
 * celles de la semaine la direction : l'estimation est à mi-chemin, sans s'écarter de plus de 20 % du mois.
 * La moyenne de la veille repose sur trop peu de ventes pour compter : elle est montrée, et ne sert que seule.
 */
export function salesEstimate(quotes: Quote[]): SalesEstimate | null {
  const reading = latestReading(quotes);
  const sales = SALE_QUOTES.flatMap((quoteType) => {
    const found = reading.find((q) => q.quoteType === quoteType);
    return found ? [{ quoteType, amountCents: found.amountCents }] : [];
  });
  const amount = (type: SaleQuoteType) => sales.find((s) => s.quoteType === type)?.amountCents ?? null;
  const [week, month, day, market] = [amount("SOLD_AVG_7D"), amount("SOLD_AVG_30D"), amount("SOLD_AVG_1D"), amount("MARKET")];
  if (week !== null && month !== null) {
    const cents = Math.round(Math.min(Math.max((week + month) / 2, month * (1 - WEEK_SWAY)), month * (1 + WEEK_SWAY)));
    return { cents, confidence: Math.abs(week - month) <= STABLE_GAP * Math.max(week, month) ? "HIGH" : "MEDIUM", sales };
  }
  // Le prix du marché de TCGplayer résume déjà ses ventes récentes : un seul chiffre, pris tel quel.
  const only = month ?? week ?? market ?? day;
  return only === null ? null : { cents: only, confidence: "LOW", sales };
}

/**
 * Fourchette du marché à partir du dernier relevé : centrée sur l'estimation d'après les ventes, bornée par les moyennes
 * de la semaine et du mois. Sans vente récente, la tendance puis l'annonce la moins chère servent de repère.
 */
export function marketBand(quotes: Quote[]): MarketBand | null {
  const reading = latestReading(quotes);
  const amount = (type: QuoteType) => reading.find((q) => q.quoteType === type)?.amountCents ?? null;
  const low = amount("LISTED_LOW");
  const estimate = salesEstimate(reading);
  if (!estimate) {
    const fallback = amount("LISTED_TREND") ?? low;
    return fallback === null ? null : { marketCents: fallback, liquidCents: fallback, richCents: fallback, lowCents: low };
  }
  const periods = estimate.sales.filter((s) => s.quoteType !== "SOLD_AVG_1D" || estimate.sales.length === 1).map((s) => s.amountCents);
  return {
    marketCents: estimate.cents,
    liquidCents: Math.max(Math.min(...periods), Math.round(estimate.cents * (1 - BAND_SPREAD))),
    richCents: Math.min(Math.max(...periods), Math.round(estimate.cents * (1 + BAND_SPREAD))),
    lowCents: low,
  };
}

/** Prix de marché (état « comme neuf ») selon la stratégie. */
export function marketPrice(band: MarketBand, strategy: PricingStrategy): number {
  if (strategy === "MARGIN") return band.richCents;
  if (strategy === "BALANCED") return band.marketCents;
  const undercut = band.lowCents !== null && band.lowCents < band.liquidCents;
  return undercut ? Math.max(band.lowCents!, Math.round(band.liquidCents * FAST_UNDERCUT)) : band.liquidCents;
}

/**
 * Ce qui fonde le prix, avec sa date : l'estimation d'après les ventes quand il y en a, sinon la tendance, sinon l'annonce
 * la moins chère. Sa date et son ambiguïté sont celles du relevé.
 */
export function pickReference(quotes: Quote[], now: Date): Reference | null {
  const reading = latestReading(quotes);
  const estimate = salesEstimate(reading);
  const used = estimate
    ? reading.filter((q) => (SALE_QUOTES as readonly string[]).includes(q.quoteType))
    : reading.filter((q) => q.quoteType === "LISTED_TREND").concat(reading.filter((q) => q.quoteType === "LISTED_LOW")).slice(0, 1);
  if (used.length === 0) return null;
  const observedAt = new Date(Math.min(...used.map((q) => q.observedAt.getTime())));
  return {
    quoteType: estimate ? "SOLD_ESTIMATE" : used[0]!.quoteType,
    amountCents: estimate ? estimate.cents : used[0]!.amountCents,
    observedAt,
    variantAmbiguous: used.some((q) => q.variantAmbiguous),
    source: used[0]!.source ?? "cardmarket",
    rateDay: used[0]!.rateDay ?? null,
    ageDays: Math.max(0, Math.floor((now.getTime() - observedAt.getTime()) / DAY_MS)),
  };
}

/** Arrondi au pas supérieur : un plancher de coût ne s'arrondit jamais vers le bas. */
function roundUpPrice(cents: number, s: PricingSettings): number {
  if (s.roundStepCents <= 1 || cents < s.roundFromCents) return cents;
  return Math.ceil(cents / s.roundStepCents) * s.roundStepCents;
}

/**
 * Cœur du moteur de règles : pur, sans base ni horloge implicite, donc entièrement testable.
 * Ne décide jamais d'un prix à la place de l'opérateur quand un doute existe — il le signale.
 */
export function computePricing(input: PricingInput, s: PricingSettings): PricingResult {
  const reference = pickReference(input.quotes, input.now);
  const reasons: PriceReason[] = [];

  if (!reference) {
    reasons.push("NO_REFERENCE");
    if (input.variantIncomplete) reasons.push("VARIANT_INCOMPLETE");
    return { reference: null, market: null, sales: null, suggestedCents: null, tier: null, category: "REVIEW", floorCents: null, minimumSingleCents: null, reasons: onlyDriftIfManual(input, reasons) };
  }

  // 1. Le marché : où la carte se vend, selon la stratégie, ramené à l'état de l'exemplaire.
  const market = marketBand(input.quotes)!;
  const atCondition = Math.max(1, Math.round((marketPrice(market, s.strategy) * s.conditionPercent[input.condition]) / 100));
  // 2. Ce que doit rapporter une vente à l'unité : prix d'achat, fournitures, frais de la marketplace et marge (#162).
  const saleCost = input.saleCostCents ?? 0;
  const minimumSingle = minimumSingleCents(input.averageCostCents, saleCost, s);
  const atMarket = roundPrice(atCondition, s);
  let suggestedCents: number;
  let held = false;
  let sellInLot = false;
  if (atMarket >= minimumSingle) {
    suggestedCents = atMarket;
  } else if (atMarket >= minimumSingleCents(0, saleCost, s) && !["BULK", "LOT"].includes(tierOf(minimumSingle, s))) {
    // Une carte qui se vend à l'unité, dont le marché couvre les frais mais pas le prix d'achat : prix tenu au minimum
    // rentable, elle se vendra moins vite.
    held = true;
    suggestedCents = roundUpPrice(minimumSingle, s);
  } else {
    // Même sans prix d'achat, une vente seule ne couvrirait pas frais et fournitures : sa valeur de marché, jamais sous
    // son prix d'achat, pour la mettre en lot.
    held = input.averageCostCents > atMarket;
    suggestedCents = held ? roundUpPrice(input.averageCostCents, s) : atMarket;
    sellInLot = true;
  }
  const byPrice = tierOf(suggestedCents, s);
  const tier = sellInLot && (byPrice === "SINGLE" || byPrice === "PREMIUM") ? "LOT" : byPrice;

  if (reference.ageDays > s.maxAgeDays) reasons.push("STALE_REFERENCE");
  if (reference.variantAmbiguous) reasons.push("AMBIGUOUS_REFERENCE");
  if (input.variantIncomplete) reasons.push("VARIANT_INCOMPLETE");
  if (held) reasons.push("HELD_AT_COST");
  if (sellInLot) reasons.push("SELL_IN_LOT");
  if (tier === "PREMIUM" && !input.isUnique) reasons.push("PREMIUM_NOT_UNIQUE");

  // Le plancher et l'écart se jugent sur le prix décidé s'il existe, sinon sur la suggestion.
  const decided = input.current.targetPriceCents ?? suggestedCents;
  const floorCents = floorFor(decided, input.averageCostCents, s, tier, saleCost);
  if (floorCents > decided) reasons.push("BELOW_COST");
  if (input.current.targetPriceCents !== null && input.current.priceSource !== "NONE") {
    const gap = Math.abs(suggestedCents - input.current.targetPriceCents) * 100;
    if (gap > s.driftPercent * input.current.targetPriceCents) reasons.push("DRIFT");
  }

  const kept = onlyDriftIfManual(input, reasons);
  return {
    reference,
    market,
    sales: salesEstimate(input.quotes),
    suggestedCents,
    tier,
    category: kept.some((r) => BLOCKING_REASONS.has(r)) ? "REVIEW" : tier,
    floorCents,
    minimumSingleCents: minimumSingle,
    reasons: kept,
  };
}

/** Un prix décidé à la main a déjà été revu : seul un écart notable avec le marché le ramène en revue. */
function onlyDriftIfManual(input: PricingInput, reasons: PriceReason[]): PriceReason[] {
  return input.current.priceSource === "MANUAL" ? reasons.filter((r) => r === "DRIFT" || r === "BELOW_COST") : reasons;
}

/** Ce qui ne va pas dans des règles de prix : `reason` pour l'interface (#224), `message` pour les journaux. */
export function settingsProblem(s: PricingSettings): { reason: string; message: string } | null {
  const ints = [
    s.feeBasisPoints, s.feePerSaleCents, s.feePerListingCents, s.maxAgeDays, s.bulkBelowCents, s.lotBelowCents, s.singleFromCents, s.premiumFromCents, s.floorPercent, s.minMarginCents,
    s.driftPercent, s.roundFromCents, s.roundStepCents, ...Object.values(s.conditionPercent),
  ];
  if (!ints.every((n) => Number.isInteger(n) && n >= 0)) return { reason: "NOT_INTEGERS", message: "all values must be non-negative integers" };
  if (!STRATEGIES.includes(s.strategy)) return { reason: "STRATEGY", message: "unknown pricing strategy" };
  if (!SELLER_STATUSES.includes(s.sellerStatus)) return { reason: "SELLER_STATUS", message: "unknown seller status" };
  if (s.feeBasisPoints > 5000 || s.feePerSaleCents > 10_000 || s.feePerListingCents > 10_000) return { reason: "FEES", message: "fees: at most 50 % and 100 € per sale or listing" };
  if (!(s.bulkBelowCents <= s.lotBelowCents && s.lotBelowCents <= s.singleFromCents && s.singleFromCents <= s.premiumFromCents)) {
    return { reason: "THRESHOLDS", message: "thresholds must be increasing: bulk ≤ lot ≤ single ≤ premium" };
  }
  if (s.maxAgeDays < 1 || s.floorPercent > 100 || s.driftPercent < 1) return { reason: "LIMITS", message: "maxAgeDays ≥ 1, floorPercent ≤ 100, driftPercent ≥ 1" };
  if (Object.values(s.conditionPercent).some((p) => p < 1 || p > 200)) return { reason: "CONDITION_PERCENT", message: "condition percentages must be between 1 and 200" };
  if (s.roundStepCents < 1) return { reason: "ROUND_STEP", message: "roundStepCents must be at least 1" };
  return null;
}
export const validateSettings = (s: PricingSettings): string | null => settingsProblem(s)?.message ?? null;

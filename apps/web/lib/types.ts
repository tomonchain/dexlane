import type { Candidate, CandidateVariant, CatalogHit as CatalogHitRow, CatalogSetCard as SetCard, CatalogSetDetail as SetDetail, CatalogSetSummary, SyncStats } from "@dexlane/catalog";
import type {
  AcquisitionLotRow, CardCondition, InventoryRow, InventorySummary, LocationSummary, MovementRow, OrderDetail as OrderDetailRow, PhotoKind, PhotoRow,
  OrderStage, OrderSummary as OrderSummaryRow, Carrier, ReceivedBulk, ReceivedPosition, SalesTotals, SellableOffer as SellableOfferRow,
  ShippingMode, ShippingCosts, StockSupplyCost, Supply as SupplyRow, SupplyMovement as SupplyMovementRow, SupplyUsage, SupplyList as SupplyListRow, MovementPage as MovementPageRow, MovementKind, MovementCategory,
} from "@dexlane/inventory";
import type {
  Activity as ActivityRow, CardDetail as CardDetailRow, ChannelId, ChannelMode, ChannelState as ChannelStateRow, ListingBlocker, ListingOffer as ListingOfferRow, ListingSettings,
  EbayAccountOptions, EbayProfileView, EbaySettings, EbayShippingService,
  ListingState as ListingStateRow, PhotoStyle, PlanResult, PublishNowResult, Schedule as ScheduleRow, StockDetail as StockDetailRow, StockFacets, StockPage as StockPageRow, StockRow as StockRowRaw, StockStatus,
} from "@dexlane/listings";
import type {
  AlertSettings, Dashboard as DashboardRow, SalesInsights as SalesInsightsRow, OfferPricing as PricingRow, PriceMove as PriceMoveRow, PriceMoves as PriceMovesRow, PricingSettings,
  Deal as DealRow, EbayWatch as EbayWatchRow, PriceHistory as PriceHistoryRow, TopCard as TopCardRow, VariantQuote as Quote, WatchedCard as WatchedCardRow,
} from "@dexlane/pricing";
import type { CardReadingRaw, RecognitionUsage, ScanBatch as ScanBatchRow, ScanItem as ScanItemRow } from "@dexlane/scan";

/** Forme d'un objet du serveur une fois passé par JSON (les dates deviennent des chaînes). */
type Json<T> = T extends Date ? string : T extends (infer U)[] ? Json<U>[] : T extends object ? { [K in keyof T]: Json<T[K]> } : T;

export type { Candidate, CandidateVariant, CardCondition, InventorySummary };
export type Position = Json<InventoryRow>;
export type Photo = Json<PhotoRow>;
export type PositionDetail = Position & { movements: Json<MovementRow>[]; photos: Photo[] };
/** Photo déposée dans le stockage, pas encore rattachée à une position. */
export interface StoredPhoto {
  id: string;
  url: string;
  kind: PhotoKind;
}
export type Movement = Json<MovementRow>;
export type Location = Json<LocationSummary>;
export type AcquisitionLot = Json<AcquisitionLotRow>;
export type OfferPricing = Json<PricingRow>;
export type VariantQuote = Json<Quote>;
export type PriceHistory = Json<PriceHistoryRow>;
export type WatchedCard = Json<WatchedCardRow>;
export type Deal = Json<DealRow>;
/** Scanner de bonnes affaires eBay (en test) : réglages et affaires de chaque carte suivie. */
export type EbayWatch = Json<EbayWatchRow>;
export interface EbayDeals { configured: boolean; discountPercent: number; watches: EbayWatch[] }
/** Bandeau d'annonce de l'installation (#132) ; `id` change avec son contenu. */
export interface InstanceNotice { id: string; message: string; level: "info" | "warning"; until: string | null }
/** Réglages de l'installation (#132). */
export interface InstanceSettings {
  notice: { message: string; level: "info" | "warning"; until: string | null } | null;
  earlyAccess: { all: boolean; newAccounts: boolean };
  updatedAt: string | null;
  updatedBy: string | null;
}
/** Une clé d'API de l'installation (#137) : jamais sa valeur, seulement d'où elle vient et ses derniers caractères. */
export interface InstanceSecret {
  name: string;
  group: string;
  label: string;
  kind: "secret" | "text" | "choice";
  help: string | null;
  choices: string[] | null;
  source: "app" | "environment" | null;
  preview: string | null;
  unreadable: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
}
export interface InstanceSecrets { encryption: "dedicated" | "installation-token"; secrets: InstanceSecret[] }
/** Statistiques anonymes de l'installation (#131) : état de l'envoi et rapport, tel quel. */
export interface TelemetryInfo {
  enabled: boolean;
  /** Le rapport irait au service lui-même (édition hébergée) : il n'est pas envoyé. */
  self: boolean;
  endpoint: string;
  instanceId: string;
  lastSentAt: string | null;
  lastTryAt: string | null;
  lastStatus: string | null;
  report: Record<string, unknown>;
}
export type TopCard = Json<TopCardRow>;
/** Une variante trouvée par la recherche libre, avec son prix et son suivi éventuel. */
export type CatalogHit = Json<CatalogHitRow> & { estimate: VariantEstimate | null; watchedId: string | null };
export interface DealList { deals: Deal[]; examined: number; freshDays: number; minCents: number; minDiscount: number }
/** Estimation d'après les ventes réussies, telle que l'API la sert partout (stock, prix, catalogue, saisie). */
export interface SalesEstimate { cents: number; confidence: "HIGH" | "MEDIUM" | "LOW"; sales: { quoteType: string; amountCents: number }[] }
export type { PricingSettings };
export type Received = Json<ReceivedPosition> & { pricing: OfferPricing | null };
export type ReceivedBulkLot = Json<ReceivedBulk>;
export type CatalogSet = Json<CatalogSetSummary>;
/** Prix du marché d'une variante : d'après les ventes réussies, ou les annonces quand `sales` est null. */
export interface VariantEstimate { cents: number; sales: SalesEstimate | null; observedAt: string; variantAmbiguous: boolean; source: PriceSourceId; rateDay: string | null }
/** Source des cotes d'un compte (#220) : Cardmarket (euros) ou TCGplayer (dollars). */
export type PriceSourceId = "cardmarket" | "tcgplayer";
/** La cote qui fonde un prix, dans la devise du compte ; `rateDay` : jour du taux quand elle a été convertie. */
export interface PriceBasis { quoteType: string; amountCents: number; observedAt: string; source?: PriceSourceId; rateDay?: string | null }
type SetCardJson = Json<SetCard>;
export type CatalogSetCard = Omit<SetCardJson, "variants"> & { variants: (SetCardJson["variants"][number] & { estimate: VariantEstimate | null })[] };
export type CatalogSetDetail = Omit<Json<SetDetail>, "cards"> & { cards: CatalogSetCard[] };
export type SetSyncReport = SyncStats & { errorCount: number };

export interface ScanResult {
  /** Photo conservée ; null si aucun stockage n'est configuré. */
  photo: StoredPhoto | null;
  requiresReview: boolean;
  reviewReasons: string[];
  ambiguous: boolean;
  language: string;
  reading: CardReadingRaw;
  candidates: Candidate[];
  suggestedVariantId: string | null;
  model: { requested: string; servedBy: string };
  usage: RecognitionUsage;
  latencyMs: number;
}

export interface InventoryPage {
  items: Position[];
  total: number;
  limit: number;
  offset: number;
}

export type { OrderStage, SalesTotals, ShippingMode, Carrier };
export type OrderSummary = Json<OrderSummaryRow>;
export type OrderDetail = Json<OrderDetailRow>;
export type SellableOffer = Json<SellableOfferRow>;
export interface OrderList {
  items: OrderSummary[];
  counts: Record<OrderStage, number> & { REVIEW_DUE: number };
  last30Days: SalesTotals;
}

export type { ChannelId, ChannelMode, ListingBlocker, ListingSettings, PhotoStyle };
export type ChannelState = Json<ChannelStateRow>;

export type { EbayAccountOptions, EbaySettings, EbayShippingService };
/** Le compte CardTrader du vendeur (#258) ; son jeton ne revient jamais. */
export interface CardTraderConnection {
  account: { username: string | null; connectedAt: string } | null;
}
/** Les cartes du stock vendable face au catalogue de CardTrader. */
export interface CardTraderCoverage {
  cards: number;
  matched: number;
  /** Séries dont les fiches restent à lire : relancer tant qu'il en reste. */
  pending: number;
  unmatchedCount: number;
  unmatched: { variantId: string; name: string; setName: string | null; number: string; language: string; reason: "NO_EXPANSION" | "NO_BLUEPRINT" | "LANGUAGE" }[];
}
export type EbayProfile = Json<EbayProfileView>;
/** Connexion du compte eBay et réglages du canal. */
export interface EbayConnection {
  /** Les clés de l'application sont dans l'environnement du serveur. */
  configured: boolean;
  environment: "sandbox" | "production" | null;
  account: { username: string | null; connectedAt: string; refreshExpiresAt: string | null } | null;
  /** Ce qu'eBay montre du vendeur (#283), au dernier relevé ; null sans compte connecté ou avant le premier relevé. */
  profile: EbayProfile | null;
  settings: EbaySettings;
  /** Ce qui manque pour publier : FULFILLMENT_POLICY, PAYMENT_POLICY, RETURN_POLICY, LOCATION. */
  missing: string[];
  /** Sites proposés au compte, chacun avec la devise de ses prix (#221). */
  marketplaces: { id: EbaySettings["marketplaceId"]; label: string; currency: string }[];
  /** Le site choisi : sa devise et les délais de retour qu'il admet. */
  site: { label: string; currency: string; returnDays: (14 | 30 | 60)[] };
  /** Devise du compte ; `currencyMismatch` quand le site vend dans une autre : rien ne peut y être publié. */
  currency: string;
  currencyMismatch: boolean;
}
/** Frais de départ par statut du vendeur, pour le site eBay du compte (#221). */
export interface FeePresets {
  site: { id: string; label: string; country: string };
  /** Les frais du site lui-même ; sinon ceux d'eBay.fr, à l'échelle de la devise du compte. */
  own: boolean;
  presets: Record<PricingSettings["sellerStatus"], Pick<PricingSettings, "feeBasisPoints" | "feePerSaleCents" | "feePerListingCents">>;
}
export interface EbayDefaultsInput {
  shippingServiceCode: string;
  shippingCostCents: number;
  handlingDays: number;
  returnDays: 14 | 30 | 60;
  postalCode: string;
  city: string;
}
export type ListingState = Json<ListingStateRow>;
export type ListingOffer = Json<ListingOfferRow>;

export type { AlertSettings };
export type Dashboard = Json<DashboardRow>;
export type SalesInsights = Json<SalesInsightsRow>;
export type PriceMove = Json<PriceMoveRow>;
export type PriceMoves = Json<PriceMovesRow>;

export type { StockStatus };
export type StockRow = Json<StockRowRaw>;
export type StockPage = Json<StockPageRow>;
export type { StockFacets };
export type StockDetail = Json<StockDetailRow>;

export type ScanBatch = Json<ScanBatchRow>;
export type ScanItem = Json<ScanItemRow>;

export type { PlanResult, PublishNowResult };
export type Schedule = Json<ScheduleRow>;
export type Activity = Json<ActivityRow>;
/** Fiche d'une carte : chaque variante avec ses prix sur chaque plateforme et son suivi éventuel. */
export type CardPage = Omit<Json<CardDetailRow>, "variants"> & {
  variants: (Json<CardDetailRow>["variants"][number] & {
    prices: Pick<WatchedCard, "cardmarket" | "tcgplayer">;
    watched: { id: string; targetCents: number | null } | null;
  })[];
};

/** Papier des bons de livraison et reçus. */
export type SlipPaper = "ROLL_80" | "ROLL_58" | "LABEL_100X150" | "A4";
export interface Seller { name: string; address: string; legal: string }
export interface AppSettings {
  onboardingDone: boolean;
  intakeMode: "SCANNER" | "CAMERA" | "FILES" | null;
  slipPaper: SlipPaper;
  seller: Seller;
  notifications: { sales: boolean; watched: boolean; publications: boolean; supplies: boolean; reviews: boolean };
  /** Message de demande d'avis, avec {acheteur} et {boutique} ; vide : le message par défaut. */
  reviewMessage: string;
  /** Encart de l'édition au pied des bons de livraison (#306), s'il y en a un. */
  slipFooter: boolean;
}
/** Préparation des envois : les commandes à préparer et ce qu'il faut pour imprimer leurs bons. */
export interface ShippingRun { orders: OrderDetail[]; seller: Seller; slipPaper: SlipPaper; slipFooter: boolean }

export type { ShippingCosts, SupplyUsage };
/** Frais d'envoi, avec le coût des fournitures d'après le stock quand leurs prix d'achat sont renseignés (il prime). */
export type ShippingCostsView = ShippingCosts & {
  stock: { items: StockSupplyCost[]; perCardCents: number; perShipmentCents: Record<ShippingMode, number> } | null;
};
export type Supply = Json<SupplyRow>;
export type SupplyDetail = Supply & { movements: Json<SupplyMovementRow>[] };
export type SupplyList = Json<SupplyListRow>;
export type MovementPage = Json<MovementPageRow>;
export type StockMovement = MovementPage["movements"][number];
export type { MovementKind, MovementCategory };
export interface SupplyInput {
  name: string;
  usage: SupplyUsage;
  perUse: number;
  modes: ShippingMode[];
  reorderPoint: number;
  reorderQuantity: number | null;
  supplierUrl: string | null;
  reference: string | null;
  unitCostCents: number | null;
  locationCode: string | null;
}

/** Jeton d'un agent (serveur MCP) ; le jeton lui-même n'est montré qu'à sa création. */
export interface AgentToken {
  id: string;
  name: string;
  prefix: string;
  lastUsedAt: string | null;
  createdAt: string;
}

/** Où en est l'import du catalogue complet d'une langue. */
export interface CatalogImportStatus { language: string; total: number; imported: number; remaining: number; skipped: number; cards: number; listComplete: boolean }

/** Calendrier des mises en ligne : prévues (par canal), publiées et en échec, jour par jour. */
export interface PublicationCalendar {
  from: string;
  to: string;
  days: { date: string; planned: Partial<Record<ChannelId, number>>; published: number; failed: number }[];
}
/** Un jour du calendrier, carte par carte. */
export interface PublicationDay {
  date: string;
  entries: {
    id: string | null; offerId: string; offerSku: string; cardName: string; setCode: string; condition: string;
    priceCents: number | null; photoUrl: string | null; channel: ChannelId; status: "PENDING" | "DONE" | "FAILED" | "PUBLISHED"; errorCode: string | null;
  }[];
}

// ───────────────────────── Forfait, équipe, support ─────────────────────────

export type { Entitlements, Feature, PlanRef } from "@dexlane/shared";

/** Pays et devise du compte (#219) ; `currencyLocked` : il a déjà des prix, des coûts ou des ventes, sa devise ne change plus. */
export interface AccountMarket {
  country: string;
  currency: string;
  currencyLocked: boolean;
  /** Source des cotes (#220) : `priceSourceByDefault` quand c'est celle du pays ; ses cotes sont en `priceSourceCurrency`. */
  priceSource: PriceSourceId;
  priceSourceByDefault: boolean;
  priceSourceCurrency: string;
  /** Unités de la devise du compte pour une unité de celle de la source : 1 sans conversion, null si aucun taux n'est connu. */
  rate: number | null;
  rateDay: string | null;
}

export interface AccountSummary {
  accountId: string;
  email: string | null;
  /** Photo de profil de l'utilisateur (#189) : son adresse, ou null. */
  avatar: string | null;
  role: string;
  /** Fuseau horaire du compte (#218) : celui de son propriétaire. */
  timezone: string;
  /** Pays (ISO 3166-1 alpha-2) et devise (ISO 4217) du compte (#219) : ses montants sont dans cette devise. */
  country: string;
  currency: string;
  /** Source des cotes du compte (#220). */
  priceSource: PriceSourceId;
  /** Forfait choisi sur le site avant l'inscription. */
  requestedPlan: string | null;
  isOwner: boolean;
  /** Le compte d'installation (celui du serveur) : il ne se supprime pas. */
  installation: boolean;
  /** Les limites du compte, données par l'édition (#140) ; sans édition, aucune. */
  limits: import("@dexlane/shared").Entitlements;
  /** Pour chaque fonctionnalité fermée, le forfait qui l'ouvre. */
  upgrades: Partial<Record<import("@dexlane/shared").Feature, import("@dexlane/shared").PlanRef | null>>;
  quota: {
    month: string;
    used: number;
    included: number | null;
    packCards: number;
    limit: number | null;
    remaining: number | null;
    packs: { id: string; cards: number; priceCents: number; automatic: boolean; createdAt: string }[];
  };
  /** Photos lues ce mois-ci ; limit null : sans limite. */
  scans: { used: number; limit: number | null; remaining: number | null };
  members: number;
  /** Accès anticipé aux fonctionnalités en test (#97). */
  beta: boolean;
  /** L'abonnement payant, quand l'édition encaisse les forfaits (#118) ; `status: "none"` : pas encore d'abonnement. */
  billing: BillingSummary | null;
  /** Le paiement à faire avant que le changement ne prenne effet (réponse d'un changement de forfait ou d'un pack). */
  redirect?: string;
  /** L'adresse ne reçoit plus nos e-mails (rebond définitif) : un bandeau demande de la corriger (#156). */
  emailInvalid: boolean;
  /** Suppression du compte demandée : la date prévue, annulable d'ici là. */
  deletionScheduledFor: string | null;
}

export interface BillingSummary {
  status: string;
  renewsAt: string | null;
  cancelAtPeriodEnd: boolean;
  manageable: boolean;
}

export interface TeamView {
  members: { id: string; email: string; name: string; avatar: string | null; createdAt: string; isOwner: boolean; isYou: boolean }[];
  invitations: { id: string; email: string; invitedBy: string; createdAt: string; expiresAt: string }[];
  canManage: boolean;
}

export interface SupportRequest {
  id: string;
  subject: string;
  message: string;
  priority: boolean;
  status: "OPEN" | "ANSWERED" | "CLOSED";
  createdAt: string;
}

// ───────────────────────── Lots, gradation, suggestions ─────────────────────────

export interface SaleLot {
  offerId: string;
  offerSku: string;
  title: string;
  description: string | null;
  priceCents: number | null;
  condition: CardCondition;
  cards: number;
  costCents: number;
  locationCode: string | null;
  status: "IN_STOCK" | "RESERVED" | "SOLD" | "DISSOLVED";
  createdAt: string;
  members: {
    stockItemId: string;
    offerId: string;
    offerSku: string;
    name: string;
    setName: string | null;
    localNumber: string;
    condition: CardCondition;
    imageUrl: string | null;
    qty: number;
    unitCostCents: number;
  }[];
}

export interface Grading {
  grader: string;
  grade: string;
  certNumber?: string | null;
}

export interface StockSuggestions {
  title: { current: string; suggested: string; custom: boolean };
  price: {
    currentCents: number | null;
    suggestedCents: number | null;
    reference: PriceBasis | null;
    sales: { cents: number; confidence: "HIGH" | "MEDIUM" | "LOW" } | null;
    reasons: string[];
  };
}

/** Préférences d'e-mails de l'utilisateur (#156). */
export interface EmailPreferences {
  /** Catégories désactivables ouvertes sur l'installation, et leur état. */
  categories: Partial<Record<"operations" | "product" | "digest" | "marketing", boolean>>;
  /** Catégories obligatoires (sans désinscription). */
  mandatory: ("security" | "billing" | "legal" | "ebay")[];
  marketingConsent: { granted: boolean; at: string; source: string } | null;
  address: { email: string; invalid: boolean; since: string | null };
  /** Comment partent les e-mails : log = écrits dans les journaux du serveur (aucun service configuré). */
  delivery: "resend" | "smtp" | "log" | "custom";
}

/** Un export des données du compte. */
export interface DataExport {
  id: string;
  status: "pending" | "ready";
  sizeBytes: number | null;
  createdAt: string;
  readyAt: string | null;
  expiresAt: string | null;
}

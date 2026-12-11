import { z } from "zod";
import { INTERFACE_LOCALE_CODES, isCountry, isCurrency } from "@dexlane/shared";
import { CARD_CONDITIONS, CARRIERS, SHIPPING_MODES, SUPPLY_USAGES, type LocationRef } from "@dexlane/inventory";
import { EBAY_MARKETPLACE_IDS, LISTING_LANGUAGES, type EbayMarketplaceId } from "@dexlane/listings";
import { FEE_PRESETS } from "@dexlane/pricing";

const cents = z.number().int().min(0).max(2_000_000_000);
const location = {
  locationId: z.uuid().optional(),
  locationCode: z.string().trim().min(1).max(80).optional(),
};
const oneLocation = (v: { locationId?: string; locationCode?: string }) => (v.locationId === undefined) !== (v.locationCode === undefined);
const oneLocationMessage = { message: "provide exactly one of locationId or locationCode", path: ["locationCode"] };

export const toLocationRef = (v: { locationId?: string; locationCode?: string }): LocationRef =>
  v.locationId !== undefined ? { id: v.locationId } : { code: v.locationCode! };

export const stockItemId = z.uuid();
/** Photos de scan à rattacher à la position créée (recto, verso). */
const photoIds = z.array(z.uuid()).max(6).optional();

export const receiveCardBody = z
  .strictObject({
    variantId: z.uuid(),
    condition: z.enum(CARD_CONDITIONS),
    quantity: z.number().int().min(1).max(10_000),
    ...location,
    unitCostCents: cents,
    acquisitionLotId: z.uuid().optional(),
    unique: z.boolean().optional(),
    draft: z.boolean().optional(),
    photoIds,
  })
  .refine(oneLocation, oneLocationMessage);

export const receiveBulkBody = z
  .strictObject({
    descriptor: z.strictObject({
      setId: z.string().trim().min(1).max(40).optional(),
      era: z.string().trim().min(1).max(80).optional(),
      cardType: z.string().trim().min(1).max(80),
      rarityBand: z.string().trim().min(1).max(80).optional(),
      language: z.string().trim().regex(/^[A-Za-z]{2}(-[A-Za-z]{2})?$/).optional(),
      label: z.string().trim().min(1).max(120).optional(),
    }),
    quantity: z.number().int().min(1).max(1_000_000),
    ...location,
    totalCostCents: cents,
    acquisitionLotId: z.uuid().optional(),
  })
  .refine(oneLocation, oneLocationMessage);

export const extractBody = z
  .strictObject({
    variantId: z.uuid(),
    condition: z.enum(CARD_CONDITIONS),
    quantity: z.number().int().min(1).max(10_000),
    ...location,
    unique: z.boolean().optional(),
    draft: z.boolean().optional(),
    photoIds,
  })
  .refine(oneLocation, oneLocationMessage);

export const moveBody = z.strictObject(location).refine(oneLocation, oneLocationMessage);
/** Actions groupées sur des cartes du stock : accepter le prix suggéré, valider les brouillons, ranger ailleurs. */
export const stockBulkBody = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("ACCEPT_PRICE"), offerIds: z.array(z.uuid()).min(1).max(500) }),
  z.strictObject({ action: z.literal("ACTIVATE"), offerIds: z.array(z.uuid()).min(1).max(500) }),
  z.strictObject({ action: z.literal("MOVE"), offerIds: z.array(z.uuid()).min(1).max(500), ...location }).refine(oneLocation, oneLocationMessage),
]);

export const adjustBody = z.strictObject({
  countedOnHand: z.number().int().min(0).max(1_000_000),
  reason: z.string().trim().min(1).max(500),
});

export const createLocationBody = z.strictObject({
  code: z.string().trim().min(1).max(80),
  description: z.string().trim().min(1).max(200).optional(),
});

export const createAcquisitionLotBody = z.strictObject({
  sourceType: z.string().trim().min(1).max(80),
  sellerRef: z.string().trim().min(1).max(200).optional(),
  purchaseDate: z.iso.date(),
  totalCostCents: cents,
  shippingCostCents: cents.optional(),
});

const language = z.string().trim().toLowerCase().regex(/^[a-z]{2}(-[a-z]{2})?$/);

export const inventoryQuery = z.object({
  q: z.string().trim().min(1).max(100).optional(),
  set: z.string().trim().min(1).max(40).optional(),
  language: language.optional(),
  condition: z.enum(CARD_CONDITIONS).optional(),
  kind: z.enum(["UNIQUE", "FUNGIBLE", "BULK"]).optional(),
  lifecycle: z.enum(["DRAFT", "ACTIVE", "ARCHIVED", "ALL"]).optional(),
  location: z.string().trim().min(1).max(80).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

export const catalogQuery = z
  .object({
    language: language.optional(),
    name: z.string().trim().min(1).max(100).optional(),
    number: z.string().trim().min(1).max(30).optional(),
    set: z.string().trim().min(1).max(40).optional(),
    limit: z.coerce.number().int().min(1).max(25).default(10),
  })
  .refine((v) => v.name !== undefined || v.number !== undefined || v.set !== undefined, {
    message: "provide at least one of name, number or set",
    path: ["name"],
  });

// Sans langue donnée, une demande prend celle des cartes du pays du compte (`cardLanguageOf`, #223).
export const scanQuery = z.object({ language: language.optional() });

export const languageBody = z.strictObject({ language: language.optional() });
export const languageQuery = z.object({ language: language.optional() });
/**
 * Catalogue public : pas de compte, donc ni langue ni pays d'office. La page qui appelle dit pour qui elle affiche :
 * `language`, la langue des cartes (le français sans elle), et `country`, le pays du visiteur, qui donne la devise et
 * la source des cotes (#247) ; sans pays, la tendance Cardmarket en euros.
 */
export const publicCatalogQuery = z.object({ language: language.default("fr"), country: z.string().trim().toUpperCase().refine(isCountry, "unknown country").optional() });
/** Segment d'adresse d'une page publique (« sv03.5-151 », « 4-dracaufeu »). */
export const publicSegment = z.string().min(1).max(200);
/** Classement des cotes (#336) : date (AAAA-MM-JJ), fenêtre en jours, nombre de cartes par liste. */
export const publicRankingsQuery = publicCatalogQuery.extend({
  asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)), "invalid date").optional(),
  window: z.coerce.number().int().min(1).max(366).default(30),
  movers: z.coerce.number().int().min(0).max(100).default(20),
  valuable: z.coerce.number().int().min(0).max(100).default(10),
});
/** Numéro du Pokédex national (#328). */
export const dexNumber = z.coerce.number().int().min(1).max(9999);
export const setId = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9.-]{0,39}$/);

export const createLocationsBody = z.strictObject({ codes: z.array(z.string().trim().min(1).max(80)).min(1).max(200) });
export const updateLocationBody = z.strictObject({ description: z.string().trim().max(200).nullable() });
export const locationId = z.uuid();

const password = z.string().min(1).max(200);
const email = z.string().trim().toLowerCase().max(254).pipe(z.email());
export const setupOwnerBody = z.strictObject({ email, password });

const percent = z.number().int().min(0).max(200);
export const pricingSettingsBody = z.strictObject({
  strategy: z.enum(["FAST", "BALANCED", "MARGIN"]).default("BALANCED"),
  // Frais de la marketplace (#162) : par défaut ceux d'un professionnel sur eBay.fr, pour un client qui ne les envoie pas.
  sellerStatus: z.enum(["PRIVATE", "PROFESSIONAL"]).default("PROFESSIONAL"),
  feeBasisPoints: z.number().int().min(0).max(5000).default(FEE_PRESETS.PROFESSIONAL.feeBasisPoints),
  feePerSaleCents: z.number().int().min(0).max(10_000).default(FEE_PRESETS.PROFESSIONAL.feePerSaleCents),
  feePerListingCents: z.number().int().min(0).max(10_000).default(FEE_PRESETS.PROFESSIONAL.feePerListingCents),
  maxAgeDays: z.number().int().min(1).max(365),
  conditionPercent: z.strictObject({ MT: percent, NM: percent, EX: percent, GD: percent, LP: percent, PL: percent, PO: percent }),
  bulkBelowCents: cents,
  lotBelowCents: cents,
  singleFromCents: cents,
  premiumFromCents: cents,
  floorPercent: z.number().int().min(0).max(100),
  minMarginCents: cents,
  driftPercent: z.number().int().min(1).max(100),
  roundFromCents: cents,
  roundStepCents: z.number().int().min(1).max(100_000),
});
export const setOfferPriceBody = z.strictObject({
  targetPriceCents: cents,
  floorPriceCents: cents.optional(),
  category: z.enum(["BULK", "LOT", "SINGLE", "PREMIUM"]).optional(),
});
export const pricingOffersQuery = z.object({
  status: z.enum(["REVIEW", "ALL"]).default("ALL"),
  q: z.string().trim().min(1).max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});
export const variantQuoteQuery = z.object({
  condition: z.enum(CARD_CONDITIONS),
  unique: z.enum(["true", "false"]).default("false"),
});
export const offerId = z.uuid();
export const variantId = z.uuid();
export const priceHistoryQuery = z.object({ days: z.coerce.number().int().min(7).max(730).default(90) });

export const createSaleBody = z.strictObject({
  lines: z.array(z.strictObject({ offerId: z.uuid(), qty: z.number().int().min(1).max(10_000), unitPriceCents: cents })).min(1).max(100),
  shippingMode: z.enum(SHIPPING_MODES),
  shippingChargedCents: cents.optional(),
  buyerName: z.string().trim().min(1).max(120).optional(),
  addressLines: z.array(z.string().trim().min(1).max(120)).max(6).optional(),
  note: z.string().trim().min(1).max(500).optional(),
});
export const ordersQuery = z.object({
  stage: z.enum(["TO_PREPARE", "PACKED", "SHIPPED", "CANCELLED"]).optional(),
  review: z.enum(["DUE"]).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});
export const orderId = z.uuid();
export const supplyId = z.uuid();
export const pickBody = z.strictObject({ allocationId: z.uuid(), unitSku: z.string().trim().min(1).max(40) });
export const handoverBody = z.strictObject({
  tracking: z.string().trim().min(1).max(80).optional(),
  carrier: z.enum(CARRIERS).optional(),
  postageCostCents: cents.optional(),
});
export const cancelOrderBody = z.strictObject({ reason: z.string().trim().min(1).max(300) });
export const sellableQuery = z.object({ q: z.string().trim().min(1).max(100).optional() });

export const photoQuery = z
  .object({ kind: z.enum(["SCAN_FRONT", "SCAN_BACK", "LISTING", "BACKGROUND", "PROMO", "LOGO"]).default("SCAN_BACK"), source: z.uuid().optional() })
  .refine((q) => (q.kind === "LISTING") === (q.source !== undefined), "source is required for a LISTING photo, and only for it");
export const photoId = z.uuid();

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
export const listingSettingsBody = z.strictObject({
  // Renvoyée avec les réglages, déduite du site de vente : acceptée pour qu'ils se renvoient tels quels, jamais enregistrée (#223).
  language: z.enum(LISTING_LANGUAGES).optional(),
  conditionScale: z.enum(["EU", "US"]).optional(),
  titleTemplate: z.string().max(300),
  descriptionTemplate: z.string().max(4000),
  photo: z.strictObject({
    background: z.discriminatedUnion("type", [
      z.strictObject({ type: z.literal("color"), color: hex }),
      z.strictObject({ type: z.literal("gradient"), from: hex, to: hex, angle: z.number().min(0).max(360) }),
      z.strictObject({ type: z.literal("image"), photoId: z.uuid() }),
    ]),
    size: z.number().int(),
    marginPercent: z.number(),
    trimPercent: z.number(),
    roundCorners: z.boolean(),
    shadow: z.boolean(),
    caption: z.string().max(60),
    logoPhotoId: z.uuid().nullable().default(null),
    brandPosition: z.enum(["top-left", "top-right", "bottom-left", "bottom-right"]).default("bottom-left"),
    poweredBy: z.boolean().default(true),
  }),
  promoPhotoId: z.uuid().nullable().default(null),
  autoCompose: z.boolean().default(true),
  credit: z.boolean().default(true),
});
export const listingOffersQuery = z.object({
  q: z.string().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const channelId = z.enum(["ebay", "cardtrader"]);
export const channelModeBody = z.strictObject({ mode: z.enum(["OFF", "SIMULATION", "LIVE"]) });
export const publishBody = z.strictObject({ channel: channelId });
export const listingId = z.uuid();
export const ebayConsentBody = z.strictObject({ state: z.string().min(8).max(200), code: z.string().min(1).max(4000) });
const policyId = z.string().trim().min(1).max(40).nullable();
export const ebaySettingsBody = z.strictObject({
  marketplaceId: z.enum(EBAY_MARKETPLACE_IDS as [EbayMarketplaceId, ...EbayMarketplaceId[]]).optional(),
  categoryId: z.string().regex(/^\d{1,10}$/).optional(),
  fulfillmentPolicyId: policyId.optional(),
  paymentPolicyId: policyId.optional(),
  returnPolicyId: policyId.optional(),
  merchantLocationKey: z.string().trim().min(1).max(36).nullable().optional(),
});
export const ebayDefaultsBody = z.strictObject({
  shippingServiceCode: z.string().trim().min(1).max(100),
  shippingCostCents: z.number().int().min(0).max(10_000),
  handlingDays: z.number().int().min(1).max(10),
  returnDays: z.union([z.literal(14), z.literal(30), z.literal(60)]),
  postalCode: z.string().trim().max(20).default(""),
  city: z.string().trim().max(80).default(""),
});
/** `country` : le pays de livraison de l'acheteur fictif, deux lettres (« DE ») ; sans lui, une vente sans pays connu. */
export const simulateOrderBody = z.strictObject({ qty: z.number().int().min(1).max(100).default(1), country: z.string().regex(/^[A-Z]{2}$/).optional() });

export const alertSettingsBody = z.strictObject({
  windowDays: z.number().int(), percent: z.number(), minChangeCents: z.number().int(),
});
export const priceMovesQuery = z.object({ alerts: z.enum(["true", "false"]).optional(), limit: z.coerce.number().int().min(1).max(200).default(50) });

export const stockQuery = z.object({
  q: z.string().max(100).optional(),
  status: z.enum(["ALL", "TO_PRICE", "READY", "LISTED", "DRAFT"]).default("ALL"),
  sort: z.enum(["value", "recent", "name"]).default("recent"),
  setId: z.string().min(1).max(40).optional(),
  location: z.string().min(1).max(60).optional(),
  condition: z.enum(["MT", "NM", "EX", "GD", "LP", "PL", "PO"]).optional(),
  minCents: z.coerce.number().int().min(0).optional(),
  maxCents: z.coerce.number().int().min(1).optional(),
  /** Mise en ligne planifiée ou non (#184) ; les compteurs suivent le filtre. */
  planned: z.enum(["true", "false"]).transform((v) => v === "true").optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

const condition = z.enum(["MT", "NM", "EX", "GD", "LP", "PL", "PO"]);
export const batchId = z.uuid();
export const scanItemId = z.uuid();
export const createBatchBody = z.strictObject({
  name: z.string().max(80).optional(),
  locationCode: z.string().min(1).max(60),
  unitCostCents: cents.optional(),
  acquisitionLotId: z.uuid().optional(),
  defaultCondition: condition.nullable().optional(),
  language: z.string().regex(/^[a-z]{2}$/).optional(),
  paired: z.boolean().optional(),
  autopilot: z.boolean().optional(),
  publishMode: z.enum(["NONE", "NOW", "DAILY"]).optional(),
  publishPerDay: z.number().int().min(1).max(500).nullable().optional(),
});
export const updateBatchBody = z.strictObject({
  name: z.string().min(1).max(80).optional(),
  locationCode: z.string().min(1).max(60).optional(),
  unitCostCents: cents.optional(),
  defaultCondition: condition.nullable().optional(),
  autopilot: z.boolean().optional(),
  publishMode: z.enum(["NONE", "NOW", "DAILY"]).optional(),
  publishPerDay: z.number().int().min(1).max(500).nullable().optional(),
});
export const scanItemQuery = z.object({ position: z.coerce.number().int().min(1).max(100_000), fileName: z.string().min(1).max(200) });
export const updateScanItemBody = z.strictObject({
  catalogCardId: z.uuid().optional(),
  variantId: z.uuid().nullable().optional(),
  condition: condition.nullable().optional(),
  skipped: z.boolean().optional(),
});

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const planBody = z.strictObject({
  offerIds: z.array(z.uuid()).min(1).max(2000).optional(),
  channel: channelId,
  startOn: day,
  perDay: z.number().int().min(1).max(500),
});
export const publishNowBody = z.strictObject({ offerIds: z.array(z.uuid()).min(1).max(200), channel: channelId });
export const cancelPlanBody = z.strictObject({ plannedOn: day.optional(), channel: channelId.optional(), offerId: z.uuid().optional() });

export const appSettingsBody = z.strictObject({
  onboardingDone: z.boolean().optional(),
  intakeMode: z.enum(["SCANNER", "CAMERA", "FILES"]).nullable().optional(),
  slipPaper: z.enum(["ROLL_80", "ROLL_58", "LABEL_100X150", "A4"]).optional(),
  seller: z.strictObject({ name: z.string().trim().max(80), address: z.string().trim().max(300), legal: z.string().trim().max(300) }).optional(),
  notifications: z.strictObject({ sales: z.boolean(), watched: z.boolean(), publications: z.boolean(), supplies: z.boolean().default(true), reviews: z.boolean().default(true) }).optional(),
  reviewMessage: z.string().trim().max(1000).optional(),
  slipFooter: z.boolean().optional(),
});
export const pushSubscriptionBody = z.strictObject({
  endpoint: z.url().max(1000),
  keys: z.strictObject({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
  locale: z.enum(INTERFACE_LOCALE_CODES).default("fr"),
});
export const pushEndpointBody = z.strictObject({ endpoint: z.url().max(1000) });
const postage = z.number().int().min(0).max(100_000).nullable();
export const shippingCostsBody = z.strictObject({
  postage: z.strictObject({ LETTER_UNTRACKED: postage, LETTER_TRACKED: postage, PARCEL_TRACKED: postage }),
  supplies: z.strictObject({
    sleeveCents: z.number().int().min(0).max(100_000), toploaderCents: z.number().int().min(0).max(100_000), envelopeCents: z.number().int().min(0).max(100_000),
  }),
});
export const watchBody = z.strictObject({
  variantId: z.uuid(),
  targetCents: z.number().int().min(1).max(10_000_000).nullable().optional(),
  note: z.string().trim().max(200).nullable().optional(),
});
export const watchUpdateBody = watchBody.omit({ variantId: true });
export const watchedId = z.uuid();
export const catalogCardId = z.uuid();
export const catalogSearchQuery = z.object({ q: z.string().trim().max(80), language: z.string().regex(/^[a-z]{2}$/).optional() });
export const topCardsQuery = z.object({ limit: z.coerce.number().int().min(1).max(20).default(5) });
/** Délai du relevé des cotes, en millisecondes : la tâche quotidienne le tire du temps qui lui reste (#271). */
export const priceRefreshQuery = z.object({ deadlineMs: z.coerce.number().int().min(1000).max(200_000).optional() });
export const dealsQuery = z.object({
  minCents: z.coerce.number().int().min(100).max(10_000_000).default(1000),
  minDiscount: z.coerce.number().int().min(5).max(90).default(25),
  freshDays: z.coerce.number().int().min(1).max(14).default(3),
});
export const slipsPrintedBody = z.strictObject({ orderIds: z.array(z.uuid()).min(1).max(200) });

export const offerPhotoQuery = z.object({ kind: z.enum(["SCAN_FRONT", "SCAN_BACK"]).default("SCAN_FRONT") });
export const salesInsightsQuery = z.object({ days: z.coerce.number().int().min(7).max(730).optional() });

// ───────────────────────── Fournitures ─────────────────────────

const supplyFields = {
  name: z.string().trim().min(1).max(80),
  usage: z.enum(SUPPLY_USAGES),
  perUse: z.number().int().min(1).max(100),
  modes: z.array(z.enum(SHIPPING_MODES)).min(1).max(4),
  reorderPoint: z.number().int().min(0).max(1_000_000),
  reorderQuantity: z.number().int().min(1).max(1_000_000).nullable(),
  supplierUrl: z.union([z.url({ protocol: /^https?$/ }), z.literal("")]).nullable(),
  reference: z.string().trim().max(60).nullable(),
  unitCostCents: z.number().int().min(0).max(1_000_000).nullable(),
  locationCode: z.string().trim().max(80).nullable(),
};
export const createSupplyBody = z.strictObject({
  ...supplyFields,
  perUse: supplyFields.perUse.default(1),
  modes: supplyFields.modes.default([...SHIPPING_MODES]),
  reorderPoint: supplyFields.reorderPoint.default(0),
  reorderQuantity: supplyFields.reorderQuantity.default(null),
  supplierUrl: supplyFields.supplierUrl.default(null),
  reference: supplyFields.reference.default(null),
  unitCostCents: supplyFields.unitCostCents.default(null),
  locationCode: supplyFields.locationCode.default(null),
  onHand: z.number().int().min(0).max(1_000_000).default(0),
});
export const updateSupplyBody = z.strictObject(supplyFields).partial();
export const movementsQuery = z.object({
  category: z.enum(["CARD", "SUPPLY"]).optional(),
  kind: z.enum(["IN", "OUT", "ADJUST", "MOVE"]).optional(),
  offerId: z.uuid().optional(),
  supplyId: z.uuid().optional(),
  before: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  days: z.coerce.number().int().min(1).max(365).optional(),
});
export const supplyQuantityBody = z.strictObject({ quantity: z.number().int().min(1).max(1_000_000), note: z.string().trim().max(200).optional() });
export const supplyCountBody = z.strictObject({ onHand: z.number().int().min(0).max(1_000_000), note: z.string().trim().max(200).optional() });
export const supplyOrderedBody = z.strictObject({ ordered: z.boolean() });

// ───────────────────────── Agents (MCP) ─────────────────────────

export const agentTokenBody = z.strictObject({ name: z.string().trim().min(1).max(60) });
export const agentTokenId = z.uuid();

export const setCodeBody = z.strictObject({ language: z.string().regex(/^[a-z]{2}(-[a-z]{2})?$/), code: z.string().trim().max(20).nullable() });
export const trackingBody = z.strictObject({ carrier: z.enum(CARRIERS).nullable().optional(), tracking: z.string().trim().max(80).nullable().optional() });
export const reviewBody = z.strictObject({ requested: z.boolean() });
/** Demande d'avis envoyée par la messagerie du canal (#201) : texte brut, dans les limites d'eBay. */
export const reviewRequestBody = z.strictObject({ message: z.string().trim().min(1).max(2000), subject: z.string().trim().min(1).max(100).optional() });
export const catalogImportBody = z.strictObject({ language: z.string().regex(/^[a-z]{2}(-[a-z]{2})?$/).optional(), budgetSeconds: z.number().int().min(5).max(280).default(50) });
export const calendarDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const calendarQuery = z.object({ from: calendarDate, to: calendarDate })
  .refine((v) => v.from <= v.to && (Date.parse(v.to) - Date.parse(v.from)) / 86_400_000 <= 93, { message: "from must precede to, 93 days at most", path: ["to"] });
export const publicationId = z.uuid();
export const rescheduleBody = z.strictObject({ plannedOn: calendarDate });

// ───────────────────────── Forfait, équipe, support ─────────────────────────

export const planBodyAccount = z.strictObject({ plan: z.enum(["decouverte", "solo", "pro", "boutique"]) });
export const packBody = z.strictObject({ packs: z.number().int().min(1).max(20).optional() });
/**
 * Langue de l'utilisateur : choisie (`locale`), ou celle de l'appareil qui ouvre l'application (`device`) ; et le
 * fuseau horaire de cet appareil (`deviceTimezone`), gardé si l'utilisateur n'en a pas encore.
 */
export const localeBody = z.object({
  locale: z.enum(INTERFACE_LOCALE_CODES).optional(), device: z.enum(INTERFACE_LOCALE_CODES).optional(), deviceTimezone: z.string().max(64).optional(),
});
/** Pays (ISO 3166-1 alpha-2) et devise (ISO 4217) du compte. */
export const marketBody = z.strictObject({
  country: z.string().refine(isCountry, "unknown country").optional(),
  currency: z.string().refine(isCurrency, "unsupported currency").optional(),
  /** Source des cotes (#220) ; null : celle du pays. */
  priceSource: z.enum(["cardmarket", "tcgplayer"]).nullable().optional(),
});
export const invitationBody = z.strictObject({ email: z.email().max(254) });
export const invitationId = z.uuid();
export const acceptInvitationBody = z.strictObject({ token: z.string().trim().min(20).max(200) });
export const memberId = z.string().trim().min(1).max(100);
/** Suppression du compte : le mot de passe, et le mot « SUPPRIMER » tapé en toutes lettres. */
export const deleteAccountBody = z.strictObject({ password: z.string().min(1).max(200), confirm: z.literal("SUPPRIMER") });
export const supportBody = z.strictObject({
  subject: z.string().trim().min(3).max(150),
  message: z.string().trim().min(10).max(5000),
});

// ───────────────────────── Lots, gradation, titre ─────────────────────────

export const createLotBody = z.strictObject({
  title: z.string().trim().min(1).max(80),
  description: z.string().trim().max(2000).nullable().optional(),
  priceCents: cents,
  items: z.array(z.strictObject({ offerId: z.uuid(), qty: z.number().int().min(1).max(10_000) })).min(1).max(500),
  ...location,
});
export const updateLotBody = z.strictObject({
  title: z.string().trim().min(1).max(80).optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  priceCents: cents.optional(),
});
export const lotId = z.uuid();

/** Sociétés de gradation reconnues (et « Autre »), notes de 1 à 10 par demi-point ou « Authentic ». */
export const GRADERS = ["PSA", "BGS", "CGC", "SGC", "PCA", "CCC", "TAG", "ACE", "Autre"] as const;
export const gradingBody = z.strictObject({
  grading: z.strictObject({
    grader: z.enum(GRADERS),
    grade: z.string().trim().regex(/^(10|[1-9](\.5)?|Authentic)$/, "grade must be 1 to 10 by half points, or Authentic"),
    certNumber: z.string().trim().max(30).nullable().optional(),
  }).nullable(),
});
export const titleBody = z.strictObject({ title: z.string().trim().min(1).max(80).nullable() });

// Scanner de bonnes affaires eBay (#128, en test).
const dealCondition = z.enum(CARD_CONDITIONS);
export const ebayDealSettingsBody = z.strictObject({ discountPercent: z.number().int().min(1).max(90) });
export const ebayWatchBody = z.strictObject({
  discountPercent: z.number().int().min(1).max(90).nullable().optional(),
  minCondition: dealCondition.nullable().optional(),
});
export const ebayScanBody = z.strictObject({ watchedId: z.uuid().optional() });
export const activeAccountsQuery = z.object({ beta: z.enum(["true", "false"]).optional(), channels: z.enum(["live"]).optional() });

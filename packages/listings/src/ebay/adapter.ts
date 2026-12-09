import { accountMarket, type Db } from "@dexlane/db";
import type { CardCondition, ShippingMode } from "@dexlane/inventory";
import { DEFAULT_COUNTRY, DEFAULT_CURRENCY, DomainError, amountString, currencyDecimals, type Carrier } from "@dexlane/shared";
import type { BuyerMessage, ChannelAdapter, ChannelOrder, ChannelOrderUpdate, PublishInput, ShipmentNotice } from "../channels";
import { describeErrors, type EbayClient, type EbayErrorDetail } from "./api";
import { buildAspects, categoryAspects, missingAspects } from "./aspects";
import { EBAY_MARKETPLACES, getEbaySettings, missingEbaySettings, type EbaySettings } from "./setup";

/**
 * Cartes non gradées sur eBay : l'état d'objet « Non gradée » (condition 4000, `USED_VERY_GOOD` dans l'API Inventory),
 * précisé par le descripteur « État de la carte » (40001). eBay n'a que quatre niveaux, contre sept dans notre échelle
 * (celle de Cardmarket) : quand deux de nos états tombent entre deux niveaux eBay, on annonce le plus prudent.
 */
export const EBAY_UNGRADED_CONDITION = "USED_VERY_GOOD";
export const EBAY_CARD_CONDITION_DESCRIPTOR = "40001";
export const EBAY_CARD_CONDITIONS: Record<CardCondition, { code: string; label: string }> = {
  MT: { code: "400010", label: "Near mint or better" },
  NM: { code: "400010", label: "Near mint or better" },
  EX: { code: "400011", label: "Lightly played (Excellent)" },
  GD: { code: "400012", label: "Moderately played (Very good)" },
  LP: { code: "400012", label: "Moderately played (Very good)" },
  PL: { code: "400013", label: "Heavily played (Poor)" },
  PO: { code: "400013", label: "Heavily played (Poor)" },
};

/**
 * Cartes gradées : l'état d'objet « Gradée » (condition 2750, `LIKE_NEW` dans l'API Inventory), précisé par trois
 * descripteurs : la société de gradation (27501), la note (27502) et le numéro de certificat (27503, texte libre).
 * Les identifiants de valeurs sont ceux de la taxonomie eBay des cartes à collectionner.
 */
export const EBAY_GRADED_CONDITION = "LIKE_NEW";
export const EBAY_GRADER_DESCRIPTOR = "27501";
export const EBAY_GRADE_DESCRIPTOR = "27502";
export const EBAY_CERT_DESCRIPTOR = "27503";
export const EBAY_GRADERS: Record<string, string> = {
  PSA: "275010", BCCG: "275011", BVG: "275012", BGS: "275013", CSG: "275014", CGC: "275015", SGC: "275016", KSA: "275017",
  GMA: "275018", HGA: "275019", ISA: "2750110", PCA: "2750111", GSG: "2750112", PGS: "2750113", MNT: "2750114", TAG: "2750115",
  "Rare Edition": "2750116", RCG: "2750117", PCG: "2750118", ACE: "2750119", CGA: "2750120", TCG: "2750121", ARK: "2750122",
};
export const EBAY_GRADER_OTHER = "2750123";
export const EBAY_GRADES: Record<string, string> = {
  "10": "275020", "9.5": "275021", "9": "275022", "8.5": "275023", "8": "275024", "7.5": "275025", "7": "275026", "6.5": "275027",
  "6": "275028", "5.5": "275029", "5": "2750210", "4.5": "2750211", "4": "2750212", "3.5": "2750213", "3": "2750214", "2.5": "2750215",
  "2": "2750216", "1.5": "2750217", "1": "2750218", Authentic: "2750219",
};

/** État et descripteurs eBay d'une carte : non gradée (état de la carte) ou gradée (société, note, certificat). */
export function ebayCondition(input: Pick<PublishInput, "condition" | "details">): { condition: string; conditionDescriptors: { name: string; values?: string[]; additionalInfo?: string }[] } {
  const d = input.details;
  if (d?.grader) {
    const grade = d.grade ? EBAY_GRADES[d.grade.replace(",", ".").replace(/\.0$/, "")] : undefined;
    if (!grade) throw new DomainError("EBAY_GRADE_UNKNOWN", `note de gradation non reconnue par eBay : ${d.grade ?? "(vide)"}`);
    return {
      condition: EBAY_GRADED_CONDITION,
      conditionDescriptors: [
        { name: EBAY_GRADER_DESCRIPTOR, values: [EBAY_GRADERS[d.grader] ?? EBAY_GRADER_OTHER] },
        { name: EBAY_GRADE_DESCRIPTOR, values: [grade] },
        ...(d.certNumber ? [{ name: EBAY_CERT_DESCRIPTOR, additionalInfo: d.certNumber.slice(0, 30) }] : []),
      ],
    };
  }
  return {
    condition: EBAY_UNGRADED_CONDITION,
    conditionDescriptors: [{ name: EBAY_CARD_CONDITION_DESCRIPTOR, values: [EBAY_CARD_CONDITIONS[input.condition].code] }],
  };
}

/** Adresse publique d'une annonce. Le bac à sable n'a pas d'adresse par site. */
export function ebayListingUrl(client: EbayClient, settings: EbaySettings, listingId: string): string {
  const web = client.config.environment === "sandbox" ? "https://sandbox.ebay.com" : EBAY_MARKETPLACES[settings.marketplaceId].web;
  return `${web}/itm/${listingId}`;
}

interface EbayOffer {
  offerId: string;
  status: "PUBLISHED" | "UNPUBLISHED";
  listing?: { listingId?: string; listingStatus?: string };
}

const INVENTORY = "/sell/inventory/v1";

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Le texte de l'annonce est du texte brut : eBay attend du HTML. La mention de l'outil (#297), en petit, sans lien. */
export function descriptionHtml(text: string, credit?: string): string {
  const body = text.split(/\n{2,}/).map((p) => `<p>${p.split("\n").map(escapeHtml).join("<br>")}</p>`).join("");
  return credit ? `${body}<p style="font-size:12px;color:#767676">${escapeHtml(credit)}</p>` : body;
}

/** Montants d'eBay : une valeur décimale et sa devise. Les nôtres sont en unités mineures de cette devise (#219). */
const money = (cents: number, currency: string) => ({ value: amountString(cents, currency), currency });
const cents = (amount: { value?: string; currency?: string } | undefined) =>
  Math.round(Number(amount?.value ?? 0) * 10 ** currencyDecimals(amount?.currency ?? DEFAULT_CURRENCY));

export function ebayAdapter(sql: Db, client: EbayClient): ChannelAdapter {
  async function ready(): Promise<EbaySettings> {
    if (!(await client.account())) throw new DomainError("EBAY_NOT_CONNECTED", "aucun compte eBay n'est connecté : connectez-le dans Réglages › Canaux de vente");
    const settings = await getEbaySettings(sql);
    const missing = missingEbaySettings(settings);
    if (missing.length > 0) {
      throw new DomainError("EBAY_NOT_SET_UP", "choisissez les règles de vente et le lieu d'expédition eBay dans Réglages › Canaux de vente", { missing });
    }
    return settings;
  }

  const language = (settings: EbaySettings) => EBAY_MARKETPLACES[settings.marketplaceId].language;

  async function offerOf(sku: string, settings: EbaySettings): Promise<EbayOffer | null> {
    const r = await client.request<{ offers?: EbayOffer[] } | undefined>(
      "GET", `${INVENTORY}/offer?sku=${encodeURIComponent(sku)}&marketplace_id=${settings.marketplaceId}&format=FIXED_PRICE`,
      { allowNotFound: true, language: language(settings), step: "recherche de l'offre" },
    ).catch((e: unknown) => {
      // Référence jamais envoyée : eBay répond « offre introuvable » (25713) au lieu d'une liste vide.
      if (e instanceof DomainError && e.code === "EBAY_REJECTED" && (e.details?.errors as EbayErrorDetail[] | undefined)?.some((x) => x.errorId === 25713)) return undefined;
      throw e;
    });
    return r?.offers?.[0] ?? null;
  }

  async function publishOffer(offerId: string, settings: EbaySettings) {
    const { listingId } = await client.request<{ listingId: string }>(
      "POST", `${INVENTORY}/offer/${encodeURIComponent(offerId)}/publish`, { language: language(settings), step: "mise en ligne de l'offre" });
    return { externalId: listingId, url: ebayListingUrl(client, settings, listingId) };
  }

  return {
    async status() {
      if (!(await client.account())) return { ready: false, reason: "EBAY_NOT_CONNECTED" };
      return missingEbaySettings(await getEbaySettings(sql)).length > 0 ? { ready: false, reason: "EBAY_NOT_SET_UP" } : { ready: true };
    },

    async publish(input: PublishInput) {
      const settings = await ready();
      const market = EBAY_MARKETPLACES[settings.marketplaceId];
      // Un prix se publie tel quel : un compte en dollars ne vend pas sur un site eBay en euros (#219).
      const { currency } = await accountMarket(sql);
      if (currency !== market.currency) {
        throw new DomainError("CURRENCY_MISMATCH", `${market.label} vend en ${market.currency}, les prix du compte sont en ${currency}`, { expected: market.currency, currency });
      }
      const sku = encodeURIComponent(input.offerSku);
      const aspectList = await categoryAspects(sql, client, settings.marketplaceId, settings.categoryId);
      const aspects = input.details ? buildAspects(aspectList, input.details, settings.marketplaceId) : {};
      const missing = missingAspects(aspectList, aspects);
      if (missing.length > 0) {
        throw new DomainError("EBAY_MISSING_ASPECTS", `eBay exige des caractéristiques que Dexlane ne sait pas remplir : ${missing.join(", ")}`, { aspects: missing });
      }
      const condition = ebayCondition(input);

      // 1. L'objet (référence, état, texte, photos, quantité) ; une annonce déjà en ligne est révisée d'office.
      await client.request("PUT", `${INVENTORY}/inventory_item/${sku}`, {
        language: market.language,
        step: "création de l'objet",
        body: {
          availability: { shipToLocationAvailability: { quantity: input.quantity } },
          ...condition,
          product: { title: input.title, description: input.description, imageUrls: input.imageUrls.slice(0, 24), aspects },
        },
      });

      // 2. L'offre (site, catégorie, prix, règles de vente).
      const offer = {
        sku: input.offerSku, marketplaceId: settings.marketplaceId, format: "FIXED_PRICE", categoryId: settings.categoryId,
        availableQuantity: input.quantity, listingDescription: descriptionHtml(input.description, input.credit),
        pricingSummary: { price: money(input.priceCents, market.currency) },
        listingPolicies: {
          fulfillmentPolicyId: settings.fulfillmentPolicyId, paymentPolicyId: settings.paymentPolicyId, returnPolicyId: settings.returnPolicyId,
        },
        merchantLocationKey: settings.merchantLocationKey,
      };
      const existing = await offerOf(input.offerSku, settings);
      let offerId: string;
      if (existing) {
        offerId = existing.offerId;
        await client.request("PUT", `${INVENTORY}/offer/${encodeURIComponent(offerId)}`, { language: market.language, body: offer, step: "mise à jour de l'offre" });
        const listingId = existing.status === "PUBLISHED" ? existing.listing?.listingId : undefined;
        if (listingId) return { externalId: listingId, url: ebayListingUrl(client, settings, listingId) };
      } else {
        offerId = (await client.request<{ offerId: string }>("POST", `${INVENTORY}/offer`, { language: market.language, body: offer, step: "création de l'offre" })).offerId;
      }
      // 3. La mise en ligne.
      return publishOffer(offerId, settings);
    },

    async setQuantity(_externalId, offerSku, quantity) {
      const settings = await ready();
      const offer = await offerOf(offerSku, settings);
      if (!offer) throw new DomainError("EBAY_OFFER_MISSING", `l'offre ${offerSku} n'existe plus sur eBay : publiez-la à nouveau`);
      const r = await client.request<{ responses?: { statusCode: number; errors?: EbayErrorDetail[] }[] }>("POST", `${INVENTORY}/bulk_update_price_quantity`, {
        language: language(settings), step: "mise à jour de la quantité",
        body: { requests: [{ sku: offerSku, shipToLocationAvailability: { quantity }, offers: [{ offerId: offer.offerId, availableQuantity: quantity }] }] },
      });
      const failed = (r?.responses ?? []).filter((x) => x.statusCode >= 300);
      if (failed.length > 0) {
        const detail = describeErrors(failed.flatMap((x) => x.errors ?? []));
        throw new DomainError("EBAY_REJECTED", `eBay : ${detail || "quantité refusée"}`, detail ? { detail } : { reason: "QUANTITY" });
      }
      // Une annonce tombée à zéro est close par eBay : du stock revenu la remet en ligne (nouveau numéro d'annonce).
      if (quantity > 0 && offer.status !== "PUBLISHED") return publishOffer(offer.offerId, settings);
    },

    async end(_externalId, offerSku) {
      const settings = await ready();
      const offer = await offerOf(offerSku, settings);
      if (offer?.status === "PUBLISHED") await client.request("POST", `${INVENTORY}/offer/${encodeURIComponent(offer.offerId)}/withdraw`, { language: language(settings), step: "retrait de l'annonce" });
    },

    async fetchOrders(since) {
      await ready();
      // Le pays du vendeur : une adresse de son pays s'écrit sans le nom du pays.
      const { country: home } = await accountMarket(sql);
      // Les commandes modifiées depuis la dernière synchronisation (avec deux jours de recouvrement : l'import est
      // idempotent) ; la première fois, le dernier mois. Une commande payée après coup est ainsi rattrapée.
      const from = new Date((since?.getTime() ?? Date.now() - 28 * 86_400_000) - 2 * 86_400_000);
      const filter = `lastmodifieddate:[${from.toISOString()}..],orderfulfillmentstatus:{NOT_STARTED|IN_PROGRESS}`;
      const orders: ChannelOrder[] = [];
      for (let offset = 0; ; offset += 200) {
        const page = await client.request<{ orders?: EbayOrder[]; total?: number }>(
          "GET", `/sell/fulfillment/v1/order?filter=${encodeURIComponent(filter)}&limit=200&offset=${offset}`);
        for (const raw of page?.orders ?? []) {
          const order = toChannelOrder(raw, home);
          if (order) orders.push(order);
        }
        if (!page?.orders?.length || offset + 200 >= (page.total ?? 0)) break;
      }
      return orders;
    },

    async fetchOrderUpdates(since) {
      await ready();
      // Toutes les commandes modifiées (remises comprises) : les frais d'eBay arrivent après le paiement, un
      // remboursement ou une annulation après l'import.
      const from = new Date((since?.getTime() ?? Date.now() - 28 * 86_400_000) - 2 * 86_400_000);
      const filter = `lastmodifieddate:[${from.toISOString()}..]`;
      const updates: ChannelOrderUpdate[] = [];
      for (let offset = 0; ; offset += 200) {
        const page = await client.request<{ orders?: EbayOrder[]; total?: number }>(
          "GET", `/sell/fulfillment/v1/order?filter=${encodeURIComponent(filter)}&limit=200&offset=${offset}`);
        for (const raw of page?.orders ?? []) {
          const update = toOrderUpdate(raw);
          if (update) updates.push(update);
        }
        if (!page?.orders?.length || offset + 200 >= (page.total ?? 0)) break;
      }
      return updates;
    },

    async messageBuyer(message) {
      if (!(await client.account())) throw new DomainError("EBAY_NOT_CONNECTED", "aucun compte eBay n'est connecté : connectez-le dans Réglages › Canaux de vente");
      const settings = await getEbaySettings(sql);
      // La commande telle qu'eBay la connaît : le pseudo de l'acheteur et le numéro de l'annonce vendue (ItemID). Ni l'un
      // ni l'autre n'est gardé à l'import, et l'annonce a pu être remise en ligne sous un autre numéro depuis.
      const order = await client.request<EbayOrder>("GET", `/sell/fulfillment/v1/order/${encodeURIComponent(message.orderExternalId)}`, { step: "lecture de la commande" });
      await client.trading("AddMemberMessageAAQToPartner", EBAY_MARKETPLACES[settings.marketplaceId].siteId, buyerMessageXml(order, message));
    },

    async markShipped(notice) {
      if (!(await client.account())) throw new DomainError("EBAY_NOT_CONNECTED", "aucun compte eBay n'est connecté : connectez-le dans Réglages › Canaux de vente");
      const path = `/sell/fulfillment/v1/order/${encodeURIComponent(notice.orderExternalId)}`;
      // Déjà expédiée sur eBay (marquée à la main, ou premier essai arrivé malgré une erreur) : rien à refaire.
      const order = await client.request<{ orderFulfillmentStatus?: string } | undefined>(
        "GET", path, { step: "lecture de la commande", allowNotFound: true });
      if (!order) throw new DomainError("EBAY_REJECTED", "eBay : commande introuvable sur le compte connecté", { reason: "ORDER_NOT_FOUND" });
      if (order.orderFulfillmentStatus === "FULFILLED") return;
      try {
        await client.request("POST", `${path}/shipping_fulfillment`, { body: shippingFulfillmentBody(notice), step: "commande expédiée" });
      } catch (e) {
        // 34500 : un envoi existe déjà pour cette commande (deux essais simultanés) ; c'est fait.
        if (e instanceof DomainError && (e.details as { codes?: string[] } | undefined)?.codes?.includes("34500")) return;
        throw e;
      }
    },
  };
}

/**
 * Codes transporteur d'eBay (`ShippingCarrierCodeType` de l'API Trading, que l'API Fulfillment reprend). La Poste :
 * « Colissimo » pour un colis, « LAPOSTE » pour une lettre suivie ; Deutsche Post / DHL Paket de même (« DHL » pour un
 * colis). Evri s'appelle encore « Hermes » chez eBay. Canada Post n'a pas de code : « Other », comme un transporteur
 * que Dexlane ne connaît pas.
 */
export function ebayCarrierCode(carrier: Carrier | null, mode: ShippingMode): string {
  const parcel = mode === "PARCEL_TRACKED";
  switch (carrier) {
    case "LA_POSTE": return parcel ? "Colissimo" : "LAPOSTE";
    case "MONDIAL_RELAY": return "MondialRelay";
    case "USPS": return "USPS";
    case "UPS": return "UPS";
    case "FEDEX": return "FedEx";
    case "ROYAL_MAIL": return "RoyalMail";
    case "EVRI": return "Hermes";
    case "DEUTSCHE_POST": return parcel ? "DHL" : "DeutschePost";
    case "DHL": return "DHL";
    case "AUSTRALIA_POST": return "AustraliaPost";
    default: return "Other";
  }
}

/**
 * Corps de `createShippingFulfillment` : les lignes envoyées, la date du dépôt et, s'il y a un numéro, le transporteur
 * (les deux vont ensemble). Une lettre non suivie ou une remise en main propre est marquée expédiée sans suivi. eBay
 * n'accepte que lettres et chiffres dans un numéro de suivi.
 */
export function shippingFulfillmentBody(notice: ShipmentNotice): {
  lineItems: { lineItemId: string; quantity: number }[]; shippedDate: string; shippingCarrierCode?: string; trackingNumber?: string;
} {
  const tracking = notice.tracking?.replace(/[^0-9a-z]/gi, "").toUpperCase() || null;
  return {
    lineItems: notice.lines.map((l) => ({ lineItemId: l.externalLineId, quantity: l.qty })),
    shippedDate: notice.shippedAt.toISOString(),
    ...(tracking ? { shippingCarrierCode: ebayCarrierCode(notice.carrier, notice.mode), trackingNumber: tracking } : {}),
  };
}

/** Limites d'un message à l'acheteur sur eBay (AddMemberMessageAAQToPartner) : texte brut, 2 000 caractères. */
export const EBAY_MESSAGE_MAX_LENGTH = 2000;
export const EBAY_SUBJECT_MAX_LENGTH = 100;

const xmlText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * Corps de l'appel Trading `AddMemberMessageAAQToPartner` : message du vendeur à l'acheteur d'une commande (possible
 * jusqu'à 90 jours après la vente), rattaché à une annonce vendue. `CustomizedSubject` : eBay garde notre objet, sans
 * l'en-tête « Ce membre a une question ». Une copie part au vendeur.
 */
export function buyerMessageXml(order: EbayOrder, message: Pick<BuyerMessage, "subject" | "body">): string {
  const buyer = order.buyer?.username?.trim();
  // Une ligne publiée par Dexlane de préférence, sinon la première : les annonces d'une commande ont le même acheteur.
  const line = order.lineItems?.find((l) => l.sku && l.legacyItemId) ?? order.lineItems?.find((l) => l.legacyItemId);
  if (!buyer || !line?.legacyItemId) throw new DomainError("EBAY_REJECTED", "eBay : la commande ne donne pas l'acheteur ou l'annonce vendue", { reason: "ORDER_INCOMPLETE" });
  const body = message.body.trim().slice(0, EBAY_MESSAGE_MAX_LENGTH);
  const subject = message.subject.trim().slice(0, EBAY_SUBJECT_MAX_LENGTH);
  return `<ItemID>${xmlText(line.legacyItemId)}</ItemID><MemberMessage><Body>${xmlText(body)}</Body><EmailCopyToSender>true</EmailCopyToSender>`
    + `<QuestionType>CustomizedSubject</QuestionType><RecipientID>${xmlText(buyer)}</RecipientID><Subject>${xmlText(subject)}</Subject></MemberMessage>`;
}

/** Ce qu'une commande eBay dit de ses frais, de son remboursement et de son annulation ; null si elle n'est pas de Dexlane. */
export function toOrderUpdate(o: EbayOrder): ChannelOrderUpdate | null {
  if (!(o.lineItems ?? []).some((l) => l.sku)) return null;
  return {
    externalId: o.orderId,
    feeCents: o.totalMarketplaceFee?.value !== undefined ? cents(o.totalMarketplaceFee) : null,
    refunded: o.orderPaymentStatus === "FULLY_REFUNDED",
    cancelled: o.cancelStatus?.cancelState === "CANCELED",
  };
}

// ───────────────────────── Commandes ─────────────────────────

interface EbayAmount { value?: string; currency?: string }
interface EbayAddress { addressLine1?: string; addressLine2?: string; city?: string; postalCode?: string; stateOrProvince?: string; countryCode?: string }
export interface EbayOrder {
  orderId: string;
  creationDate: string;
  orderPaymentStatus?: string;
  cancelStatus?: { cancelState?: string };
  buyer?: { username?: string };
  pricingSummary?: { deliveryCost?: EbayAmount; deliveryDiscount?: EbayAmount };
  /** Frais d'eBay pour la commande (frais de vente, de paiement), connus une fois la commande payée. */
  totalMarketplaceFee?: EbayAmount;
  fulfillmentStartInstructions?: { shippingStep?: { shippingServiceCode?: string; shipTo?: { fullName?: string; contactAddress?: EbayAddress } } }[];
  lineItems?: {
    lineItemId: string;
    /** Numéro de l'annonce vendue (l'ItemID des API Trading). */
    legacyItemId?: string;
    sku?: string;
    quantity: number;
    lineItemCost?: EbayAmount;
    lineItemFulfillmentInstructions?: { shipByDate?: string };
  }[];
}

/**
 * Mode d'envoi d'après le service choisi par l'acheteur. Les codes d'eBay nomment le transporteur et le produit
 * (« FR_LaPosteLettreSuivie », « FR_ColiposteColissimo », « US_eBayStandardEnvelope », « UK_RoyalMailFirstClassStandard »,
 * « CA_PostLettermail ») : lettre suivie ou non, colis, remise en main propre. Un courrier ordinaire de Royal Mail
 * (1re ou 2e classe) est une lettre ; « Tracked 24 / 48 » et « Special Delivery » sont des colis suivis.
 */
export function shippingModeOf(serviceCode: string | undefined): ShippingMode {
  const code = (serviceCode ?? "").toLowerCase();
  if (/pickup|collect|enlevement|main ?propre|abholung/.test(code)) return "HAND_DELIVERY";
  if (/lettre|letter|ecopli|brief|lettera|carta|envelope|royalmail(first|second)class|stamp/.test(code)) {
    return /suivi|suivie|tracked|track|plus|einschreiben|r1|recommande|recorded|signed|registered|standardenvelope/.test(code) ? "LETTER_TRACKED" : "LETTER_UNTRACKED";
  }
  if (code) return "PARCEL_TRACKED";
  return "LETTER_TRACKED";
}

const regionNames = new Intl.DisplayNames(["en"], { type: "region" });

/**
 * Commande eBay ramenée à ce dont le stock a besoin ; null si elle n'est pas à préparer. `homeCountry` : le pays du
 * vendeur, dont le nom n'est pas ajouté à l'adresse d'un acheteur du même pays.
 */
export function toChannelOrder(o: EbayOrder, homeCountry: string = DEFAULT_COUNTRY): ChannelOrder | null {
  if (o.orderPaymentStatus !== "PAID") return null;
  if (o.cancelStatus?.cancelState === "CANCELED") return null;
  // Seules les lignes publiées par Dexlane portent une référence d'offre ; une annonce créée à la main sur eBay n'en a pas.
  const lines = (o.lineItems ?? []).filter((l) => l.sku && l.quantity > 0).map((l) => ({
    externalLineId: l.lineItemId, offerSku: l.sku!, qty: l.quantity, unitPriceCents: Math.round(cents(l.lineItemCost) / l.quantity),
  }));
  if (lines.length === 0) return null;
  const step = o.fulfillmentStartInstructions?.[0]?.shippingStep;
  const a = step?.shipTo?.contactAddress;
  const country = a?.countryCode && a.countryCode !== homeCountry ? (regionNames.of(a.countryCode) ?? a.countryCode).toUpperCase() : null;
  const addressLines = a
    ? [a.addressLine1, a.addressLine2, [a.postalCode, a.city].filter(Boolean).join(" "), a.stateOrProvince, country].map((x) => x?.trim()).filter((x): x is string => !!x)
    : [];
  const shipBy = o.lineItems?.map((l) => l.lineItemFulfillmentInstructions?.shipByDate).find(Boolean);
  return {
    externalId: o.orderId,
    orderedAt: new Date(o.creationDate),
    buyerName: step?.shipTo?.fullName?.trim() || o.buyer?.username || null,
    // Pour retrouver ses données si eBay annonce la suppression de son compte (#120).
    buyerUsername: o.buyer?.username?.trim() || null,
    shippingChargedCents: Math.max(0, cents(o.pricingSummary?.deliveryCost) - Math.abs(cents(o.pricingSummary?.deliveryDiscount))),
    shippingMode: shippingModeOf(step?.shippingServiceCode),
    lines,
    addressLines,
    shipBy: shipBy ? new Date(shipBy) : undefined,
    countryCode: a?.countryCode ?? null,
    // La devise payée par l'acheteur : celle du site eBay où la carte est en vente.
    currency: o.lineItems?.map((l) => l.lineItemCost?.currency).find(Boolean) ?? null,
  };
}

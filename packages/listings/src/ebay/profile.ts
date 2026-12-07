import type { Db } from "@dexlane/db";
import { xmlDecode, type EbayClient } from "./api";
import { EBAY_MARKETPLACES, type EbayMarketplaceId } from "./setup";

/**
 * Profil du vendeur sur eBay (#283) : ce qu'eBay montre de lui à ses acheteurs — pseudo, statut professionnel ou
 * particulier, évaluations, ancienneté, et sa boutique s'il en a une. Trois lectures, avec le jeton du compte et sans
 * portée de plus que celles de la connexion :
 * - `getUser` de l'API Commerce Identity : pseudo, type de compte, raison sociale, site d'inscription ;
 * - `GetUser` de l'API Trading (sans `UserID` : l'utilisateur du jeton) : évaluations, date d'inscription, boutique ou non ;
 * - `GetStore` de l'API Trading, seulement si le compte a une boutique : son nom, son logo, son adresse, sa description.
 * Chacune est indépendante : celle qui échoue laisse ses informations telles qu'au relevé précédent (ou absentes), sans
 * perdre celles des autres. Ni adresse, ni e-mail, ni téléphone, ni nom de contact n'est gardé, même quand eBay les
 * renvoie : d'un compte professionnel, seule sa raison sociale, qu'eBay affiche à ses acheteurs.
 */

export type EbayProfilePart = "identity" | "user" | "store";

export interface EbayStore {
  /** null quand eBay dit que le compte a une boutique sans avoir pu la décrire. */
  name: string | null;
  url: string | null;
  logoUrl: string | null;
  description: string | null;
}

export interface EbayProfile {
  username: string | null;
  accountType: "INDIVIDUAL" | "BUSINESS" | null;
  /** Raison sociale d'un compte professionnel. */
  businessName: string | null;
  /** Site eBay où le compte s'est inscrit (« EBAY_FR »). */
  registrationMarketplaceId: string | null;
  /** Score d'évaluation (le nombre affiché entre parenthèses à côté du pseudo). */
  feedbackScore: number | null;
  positiveFeedbackPercent: number | null;
  /** Date d'inscription sur eBay (ISO). */
  registeredAt: string | null;
  store: EbayStore | null;
  /** Lectures en échec au dernier relevé : leurs informations datent du relevé précédent, ou manquent. */
  missing: EbayProfilePart[];
}

/** Le profil gardé, tel que l'interface le reçoit : avec la date du relevé et l'adresse publique à ouvrir. */
export interface EbayProfileView extends EbayProfile {
  fetchedAt: Date;
  /** La boutique si le compte en a une, sinon sa page de membre sur le site où il vend. */
  url: string | null;
}

/** Une lecture du profil ne retient pas la tâche quotidienne : eBay a ce délai pour répondre. */
const PROFILE_TIMEOUT_MS = 8_000;
/** Description de la boutique : un texte court (eBay en admet bien plus). */
const DESCRIPTION_MAX_LENGTH = 300;

const text = (xml: string, name: string): string | null => {
  const raw = new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml)?.[1];
  return raw === undefined ? null : xmlDecode(raw).trim() || null;
};
const block = (xml: string, name: string): string | null => new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(xml)?.[1] ?? null;
const without = (xml: string, name: string): string => xml.replace(new RegExp(`<${name}>[\\s\\S]*?</${name}>`, "g"), "");
const number = (value: string | null): number | null => (value !== null && value !== "" && Number.isFinite(Number(value)) ? Number(value) : null);

/** Une adresse web donnée par eBay, en https ; null pour tout le reste. */
function webUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol === "http:") url.protocol = "https:";
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Ce que `getUser` (Commerce Identity) dit du compte. Coordonnées et noms de personnes sont laissés de côté. */
export function parseIdentityUser(body: unknown): Pick<EbayProfile, "username" | "accountType" | "businessName" | "registrationMarketplaceId"> {
  const user = (body ?? {}) as { username?: unknown; accountType?: unknown; registrationMarketplaceId?: unknown; businessAccount?: { name?: unknown } };
  const string = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);
  const accountType = string(user.accountType)?.toUpperCase();
  return {
    username: string(user.username),
    accountType: accountType === "BUSINESS" || accountType === "INDIVIDUAL" ? accountType : null,
    businessName: string(user.businessAccount?.name),
    registrationMarketplaceId: string(user.registrationMarketplaceId),
  };
}

/** Ce que `GetUser` (Trading) dit du vendeur : évaluations, inscription, boutique ou non. */
export function parseTradingUser(xml: string): Pick<EbayProfile, "username" | "feedbackScore" | "positiveFeedbackPercent" | "registeredAt"> & { storeOwner: boolean; storeUrl: string | null } {
  const user = block(xml, "User") ?? "";
  const seller = block(user, "SellerInfo") ?? "";
  // Hors de l'adresse d'inscription et des informations de vendeur, qui ont leurs propres éléments.
  const own = without(without(user, "RegistrationAddress"), "SellerInfo");
  const registered = text(own, "RegistrationDate");
  const registeredAt = registered && !Number.isNaN(Date.parse(registered)) ? new Date(registered).toISOString() : null;
  return {
    username: text(own, "UserID"),
    feedbackScore: number(text(own, "FeedbackScore")),
    positiveFeedbackPercent: number(text(own, "PositiveFeedbackPercent")),
    registeredAt,
    storeOwner: text(seller, "StoreOwner") === "true",
    storeUrl: webUrl(text(seller, "StoreURL")),
  };
}

/** Ce que `GetStore` (Trading) dit de la boutique ; null si la réponse n'en décrit pas. */
export function parseStore(xml: string): EbayStore | null {
  const store = block(xml, "Store");
  if (store === null) return null;
  const logo = block(store, "Logo") ?? "";
  // Les catégories de la boutique ont elles aussi un nom : on ne lit que les éléments de la boutique elle-même.
  const own = without(without(store, "CustomCategories"), "Logo");
  const description = text(own, "Description")?.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim() || null;
  return {
    name: text(own, "Name"),
    url: webUrl(text(own, "URL")),
    logoUrl: webUrl(text(logo, "URL")),
    description: description && description.length > DESCRIPTION_MAX_LENGTH ? `${description.slice(0, DESCRIPTION_MAX_LENGTH - 1).trimEnd()}…` : description,
  };
}

/** Page publique d'un membre sur le site où il vend. Le bac à sable n'a pas d'adresse par site. */
export function ebayMemberUrl(client: EbayClient, marketplaceId: EbayMarketplaceId, username: string): string {
  const web = client.config.environment === "sandbox" ? "https://sandbox.ebay.com" : EBAY_MARKETPLACES[marketplaceId].web;
  return `${web}/usr/${encodeURIComponent(username)}`;
}

interface StoredProfile { profile: EbayProfile | null; profileFetchedAt: Date | null; username: string | null }

async function stored(sql: Db, client: EbayClient): Promise<StoredProfile | null> {
  const [row] = await sql<StoredProfile[]>`
    select profile, profile_fetched_at, username from channel_accounts
     where channel = 'ebay' and environment = ${client.config.environment}`;
  return row ?? null;
}

/** Le profil gardé du compte connecté ; null sans compte connecté, ou tant qu'aucun relevé n'a abouti. */
export async function getEbayProfile(sql: Db, client: EbayClient, marketplaceId: EbayMarketplaceId): Promise<EbayProfileView | null> {
  const row = await stored(sql, client);
  if (!row?.profile || !row.profileFetchedAt) return null;
  const username = row.profile.username ?? row.username;
  return {
    ...row.profile, username, fetchedAt: row.profileFetchedAt,
    url: row.profile.store?.url ?? (username ? ebayMemberUrl(client, marketplaceId, username) : null),
  };
}

const EMPTY: EbayProfile = {
  username: null, accountType: null, businessName: null, registrationMarketplaceId: null,
  feedbackScore: null, positiveFeedbackPercent: null, registeredAt: null, store: null, missing: [],
};

/**
 * Relit le profil chez eBay et le garde. Ne lève jamais d'erreur d'eBay : une lecture en échec est notée dans les
 * journaux et dans `missing`, les autres sont gardées. `refreshed` est faux quand rien n'a pu être lu (pas de compte
 * connecté, connexion perdue, eBay injoignable) : le profil gardé reste alors tel quel.
 */
export async function refreshEbayProfile(sql: Db, client: EbayClient, marketplaceId: EbayMarketplaceId): Promise<{ profile: EbayProfile | null; refreshed: boolean }> {
  const before = await stored(sql, client);
  if (!before) return { profile: null, refreshed: false };
  const failed = (part: string, e: unknown) => console.warn(`[ebay] profil : ${part} illisible`, e instanceof Error ? e.message : e);
  try {
    // Le jeton d'abord, une seule fois : sans lui (connexion perdue), aucune des lectures n'aboutirait.
    await client.accessToken();
  } catch (e) {
    failed("jeton", e);
    return { profile: before.profile, refreshed: false };
  }
  const siteId = EBAY_MARKETPLACES[marketplaceId].siteId;
  const missing: EbayProfilePart[] = [];
  const attempt = async <T>(part: EbayProfilePart, read: () => Promise<T>): Promise<T | null> => {
    try {
      return await read();
    } catch (e) {
      missing.push(part);
      failed(part, e);
      return null;
    }
  };
  // L'une après l'autre : chaque appel prend son jeton dans la transaction de la requête.
  const identity = await attempt("identity", async () =>
    parseIdentityUser(await client.request("GET", "/commerce/identity/v1/user/", { host: "apiz", step: "lecture du profil", timeoutMs: PROFILE_TIMEOUT_MS })));
  const user = await attempt("user", async () => parseTradingUser(await client.trading("GetUser", siteId, "", { timeoutMs: PROFILE_TIMEOUT_MS })));
  if (!identity && !user) return { profile: before.profile, refreshed: false };

  const previous = before.profile ?? EMPTY;
  let store = previous.store;
  if (user) {
    store = null;
    if (user.storeOwner) {
      const read = await attempt("store", async () => parseStore(await client.trading("GetStore", siteId, "", { timeoutMs: PROFILE_TIMEOUT_MS })));
      // Boutique illisible : celle du relevé précédent, sinon au moins son adresse, que GetUser donne.
      store = read ? { ...read, url: read.url ?? user.storeUrl } : previous.store ?? (user.storeUrl ? { name: null, url: user.storeUrl, logoUrl: null, description: null } : null);
    }
  }
  const profile: EbayProfile = {
    username: identity?.username ?? user?.username ?? previous.username ?? before.username,
    accountType: identity ? identity.accountType : previous.accountType,
    businessName: identity ? identity.businessName : previous.businessName,
    registrationMarketplaceId: identity ? identity.registrationMarketplaceId : previous.registrationMarketplaceId,
    feedbackScore: user ? user.feedbackScore : previous.feedbackScore,
    positiveFeedbackPercent: user ? user.positiveFeedbackPercent : previous.positiveFeedbackPercent,
    registeredAt: user ? user.registeredAt : previous.registeredAt,
    store,
    missing,
  };
  // Le pseudo du compte suit celui d'eBay : c'est par lui qu'une suppression de compte eBay retrouve la connexion (#120).
  await sql`
    update channel_accounts
       set profile = ${sql.json(profile as never)}, profile_fetched_at = now(), username = coalesce(${identity?.username ?? null}, username)
     where channel = 'ebay' and environment = ${client.config.environment}`;
  return { profile, refreshed: true };
}

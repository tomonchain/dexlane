import { createHash, verify } from "node:crypto";
import type { Db } from "@dexlane/db";
import { EBAY_HOSTS, type EbayConfig } from "./api";

/*
 * Notifications de suppression de compte d'eBay (Marketplace Account Deletion, #120). eBay les exige pour donner des
 * clés de production : quand un membre d'eBay supprime son compte, l'application efface ses données personnelles.
 * Voir https://developer.ebay.com/marketplace-account-deletion.
 *   - Vérification de la route : `GET ?challenge_code=…` → `challengeResponse` = SHA-256(code + jeton + adresse).
 *   - Notification : `POST`, signée (en-tête X-EBAY-SIGNATURE, ECDSA) avec une clé publique qu'on demande à eBay.
 */

/** La réponse au test d'eBay : empreinte SHA-256 (hexadécimal) du code, du jeton de vérification et de l'adresse. */
export function challengeResponse(challengeCode: string, verificationToken: string, endpoint: string): string {
  return createHash("sha256").update(challengeCode).update(verificationToken).update(endpoint).digest("hex");
}

/** L'en-tête X-EBAY-SIGNATURE : du JSON en base64, `{ alg, kid, signature, digest }`. */
export function parseSignature(header: string): { kid: string; signature: string; digest: string } | null {
  try {
    const parsed = JSON.parse(Buffer.from(header, "base64").toString("utf8")) as { kid?: unknown; signature?: unknown; digest?: unknown };
    if (typeof parsed.kid !== "string" || typeof parsed.signature !== "string") return null;
    return { kid: parsed.kid, signature: parsed.signature, digest: typeof parsed.digest === "string" ? parsed.digest : "SHA1" };
  } catch {
    return null;
  }
}

/** Une clé publique d'eBay, remise au format PEM quand elle arrive sur une seule ligne. */
export function toPem(key: string): string {
  const body = key.replace(/-----(BEGIN|END) PUBLIC KEY-----/g, "").replace(/\s+/g, "");
  return `-----BEGIN PUBLIC KEY-----\n${body.match(/.{1,64}/g)!.join("\n")}\n-----END PUBLIC KEY-----\n`;
}

/** La signature du corps, tel que reçu, est-elle bien celle d'eBay ? */
export function verifyNotification(body: string, signature: { signature: string; digest: string }, publicKey: string): boolean {
  try {
    return verify(signature.digest.toLowerCase() === "sha256" ? "sha256" : "sha1", Buffer.from(body), { key: toPem(publicKey), dsaEncoding: "der" }, Buffer.from(signature.signature, "base64"));
  } catch {
    return false;
  }
}

/**
 * Les clés publiques d'eBay (Notification API), demandées avec un jeton d'application et gardées en mémoire : eBay en
 * change rarement, et demande de ne pas l'appeler à chaque notification.
 */
/** Le jeton d'application suffit : l'App ID et le Cert ID, sans RuName (#157). */
export function ebayPublicKeys(config: Pick<EbayConfig, "environment" | "clientId" | "clientSecret">, fetcher: typeof fetch = fetch): (kid: string) => Promise<string> {
  const hosts = EBAY_HOSTS[config.environment];
  const keys = new Map<string, string>();
  let token: { value: string; expiresAt: number } | null = null;
  const appToken = async (): Promise<string> => {
    if (token && token.expiresAt > Date.now() + 60_000) return token.value;
    const basic = Buffer.from(`${config.clientId}:${config.clientSecret}`).toString("base64");
    const res = await fetcher(`${hosts.api}/identity/v1/oauth2/token`, {
      method: "POST",
      headers: { Authorization: `Basic ${basic}`, "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({ grant_type: "client_credentials", scope: "https://api.ebay.com/oauth/api_scope" }).toString(),
      signal: AbortSignal.timeout(20_000),
    });
    const data = (await res.json().catch(() => null)) as { access_token?: string; expires_in?: number } | null;
    if (!res.ok || !data?.access_token) throw new Error(`eBay application token refused (HTTP ${res.status})`);
    token = { value: data.access_token, expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000 };
    return token.value;
  };
  return async (kid) => {
    const known = keys.get(kid);
    if (known) return known;
    const res = await fetcher(`${hosts.api}/commerce/notification/v1/public_key/${encodeURIComponent(kid)}`, {
      headers: { Authorization: `Bearer ${await appToken()}`, Accept: "application/json" },
      signal: AbortSignal.timeout(20_000),
    });
    const data = (await res.json().catch(() => null)) as { key?: string } | null;
    if (!res.ok || !data?.key) throw new Error(`eBay public key ${kid} not available (HTTP ${res.status})`);
    keys.set(kid, data.key);
    return data.key;
  };
}

/**
 * Efface ce que Dexlane garde d'un compte eBay supprimé, dans tous les comptes : le nom et l'adresse de livraison des
 * commandes où il était l'acheteur (le reste de la vente, sans personne, demeure), et la connexion d'un compte vendeur
 * relié à ce compte eBay. Rien n'est gardé du pseudo.
 */
export async function eraseEbayMember(root: Db, member: { username: string | null }): Promise<{ orders: number; connections: number; accountIds: string[] }> {
  const username = member.username?.trim();
  if (!username) return { orders: 0, connections: 0, accountIds: [] };
  const orders = await root`
    update orders set shipping_address = null, updated_at = now()
     where channel = 'ebay' and shipping_address is not null
       and (shipping_address ->> 'buyer' = ${username} or shipping_address ->> 'name' = ${username})`;
  // Les comptes Dexlane qui avaient connecté ce compte eBay : prévenus par e-mail (#156).
  const connections = await root<{ accountId: string }[]>`delete from channel_accounts where channel = 'ebay' and username = ${username} returning account_id`;
  return { orders: orders.count, connections: connections.length, accountIds: connections.map((c) => c.accountId) };
}

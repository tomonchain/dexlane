import { createHmac, timingSafeEqual } from "node:crypto";
import type { CategoryId } from "./categories";

/**
 * Lien de désinscription d'une catégorie : il désigne l'utilisateur, son compte et la catégorie, signés avec le secret
 * du serveur. Il marche sans connexion et ne désabonne que sa catégorie. Il n'expire pas (obligation des en-têtes
 * List-Unsubscribe) ; il ne donne accès à rien d'autre.
 */
export interface UnsubscribeClaim {
  accountId: string;
  userId: string;
  category: CategoryId;
}

const sign = (secret: string, data: string) => createHmac("sha256", secret).update(`email-unsubscribe:v1:${data}`).digest("base64url");

export function unsubscribeToken(secret: string, claim: UnsubscribeClaim): string {
  const data = Buffer.from(JSON.stringify({ a: claim.accountId, u: claim.userId, c: claim.category })).toString("base64url");
  return `${data}.${sign(secret, data)}`;
}

export function verifyUnsubscribeToken(secret: string, token: string): UnsubscribeClaim | null {
  const [data, signature] = token.split(".");
  if (!data || !signature || token.length > 1000) return null;
  const expected = Buffer.from(sign(secret, data));
  const presented = Buffer.from(signature);
  if (expected.length !== presented.length || !timingSafeEqual(expected, presented)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(data, "base64url").toString("utf8")) as { a?: unknown; u?: unknown; c?: unknown };
    if (typeof parsed.a !== "string" || typeof parsed.u !== "string" || typeof parsed.c !== "string") return null;
    return { accountId: parsed.a, userId: parsed.u, category: parsed.c as CategoryId };
  } catch {
    return null;
  }
}

/**
 * Signature du webhook de Resend (format Svix) : `svix-id`, `svix-timestamp`, `svix-signature` (« v1,<base64> », une ou
 * plusieurs séparées par des espaces), HMAC-SHA256 de « id.timestamp.corps » avec le secret `whsec_…` décodé de base64.
 * Un horodatage à plus de 5 minutes est refusé (rejeu).
 */
export function verifyWebhookSignature(
  secret: string,
  headers: { id: string | null; timestamp: string | null; signature: string | null },
  body: string,
  now = new Date(),
): boolean {
  if (!headers.id || !headers.timestamp || !headers.signature) return false;
  const ts = Number(headers.timestamp);
  if (!Number.isFinite(ts) || Math.abs(now.getTime() / 1000 - ts) > 300) return false;
  const key = Buffer.from(secret.startsWith("whsec_") ? secret.slice("whsec_".length) : secret, "base64");
  const expected = createHmac("sha256", key).update(`${headers.id}.${headers.timestamp}.${body}`).digest();
  return headers.signature.split(" ").some((part) => {
    const [version, value] = part.split(",");
    if (version !== "v1" || !value) return false;
    const presented = Buffer.from(value, "base64");
    return presented.length === expected.length && timingSafeEqual(presented, expected);
  });
}

import type { Hono } from "hono";
import type { Db } from "@dexlane/db";
import { challengeResponse, eraseEbayMember, parseSignature, verifyNotification } from "@dexlane/listings";
import type { Env } from "./env";
import { accountOwner } from "@dexlane/email";
import { HttpError } from "./http";
import type { Emails } from "./mailer";

/*
 * Notifications de suppression de compte d'eBay (#120), relayées par le serveur web depuis /ebay/account-deletion :
 * la vérification de la route par eBay, puis les notifications signées. Voir packages/listings/src/ebay/deletion.ts.
 */

export interface EbayDeletionDeps {
  root: Db;
  /** Prévient le vendeur dont le compte eBay connecté a été fermé (#156). */
  emails: Emails;
  /** Jeton de vérification déclaré chez eBay (`EBAY_DELETION_TOKEN`) ; null : la route n'est pas branchée. */
  verificationToken: () => string | null;
  /** Adresse publique de la route, telle que déclarée chez eBay. */
  endpoint: () => string;
  /**
   * La lecture des clés publiques d'eBay, d'après les identifiants du moment (saisis dans l'application compris, #154) ;
   * null sans identifiants eBay.
   */
  publicKey: () => ((kid: string) => Promise<string>) | null;
  onError: (err: unknown) => void;
}

/** Un refus fait à eBay, noté dans les journaux avec sa raison : sans lui, on ne voit pas pourquoi eBay échoue (#157). */
function refuse(status: 400 | 412 | 503, code: string, message: string): never {
  console.warn(`[ebay-deletion] ${status} ${code} : ${message}`);
  throw new HttpError(status, code, message);
}

export function registerEbayDeletionRoutes(app: Hono<Env>, deps: EbayDeletionDeps): void {
  /** Test de la route par eBay : la réponse prouve qu'on connaît le jeton de vérification. */
  app.get("/api/public/ebay/account-deletion", (c) => {
    const token = deps.verificationToken();
    if (!token) refuse(503, "NOT_CONFIGURED", "EBAY_DELETION_TOKEN is not set");
    const code = c.req.query("challenge_code");
    if (!code) refuse(400, "CHALLENGE_REQUIRED", "challenge_code is required");
    return c.json({ challengeResponse: challengeResponse(code, token, deps.endpoint()) });
  });

  /**
   * Une notification d'eBay : signature vérifiée (412 sinon, comme le fait le kit d'eBay), puis effacement des données
   * du compte supprimé. 204 : eBay n'attend rien d'autre ; une erreur de notre côté (500) lui fait renvoyer la notification.
   */
  app.post("/api/public/ebay/account-deletion", async (c) => {
    const publicKey = deps.publicKey();
    if (!deps.verificationToken()) refuse(503, "NOT_CONFIGURED", "EBAY_DELETION_TOKEN is not set");
    if (!publicKey) refuse(503, "NOT_CONFIGURED", "EBAY_CLIENT_ID and EBAY_CLIENT_SECRET are needed to read eBay's public key");
    const body = await c.req.text();
    const signature = parseSignature(c.req.header("X-EBAY-SIGNATURE") ?? "");
    if (!signature) refuse(412, "BAD_SIGNATURE", "missing or unreadable X-EBAY-SIGNATURE");
    const key = await publicKey(signature.kid).catch((e: unknown) => {
      console.error(`[ebay-deletion] clé publique d'eBay illisible (${(e as Error).message})`);
      throw e;
    });
    if (!verifyNotification(body, signature, key)) refuse(412, "BAD_SIGNATURE", "invalid eBay signature");
    const notification = JSON.parse(body) as { metadata?: { topic?: string }; notification?: { notificationId?: string; data?: { username?: string } } };
    if (notification.metadata?.topic === "MARKETPLACE_ACCOUNT_DELETION") {
      const username = notification.notification?.data?.username ?? null;
      const erased = await eraseEbayMember(deps.root, { username });
      // Un compte Dexlane avait connecté ce compte eBay : son propriétaire est prévenu.
      for (const accountId of erased.accountIds) {
        const owner = await accountOwner(deps.root, accountId);
        if (!owner) continue;
        await deps.emails.enqueue(deps.root, {
          template: "ebay_account_closed", key: notification.notification?.notificationId ?? `${accountId}:${username}`, accountId, userId: owner.id,
          vars: { username: username ?? "" },
        }).catch(deps.onError);
      }
    }
    return c.body(null, 204);
  });
}

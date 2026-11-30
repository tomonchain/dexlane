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

export function registerEbayDeletionRoutes(app: Hono<Env>, deps: EbayDeletionDeps): void {
  /** Test de la route par eBay : la réponse prouve qu'on connaît le jeton de vérification. */
  app.get("/api/public/ebay/account-deletion", (c) => {
    const token = deps.verificationToken();
    if (!token) throw new HttpError(503, "NOT_CONFIGURED", "EBAY_DELETION_TOKEN is not set");
    const code = c.req.query("challenge_code");
    if (!code) throw new HttpError(400, "CHALLENGE_REQUIRED", "challenge_code is required");
    return c.json({ challengeResponse: challengeResponse(code, token, deps.endpoint()) });
  });

  /**
   * Une notification d'eBay : signature vérifiée (412 sinon, comme le fait le kit d'eBay), puis effacement des données
   * du compte supprimé. 204 : eBay n'attend rien d'autre ; une erreur de notre côté (500) lui fait renvoyer la notification.
   */
  app.post("/api/public/ebay/account-deletion", async (c) => {
    const publicKey = deps.publicKey();
    if (!deps.verificationToken() || !publicKey) throw new HttpError(503, "NOT_CONFIGURED", "eBay account deletion is not configured");
    const body = await c.req.text();
    const signature = parseSignature(c.req.header("X-EBAY-SIGNATURE") ?? "");
    if (!signature) throw new HttpError(412, "BAD_SIGNATURE", "missing or unreadable X-EBAY-SIGNATURE");
    if (!verifyNotification(body, signature, await publicKey(signature.kid))) throw new HttpError(412, "BAD_SIGNATURE", "invalid eBay signature");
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

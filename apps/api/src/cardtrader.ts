import type { Hono } from "hono";
import { z } from "zod";
import type { Db } from "@dexlane/db";
import { requireBeta } from "@dexlane/insights";
import {
  CardTraderClient, cardTraderAccount, cardTraderCoverage, cardTraderEncryptedToken, removeCardTraderAccount, saveCardTraderAccount,
} from "@dexlane/listings";
import type { Env } from "./env";
import { HttpError, parseJsonBody } from "./http";
import { decryptSecret, encryptSecret } from "./secrets";

/*
 * CardTrader : le compte du vendeur et ses cartes face au catalogue de CardTrader (#258). Le vendeur colle son jeton
 * personnel ; il est vérifié auprès de CardTrader, puis gardé chiffré, jamais renvoyé. La mise en ligne des annonces
 * et l'import des commandes viennent ensuite : pour le moment, rien n'est écrit chez CardTrader.
 */

/** Le canal CardTrader réel est en test (accès anticipé, #97). */
export const CARDTRADER_FEATURE = "cardtrader";

const tokenBody = z.object({ token: z.string().trim().min(20).max(4000).regex(/^\S+$/) });

export function registerCardTraderRoutes(app: Hono<Env>, deps: { sql: Db; fetcher?: typeof fetch }): void {
  const { sql } = deps;

  const connection = async () => ({ account: await cardTraderAccount(sql) });
  /** Le client du compte connecté. Son jeton est déchiffré à chaque appel, jamais gardé en mémoire. */
  const client = () => new CardTraderClient(async () => {
    const encrypted = await cardTraderEncryptedToken(sql);
    const token = encrypted ? decryptSecret(encrypted) : null;
    // Illisible : la clé de chiffrement de l'installation a changé ; le vendeur recolle son jeton.
    if (!token) throw new HttpError(409, "CARDTRADER_NOT_CONNECTED", "no CardTrader account is connected");
    return token;
  }, deps.fetcher);

  app.get("/api/channels/cardtrader/connection", async (c) => c.json(await connection()));

  app.put("/api/channels/cardtrader/connection", async (c) => {
    await requireBeta(sql, CARDTRADER_FEATURE);
    const { token } = await parseJsonBody(c, tokenBody);
    // Le jeton est essayé avant d'être gardé : CardTrader dit à quel compte il appartient.
    const { name } = await new CardTraderClient(async () => token, deps.fetcher).account();
    await saveCardTraderAccount(sql, { encryptedToken: encryptSecret(token), username: name });
    await sql`
      insert into audit_events (actor, action, entity, entity_id, after)
      values (${c.var.actor}, 'channel_connected', 'channel', 'cardtrader', ${sql.json({ username: name })})`;
    return c.json(await connection());
  });

  app.delete("/api/channels/cardtrader/connection", async (c) => {
    if (await removeCardTraderAccount(sql)) {
      await sql`insert into audit_events (actor, action, entity, entity_id) values (${c.var.actor}, 'channel_disconnected', 'channel', 'cardtrader')`;
    }
    return c.json(await connection());
  });

  /**
   * Les cartes du stock vendable face au catalogue de CardTrader. Lit quelques extensions par appel : à relancer tant
   * que `pending` n'est pas à zéro.
   */
  app.post("/api/channels/cardtrader/coverage", async (c) => {
    await requireBeta(sql, CARDTRADER_FEATURE);
    // Même quand tout est déjà lu : le contrôle est celui d'un compte connecté.
    if (!(await cardTraderAccount(sql))) throw new HttpError(409, "CARDTRADER_NOT_CONNECTED", "no CardTrader account is connected");
    return c.json(await cardTraderCoverage(sql, client()));
  });
}

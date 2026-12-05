import type { Db } from "@dexlane/db";

/*
 * Le compte CardTrader d'un vendeur (#258) : son jeton personnel, gardé chiffré dans `channel_accounts` (la colonne du
 * jeton de renouvellement d'eBay), et son nom pour l'afficher. Le chiffrement appartient à l'API, qui tient la clé :
 * ici, le jeton n'est jamais en clair.
 */

const CHANNEL = "cardtrader";

export interface CardTraderAccount {
  username: string | null;
  connectedAt: Date;
}

export async function cardTraderAccount(sql: Db): Promise<CardTraderAccount | null> {
  const [row] = await sql<CardTraderAccount[]>`select username, connected_at from channel_accounts where channel = ${CHANNEL}`;
  return row ?? null;
}

/** Le jeton chiffré du compte, ou null sans compte connecté. */
export async function cardTraderEncryptedToken(sql: Db): Promise<string | null> {
  const [row] = await sql<{ refreshToken: string }[]>`select refresh_token from channel_accounts where channel = ${CHANNEL}`;
  return row?.refreshToken ?? null;
}

export async function saveCardTraderAccount(sql: Db, input: { encryptedToken: string; username: string }): Promise<void> {
  await sql`
    insert into channel_accounts (channel, environment, username, refresh_token)
    values (${CHANNEL}, 'production', ${input.username}, ${input.encryptedToken})
    on conflict (account_id, channel) do update set
      username = excluded.username, refresh_token = excluded.refresh_token, connected_at = now(), broken_at = null, broken_cause = null`;
}

/** Oublie le compte ; renvoie s'il y en avait un. */
export async function removeCardTraderAccount(sql: Db): Promise<boolean> {
  const rows = await sql`delete from channel_accounts where channel = ${CHANNEL} returning 1`;
  return rows.length > 0;
}

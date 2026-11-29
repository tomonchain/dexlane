import type { Db } from "@dexlane/db";
import { DomainError } from "@dexlane/shared";

/*
 * Accès anticipé aux fonctionnalités en test (#97), par compte : avantage du niveau 3 (progression), ou ouvert à la main
 * (administration de l'édition hébergée, testeurs). Le registre des fonctionnalités est BETA_FEATURES (@dexlane/shared).
 */

/**
 * Le compte (celui de `sql`, cloisonné) a-t-il l'accès anticipé ? Le sien, ou celui que l'administrateur a ouvert à toute
 * l'installation (réglages de l'installation, #132).
 */
export async function hasBetaAccess(sql: Db): Promise<boolean> {
  const [row] = await sql<{ beta: boolean }[]>`
    select coalesce((select beta from account_progress), false)
        or coalesce((select (settings->'earlyAccess'->>'all')::boolean from instance_settings), false) as beta`;
  return row?.beta ?? false;
}

/** Garde d'une route en test : 403 `BETA_ONLY` pour un compte sans accès anticipé. */
export async function requireBeta(sql: Db, feature: string): Promise<void> {
  if (!(await hasBetaAccess(sql))) {
    throw new DomainError("BETA_ONLY", "cette fonctionnalité est en test : elle s'ouvre avec l'accès anticipé (niveau 3)", { feature });
  }
}

/** Ouvre ou ferme l'accès anticipé d'un compte (base sans cloisonnement), avec une trace dans son journal d'audit. */
export async function setBetaAccess(root: Db, accountId: string, beta: boolean, actor: string): Promise<void> {
  await root`
    insert into account_progress (account_id, beta) values (${accountId}, ${beta})
    on conflict (account_id) do update set beta = excluded.beta`;
  await root`
    insert into audit_events (account_id, actor, action, entity, entity_id, after)
    values (${accountId}, ${actor}, ${beta ? "beta_granted" : "beta_revoked"}, 'account', ${accountId}, ${root.json({ beta })})`;
}

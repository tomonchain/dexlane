import type { Db } from "@dexlane/db";
import { apiEdition } from "./edition";
import { getInstanceSettings } from "./instance";

/**
 * Ce qui se fait pour chaque compte créé (#132) : l'accès anticipé d'office quand l'installation le prévoit, puis ce que
 * l'édition y ajoute. Un échec n'empêche pas la création du compte.
 */
export async function initializeAccount(root: Db, accountId: string, onError: (err: unknown) => void = console.error): Promise<void> {
  try {
    if ((await getInstanceSettings(root)).earlyAccess.newAccounts) {
      await root`
        insert into account_progress (account_id, beta) values (${accountId}, true)
        on conflict (account_id) do update set beta = true`;
    }
    await apiEdition.accountCreated({ root, accountId });
  } catch (err) {
    onError(err);
  }
}

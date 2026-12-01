import type { Db } from "@dexlane/db";
import { apiEdition } from "./edition";
import { getInstanceSettings } from "./instance";

/**
 * Ce qui se fait pour chaque compte créé (#132) : l'accès anticipé d'office quand l'installation le prévoit, puis ce que
 * l'édition y ajoute. Un échec n'empêche pas la création du compte.
 */
export async function initializeAccount(
  root: Db, accountId: string, opts: { signupCode?: string | null; onError?: (err: unknown) => void } = {},
): Promise<void> {
  const onError = opts.onError ?? console.error;
  try {
    if ((await getInstanceSettings(root)).earlyAccess.newAccounts) {
      await root`
        insert into account_progress (account_id, beta) values (${accountId}, true)
        on conflict (account_id) do update set beta = true`;
    }
    // Le code d'offre saisi à l'inscription (flyer), que l'édition peut appliquer (#170).
    await apiEdition.accountCreated({ root, accountId, signupCode: opts.signupCode?.trim() || null });
  } catch (err) {
    onError(err);
  }
}

import type { Db } from "@dexlane/db";
import { unsubscribeAll } from "./preferences";

/*
 * Retours du service d'envoi (webhook Resend, #156) : un rebond définitif rend l'adresse invalide (plus aucun envoi,
 * bandeau dans l'application) ; une plainte pour spam désabonne de toutes les catégories désactivables.
 */

export interface ProviderEvent {
  type: string;
  data?: {
    email_id?: string;
    to?: string[] | string;
    bounce?: { type?: string; subType?: string; message?: string };
  };
}

const addresses = (to: string[] | string | undefined) => (Array.isArray(to) ? to : to ? [to] : []).map((a) => a.trim().toLowerCase()).filter(Boolean);

export async function handleProviderEvent(root: Db, event: ProviderEvent): Promise<{ handled: boolean }> {
  const to = addresses(event.data?.to);
  if (event.type === "email.bounced") {
    // Un rebond temporaire (boîte pleine, serveur indisponible) ne rend pas l'adresse invalide.
    const kind = event.data?.bounce?.type ?? "Permanent";
    if (kind !== "Permanent") return { handled: false };
    const detail = [event.data?.bounce?.subType, event.data?.bounce?.message].filter(Boolean).join(" : ").slice(0, 300) || null;
    for (const address of to) {
      await root`insert into email_suppressions (address, reason, detail) values (${address}, 'bounce', ${detail}) on conflict (address) do nothing`;
    }
    if (event.data?.email_id) await root`update email_log set error = 'bounced' where provider_id = ${event.data.email_id}`;
    return { handled: true };
  }
  if (event.type === "email.complained") {
    for (const address of to) {
      const users = await root<{ id: string; accountId: string | null }[]>`select id, "accountId" as account_id from auth_users where lower(email) = ${address}`;
      for (const user of users) {
        if (user.accountId) await unsubscribeAll(root, { accountId: user.accountId, userId: user.id, source: "complaint" });
      }
    }
    if (event.data?.email_id) await root`update email_log set error = 'complained' where provider_id = ${event.data.email_id}`;
    return { handled: true };
  }
  return { handled: false };
}

/** L'adresse de cet utilisateur est-elle invalide (rebond définitif) ? */
export async function addressStatus(root: Db, address: string): Promise<{ invalid: boolean; since: Date | null }> {
  const [row] = await root<{ createdAt: Date }[]>`select created_at from email_suppressions where address = ${address.trim().toLowerCase()}`;
  return { invalid: !!row, since: row?.createdAt ?? null };
}

/** L'utilisateur dit avoir réglé le problème (boîte réactivée) : l'adresse peut recevoir à nouveau. */
export async function clearSuppression(root: Db, address: string): Promise<void> {
  await root`delete from email_suppressions where address = ${address.trim().toLowerCase()}`;
}

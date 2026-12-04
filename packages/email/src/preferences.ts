import type { Db } from "@dexlane/db";
import { CATEGORIES, OPTIONAL_CATEGORIES, categoryAvailable, type CategoryId } from "./categories";
import { messages, type Locale } from "./template";

/** Le texte exact de la case de consentement, gardé avec chaque accord : celui de la langue dans laquelle elle a été lue. */
export const marketingConsentText = (locale?: string | null) => messages(locale).marketingConsent;

export type ConsentSource = "signup" | "settings" | "unsubscribe" | "complaint";

export interface EmailPreferences {
  /** État de chaque catégorie désactivable ouverte sur l'installation. */
  categories: Partial<Record<CategoryId, boolean>>;
  /** Dernier consentement à la lettre d'information, s'il y en a un. */
  marketingConsent: { granted: boolean; at: Date; source: ConsentSource } | null;
}

/**
 * Préférences d'un utilisateur. `sql` voit le compte de l'utilisateur (base cloisonnée), ou toute la base avec
 * `accountId` précisé.
 */
export async function getEmailPreferences(sql: Db, userId: string, accountId?: string): Promise<EmailPreferences> {
  const [row] = accountId
    ? await sql<{ categories: Record<string, boolean> }[]>`select categories from email_preferences where user_id = ${userId} and account_id = ${accountId}`
    : await sql<{ categories: Record<string, boolean> }[]>`select categories from email_preferences where user_id = ${userId}`;
  const [consent] = accountId
    ? await sql<{ granted: boolean; createdAt: Date; source: ConsentSource }[]>`
        select granted, created_at, source from email_consents where user_id = ${userId} and account_id = ${accountId} and category = 'marketing'
         order by created_at desc limit 1`
    : await sql<{ granted: boolean; createdAt: Date; source: ConsentSource }[]>`
        select granted, created_at, source from email_consents where user_id = ${userId} and category = 'marketing' order by created_at desc limit 1`;
  const stored = row?.categories ?? {};
  const categories: Partial<Record<CategoryId, boolean>> = {};
  for (const id of OPTIONAL_CATEGORIES) {
    if (!categoryAvailable(id)) continue;
    // La lettre d'information ne part qu'avec un consentement en cours.
    categories[id] = CATEGORIES[id].consentRequired ? consent?.granted === true : (stored[id] ?? CATEGORIES[id].defaultOn);
  }
  return { categories, marketingConsent: consent ? { granted: consent.granted, at: consent.createdAt, source: consent.source } : null };
}

/** Cette catégorie peut-elle être envoyée à cet utilisateur ? Une catégorie obligatoire, toujours. */
export async function categoryEnabled(sql: Db, userId: string, category: CategoryId, accountId?: string): Promise<boolean> {
  if (CATEGORIES[category].mandatory) return categoryAvailable(category);
  if (!categoryAvailable(category)) return false;
  return (await getEmailPreferences(sql, userId, accountId)).categories[category] === true;
}

/**
 * Change les préférences d'un utilisateur. Les catégories obligatoires ne se désactivent pas. Pour la lettre
 * d'information, chaque changement enregistre un consentement ou son retrait, avec le texte exact et la source.
 */
export async function setEmailPreferences(
  sql: Db,
  input: { accountId: string; userId: string; change: Partial<Record<CategoryId, boolean>>; source: ConsentSource; locale?: Locale | null },
): Promise<EmailPreferences> {
  const current = await getEmailPreferences(sql, input.userId, input.accountId);
  const patch: Record<string, boolean> = {};
  for (const [id, value] of Object.entries(input.change) as [CategoryId, boolean][]) {
    const category = CATEGORIES[id];
    if (!category || category.mandatory || !categoryAvailable(id)) continue;
    if (category.consentRequired) {
      if (current.categories[id] !== value) {
        await sql`
          insert into email_consents (account_id, user_id, category, granted, text, source)
          values (${input.accountId}, ${input.userId}, ${id}, ${value}, ${marketingConsentText(input.locale)}, ${input.source})`;
      }
      continue;
    }
    patch[id] = value;
  }
  if (Object.keys(patch).length > 0) {
    await sql`
      insert into email_preferences (account_id, user_id, categories) values (${input.accountId}, ${input.userId}, ${sql.json(patch)})
      on conflict (account_id, user_id) do update set categories = email_preferences.categories || excluded.categories, updated_at = now()`;
  }
  return getEmailPreferences(sql, input.userId, input.accountId);
}

/** Plainte pour spam : l'utilisateur est désabonné de toutes les catégories désactivables. */
export async function unsubscribeAll(sql: Db, input: { accountId: string; userId: string; source: ConsentSource }): Promise<void> {
  const change = Object.fromEntries(OPTIONAL_CATEGORIES.map((id) => [id, false])) as Partial<Record<CategoryId, boolean>>;
  await setEmailPreferences(sql, { ...input, change });
}

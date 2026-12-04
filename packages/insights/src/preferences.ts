import type { Db } from "@dexlane/db";
import { defaultTimezone, recapEmailDefault } from "./config/progression";
import { isTimezone } from "@dexlane/shared";
import { checkTimezone } from "./sql";

/** Réglages propres à chaque utilisateur d'un compte (table `user_preferences`). */
export interface UserPreferences {
  timezone: string;
  /** « Afficher le niveau et les succès ». */
  showProgression: boolean;
  /** E-mail qui annonce le récap du mois. */
  recapEmail: boolean;
  /** Bloc de démarrage masqué de l'accueil. */
  onboardingHidden: boolean;
  achievementsSeenAt: Date | null;
  retroMessageSeenAt: Date | null;
}

export const DEFAULT_PREFERENCES: UserPreferences = {
  timezone: defaultTimezone, showProgression: true, recapEmail: recapEmailDefault, onboardingHidden: false,
  achievementsSeenAt: null, retroMessageSeenAt: null,
};

/**
 * Réglages d'un utilisateur ; sans utilisateur (script, tâche planifiée), les réglages par défaut. Tant qu'il n'a pas de
 * fuseau (l'application le renseigne à sa première ouverture, voir `detectTimezone`), c'est celui par défaut.
 */
export async function getPreferences(sql: Db, userId: string | null | undefined): Promise<UserPreferences> {
  if (!userId) return DEFAULT_PREFERENCES;
  const [row] = await sql<UserPreferences[]>`
    select coalesce(timezone, ${defaultTimezone}) as timezone, show_progression, recap_email, onboarding_hidden, achievements_seen_at, retro_message_seen_at
      from user_preferences where user_id = ${userId}`;
  return row ?? DEFAULT_PREFERENCES;
}

/**
 * Le fuseau de l'appareil devient celui d'un utilisateur qui n'en a pas encore (#218) : un compte ouvert à New York
 * compte ses journées à l'heure de New York sans rien régler. Un fuseau déjà choisi, ou un nom inconnu, ne change rien.
 */
export async function detectTimezone(sql: Db, userId: string, device: string | null | undefined): Promise<void> {
  if (!isTimezone(device)) return;
  await sql`
    insert into user_preferences (user_id, timezone) values (${userId}, ${device})
    on conflict (account_id, user_id) do update set timezone = excluded.timezone, updated_at = now()
     where user_preferences.timezone is null`;
}

export type PreferencesChange = Partial<Pick<UserPreferences, "timezone" | "showProgression" | "recapEmail" | "onboardingHidden">> & {
  /** Les succès débloqués jusqu'ici ont été annoncés. */
  achievementsSeen?: boolean;
  retroMessageSeen?: boolean;
};

export async function savePreferences(sql: Db, userId: string, change: PreferencesChange): Promise<UserPreferences> {
  const next = { ...(await getPreferences(sql, userId)) };
  // Sans changement de fuseau, celui en base est gardé tel quel : vide, il reste à renseigner d'après l'appareil.
  const timezone = change.timezone !== undefined ? checkTimezone(change.timezone) : null;
  if (timezone) next.timezone = timezone;
  if (change.showProgression !== undefined) next.showProgression = change.showProgression;
  if (change.recapEmail !== undefined) next.recapEmail = change.recapEmail;
  if (change.onboardingHidden !== undefined) next.onboardingHidden = change.onboardingHidden;
  if (change.achievementsSeen) next.achievementsSeenAt = new Date();
  if (change.retroMessageSeen) next.retroMessageSeenAt = next.retroMessageSeenAt ?? new Date();
  await sql`
    insert into user_preferences (user_id, timezone, show_progression, recap_email, onboarding_hidden, achievements_seen_at, retro_message_seen_at)
    values (${userId}, ${timezone}, ${next.showProgression}, ${next.recapEmail}, ${next.onboardingHidden}, ${next.achievementsSeenAt}, ${next.retroMessageSeenAt})
    on conflict (account_id, user_id) do update set
      timezone = coalesce(excluded.timezone, user_preferences.timezone), show_progression = excluded.show_progression, recap_email = excluded.recap_email,
      onboarding_hidden = excluded.onboarding_hidden, achievements_seen_at = excluded.achievements_seen_at,
      retro_message_seen_at = excluded.retro_message_seen_at, updated_at = now()`;
  return next;
}

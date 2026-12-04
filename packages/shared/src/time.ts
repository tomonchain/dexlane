/** Fuseau d'un compte qui n'en a pas choisi : celui d'origine de l'application. */
export const DEFAULT_TIMEZONE = "Europe/Paris";

/**
 * Un fuseau par son nom (« America/New_York », « UTC ») connu du moteur JavaScript. Un décalage (« +01:00 ») n'en est
 * pas un : Postgres, où le fuseau finit dans `at time zone`, le lit dans l'autre sens.
 */
export function isTimezone(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 64) return false;
  if (value !== "UTC" && !/^[A-Za-z][A-Za-z_]*(\/[A-Za-z0-9_+-]+)+$/.test(value)) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** Date du jour dans un fuseau, « 2026-11-18 » : c'est le calendrier du vendeur qui fait foi, pas celui du serveur. */
export function todayIn(timezone: string, now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

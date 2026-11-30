/** Heures locales : plages d'envoi, plafond quotidien et récapitulatif du matin se comptent dans le fuseau de l'utilisateur. */

export interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

/** Le fuseau, s'il est connu ; sinon celui de Paris. */
export function safeTimeZone(timeZone: string | null | undefined): string {
  if (!timeZone) return "Europe/Paris";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return timeZone;
  } catch {
    return "Europe/Paris";
  }
}

export function localParts(date: Date, timeZone: string): LocalParts {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
    formatters.set(timeZone, f);
  }
  const p = Object.fromEntries(f.formatToParts(date).map((x) => [x.type, x.value]));
  return { year: Number(p.year), month: Number(p.month), day: Number(p.day), hour: Number(p.hour), minute: Number(p.minute) };
}

/** L'instant qui correspond à une heure locale donnée dans ce fuseau (la première, lors d'un changement d'heure). */
export function fromLocal(year: number, month: number, day: number, hour: number, minute: number, timeZone: string): Date {
  const wanted = Date.UTC(year, month - 1, day, hour, minute);
  let guess = wanted;
  for (let i = 0; i < 3; i++) {
    const p = localParts(new Date(guess), timeZone);
    const diff = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - wanted;
    if (diff === 0) break;
    guess -= diff;
  }
  return new Date(guess);
}

/** Le jour local décalé de `days` jours. */
function shiftDay(p: LocalParts, days: number): { year: number; month: number; day: number } {
  const d = new Date(Date.UTC(p.year, p.month - 1, p.day + days));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

/** Début du jour local qui contient `date`. */
export function startOfLocalDay(date: Date, timeZone: string): Date {
  const p = localParts(date, timeZone);
  return fromLocal(p.year, p.month, p.day, 0, 0, timeZone);
}

/** `hour` heures, heure locale, le jour de `date` décalé de `days` jours. */
export function localTimeOn(date: Date, timeZone: string, hour: number, days = 0): Date {
  const d = shiftDay(localParts(date, timeZone), days);
  return fromLocal(d.year, d.month, d.day, hour, 0, timeZone);
}

/** Maintenant s'il est dans la plage [start, end[ locale ; sinon le prochain début de plage. */
export function nextInWindow(now: Date, timeZone: string, window: { start: number; end: number }): Date {
  const p = localParts(now, timeZone);
  if (p.hour >= window.start && p.hour < window.end) return now;
  return localTimeOn(now, timeZone, window.start, p.hour < window.start ? 0 : 1);
}

/** La date du jour local, AAAA-MM-JJ. */
export function localDate(date: Date, timeZone: string): string {
  const p = localParts(date, timeZone);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

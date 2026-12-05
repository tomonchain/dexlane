/*
 * Temps des tâches planifiées (#271). Une tâche tourne dans une fonction arrêtée net à sa durée maximale : ce qui
 * n'est pas fini à ce moment-là est perdu, et le passage n'est pas noté. Chaque étape longue reçoit donc un délai tiré
 * du temps qui reste, et un compte ne commence pas s'il n'en reste pas assez : il attend le passage suivant.
 */

/** Durée maximale d'une tâche planifiée (`maxDuration` de sa route), en millisecondes. */
export const TASK_MAX_MS = 300_000;
/** Gardé pour finir : étapes communes à l'installation, passage noté. */
const WRAP_UP_MS = 30_000;
/** Gardé pour les étapes d'un compte qui suivent le relevé des cotes (publications, canaux, colis, e-mails, résumé). */
const ACCOUNT_STEPS_MS = 75_000;
/** Le relevé des cotes d'un compte : au plus ce délai, et pas la peine de le lancer pour moins que le plancher. */
const PRICES_MAX_MS = 150_000;
const PRICES_MIN_MS = 30_000;

/**
 * Délai à donner au relevé des cotes d'un compte, d'après le temps déjà passé dans la tâche quotidienne ; null quand il
 * n'en reste pas assez pour commencer un compte.
 */
export function dailyPriceDeadline(elapsedMs: number): number | null {
  const left = TASK_MAX_MS - WRAP_UP_MS - ACCOUNT_STEPS_MS - elapsedMs;
  return left < PRICES_MIN_MS ? null : Math.min(PRICES_MAX_MS, left);
}

/** Reste-t-il de quoi lancer une étape qui dure au plus `stepMs`, en gardant de quoi noter le passage ? */
export const taskHasTimeFor = (elapsedMs: number, stepMs: number): boolean => elapsedMs + stepMs + WRAP_UP_MS / 2 <= TASK_MAX_MS;

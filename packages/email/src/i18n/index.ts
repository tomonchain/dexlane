/** Textes des e-mails par langue, pour ce qui s'affiche aussi à l'écran (la case de la lettre d'information). */
import { en } from "./en";
import { fr, type Messages } from "./fr";

export { en, fr, type Messages };
export const TEXTS: Record<"fr" | "en", Messages> = { fr, en };
/** Les textes d'une langue de l'interface : les siens s'ils existent, sinon l'anglais ; le français pour le français. */
export const textsFor = (locale: string): Messages => (Object.hasOwn(TEXTS, locale) ? TEXTS[locale as "fr" | "en"] : en);

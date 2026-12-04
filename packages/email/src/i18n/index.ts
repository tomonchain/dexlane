/** Textes des e-mails par langue, pour ce qui s'affiche aussi à l'écran (la case de la lettre d'information). */
import { en } from "./en";
import { fr, type Messages } from "./fr";

export { en, fr, type Messages };
export const TEXTS: Record<"fr" | "en", Messages> = { fr, en };

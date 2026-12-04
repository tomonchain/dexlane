/** Textes des e-mails par langue, pour ce qui s'affiche aussi à l'écran (la case de la lettre d'information). */
import { de } from "./de";
import { en } from "./en";
import { es } from "./es";
import { fr, type Messages } from "./fr";
import { it } from "./it";
import { ja } from "./ja";
import { pt } from "./pt";

export { de, en, es, fr, it, ja, pt, type Messages };
/** Les langues dans lesquelles les e-mails existent ; le français est la langue d'origine. Une langue de plus : son fichier, de la forme de `fr.ts`, et sa ligne ici (#225). */
export const TEXTS = { fr, en, de, es, it, pt, ja } satisfies Record<string, Messages>;
export type EmailLocale = keyof typeof TEXTS;
/** Les textes d'une langue de l'interface : les siens s'ils existent, sinon l'anglais ; le français pour le français. */
export const textsFor = (locale: string): Messages => (Object.hasOwn(TEXTS, locale) ? TEXTS[locale as EmailLocale] : en);

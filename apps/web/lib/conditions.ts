import {
  conditionChoices as choicesIn, conditionCode as codeIn, conditionName as nameIn, conditionScaleOf, type ConditionChoice, type ConditionScale,
} from "@dexlane/shared";
import { country } from "./i18n";

/*
 * États des cartes tels que le compte les lit (#223). L'état enregistré reste celui de l'échelle de Cardmarket (MT, NM,
 * EX, GD, LP, PL, PO) ; aux États-Unis et au Canada, l'écran montre celle de TCGplayer (NM, LP, MP, HP, DMG).
 */

/** L'échelle montrée à ce compte, d'après son pays. */
export const conditionScale = (): ConditionScale => conditionScaleOf(country());
/** « EX » en Europe, « LP » en Amérique du Nord : le code d'un état enregistré. */
export const conditionCode = (condition: string | null | undefined): string => (condition ? codeIn(condition, conditionScale()) : "");
/** « Excellent », « Lightly Played » : son nom. */
export const conditionName = (condition: string | null | undefined): string => (condition ? nameIn(condition, conditionScale()) : "");
/** « EX · Excellent », « LP · Lightly Played ». */
export const conditionLabel = (condition: string): string => `${conditionCode(condition)} · ${conditionName(condition)}`;
/** Les états proposés à la saisie ; `current` garde dans la liste un état déjà enregistré que l'échelle ne propose pas. */
export const conditionChoices = (current?: string | null): ConditionChoice[] => choicesIn(conditionScale(), current);
/** Colonnes d'une grille qui montre tous les états : sept dans l'échelle de Cardmarket, cinq dans celle de TCGplayer. */
export const conditionColumns = (count: number): string => (count <= 5 ? "grid-cols-5" : count === 6 ? "grid-cols-6" : "grid-cols-7");

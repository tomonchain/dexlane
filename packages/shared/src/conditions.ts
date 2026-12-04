/*
 * États d'une carte. L'échelle enregistrée est celle de Cardmarket, du meilleur au plus abîmé : MT, NM, EX, GD, LP,
 * PL, PO. Elle ne change pas d'un compte à l'autre : stock, prix, références d'offre et canaux s'y rapportent.
 *
 * Ce qui change avec le marché (#223), c'est l'échelle montrée. En Amérique du Nord, vendeurs et acheteurs lisent
 * celle de TCGplayer : NM, LP, MP, HP, DMG. Deux états enregistrés peuvent donc porter le même nom là-bas, comme sur
 * eBay (`EBAY_CARD_CONDITIONS`) : entre deux niveaux, on annonce le plus prudent.
 */
export const CARD_CONDITIONS = ["MT", "NM", "EX", "GD", "LP", "PL", "PO"] as const;
export type CardCondition = (typeof CARD_CONDITIONS)[number];

/** `EU` : l'échelle de Cardmarket, telle qu'enregistrée. `US` : celle de TCGplayer. */
export type ConditionScale = "EU" | "US";
/** L'échelle qu'on lit dans un pays : celle de TCGplayer aux États-Unis et au Canada, celle de Cardmarket ailleurs. */
export const conditionScaleOf = (country: string): ConditionScale => (country === "US" || country === "CA" ? "US" : "EU");

const EU_NAMES: Record<CardCondition, string> = {
  MT: "Mint", NM: "Near Mint", EX: "Excellent", GD: "Good", LP: "Light Played", PL: "Played", PO: "Poor",
};
const US_SCALE: Record<CardCondition, { code: string; name: string }> = {
  MT: { code: "NM", name: "Near Mint" },
  NM: { code: "NM", name: "Near Mint" },
  EX: { code: "LP", name: "Lightly Played" },
  GD: { code: "MP", name: "Moderately Played" },
  LP: { code: "MP", name: "Moderately Played" },
  PL: { code: "HP", name: "Heavily Played" },
  PO: { code: "DMG", name: "Damaged" },
};
/** L'état enregistré quand on choisit un niveau de l'échelle américaine : NM, LP → EX, MP → GD, HP → PL, DMG → PO. */
const US_CHOICES: CardCondition[] = ["NM", "EX", "GD", "PL", "PO"];

const isCondition = (value: string): value is CardCondition => (CARD_CONDITIONS as readonly string[]).includes(value);

/** Le code d'un état dans une échelle : « EX » en Europe, « LP » en Amérique du Nord. Un code inconnu est rendu tel quel. */
export const conditionCode = (condition: string, scale: ConditionScale): string =>
  scale === "US" && isCondition(condition) ? US_SCALE[condition].code : condition;

/** Le nom d'un état dans une échelle : « Excellent », « Lightly Played ». Ces noms ne se traduisent pas. */
export const conditionName = (condition: string, scale: ConditionScale): string =>
  !isCondition(condition) ? condition : scale === "US" ? US_SCALE[condition].name : EU_NAMES[condition];

export interface ConditionChoice {
  /** L'état enregistré. */
  value: CardCondition;
  /** Son code et son nom dans l'échelle montrée. */
  code: string;
  name: string;
}

/**
 * Les états proposés à la saisie dans une échelle : les sept de Cardmarket, ou les cinq de TCGplayer, chacun avec
 * l'état enregistré qu'il désigne. `current` : un état déjà enregistré hors de cette liste (MT ou LP pour un compte
 * passé à l'échelle américaine) reste proposé, pour qu'un formulaire montre ce qu'il contient.
 */
export function conditionChoices(scale: ConditionScale, current?: string | null): ConditionChoice[] {
  const values = scale === "US" ? CARD_CONDITIONS.filter((c) => US_CHOICES.includes(c) || c === current) : [...CARD_CONDITIONS];
  return values.map((value) => ({ value, code: conditionCode(value, scale), name: conditionName(value, scale) }));
}

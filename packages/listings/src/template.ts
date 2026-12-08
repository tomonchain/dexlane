import type { CardCondition } from "@dexlane/inventory";
import { DEFAULT_COUNTRY, DEFAULT_CURRENCY, conditionCode, conditionName, countryLocale, formatAmount, type ConditionScale } from "@dexlane/shared";

/** Longueur maximale d'un titre d'annonce (limite eBay, la plus stricte des canaux visés). */
export const TITLE_MAX = 80;

export type Background =
  | { type: "color"; color: string }
  | { type: "gradient"; from: string; to: string; angle: number }
  | { type: "image"; photoId: string };

/** Mise en scène d'un scan pour l'annonce : la carte posée sur un fond, au format carré. */
export interface PhotoStyle {
  background: Background;
  /** Côté de l'image produite, en pixels. */
  size: number;
  /** Marge autour de la carte, en pourcentage de la hauteur de l'image. */
  marginPercent: number;
  /** Bord du scan retiré de chaque côté, en pourcentage (liseré laissé par le scanner). */
  trimPercent: number;
  roundCorners: boolean;
  shadow: boolean;
  /** Texte discret en bas de l'image (pseudo du vendeur, par exemple). */
  caption: string;
  /** Logo de la boutique, posé dans un coin du visuel ; null : aucun. */
  logoPhotoId: string | null;
  /** Coin où se placent le logo et la mention « powered by Dexlane ». */
  brandPosition: BrandPosition;
  /** Mention « powered by » avec le logo Dexlane complet, à côté du logo de la boutique. */
  poweredBy: boolean;
}

export type BrandPosition = "top-left" | "top-right" | "bottom-left" | "bottom-right";

export interface ListingSettings {
  titleTemplate: string;
  descriptionTemplate: string;
  photo: PhotoStyle;
  /** Image ajoutée en dernière photo de chaque annonce (message commercial) ; null : aucune. */
  promoPhotoId: string | null;
  /** Le visuel d'annonce (carte sur le fond choisi) est composé d'office dès qu'une photo arrive. */
  autoCompose: boolean;
  /** Ligne « Annonce créée avec Dexlane » en bas de la description envoyée au canal (#297). */
  credit: boolean;
  /**
   * Langue des textes, celle du site de vente du compte (#223). En lecture seule : elle se déduit du site, ne s'enregistre
   * pas, et un modèle resté celui proposé la suit.
   */
  language?: ListingLanguage;
  /** Échelle des états de ce site (#223) : celle de TCGplayer sur eBay.com et eBay.ca, celle de Cardmarket ailleurs. En lecture seule, comme la langue. */
  conditionScale?: ConditionScale;
}

/**
 * Langue des textes d'une annonce (#223) : celle du site où le compte vend (eBay.fr en français, eBay.com en anglais…),
 * pas celle de l'interface du vendeur. Elle décide du modèle par défaut et des mots que les variables écrivent
 * (langue de la carte, finition, gradation) ; les noms des variables, eux, ne changent pas.
 */
export const LISTING_LANGUAGES = ["fr", "en", "de", "it", "es"] as const;
export type ListingLanguage = (typeof LISTING_LANGUAGES)[number];
/** « en-US », « de-DE » → la langue d'annonce ; l'anglais pour une langue sans textes. */
export const listingLanguageOf = (tag: string | null | undefined): ListingLanguage =>
  LISTING_LANGUAGES.find((l) => l === tag?.slice(0, 2).toLowerCase()) ?? "en";

interface ListingWords {
  title: string;
  /** Libellés des lignes de la description : variante, rareté, langue, état, puis la phrase de fin et la référence. */
  variant: string; rarity: string; language: string; condition: string; closing: string; reference: string;
  languages: Record<string, string>;
  finishes: Record<string, string>;
  firstEdition: string;
  stamp: (stamp: string) => string;
  graded: (grade: string, cert: string | null | undefined) => string;
  lot: (count: number) => string;
}

const WORDS: Record<ListingLanguage, ListingWords> = {
  fr: {
    title: "Carte Pokémon", variant: "Variante :", rarity: "Rareté :", language: "Langue :", condition: "État :",
    closing: "Carte authentique, conservée sous pochette. Envoi soigné sous protection rigide.", reference: "Référence :",
    languages: { fr: "Français", en: "Anglais", de: "Allemand", it: "Italien", es: "Espagnol", pt: "Portugais", ja: "Japonais", ko: "Coréen", zh: "Chinois" },
    finishes: { normal: "Normale", holo: "Holo", reverse: "Reverse" },
    firstEdition: "Édition 1", stamp: (stamp) => `tampon ${stamp}`,
    graded: (grade, cert) => `Gradée ${grade}${cert ? `, certificat n° ${cert}` : ""}`,
    lot: (count) => `Lot de ${count} cartes Pokémon :`,
  },
  en: {
    title: "Pokémon Card", variant: "Variant:", rarity: "Rarity:", language: "Language:", condition: "Condition:",
    closing: "Authentic card, kept in a sleeve. Shipped with care in rigid protection.", reference: "Reference:",
    languages: { fr: "French", en: "English", de: "German", it: "Italian", es: "Spanish", pt: "Portuguese", ja: "Japanese", ko: "Korean", zh: "Chinese" },
    finishes: { normal: "Normal", holo: "Holo", reverse: "Reverse Holo" },
    firstEdition: "1st Edition", stamp: (stamp) => `${stamp} stamp`,
    graded: (grade, cert) => `Graded ${grade}${cert ? `, certificate no. ${cert}` : ""}`,
    lot: (count) => `Lot of ${count} Pokémon cards:`,
  },
  de: {
    title: "Pokémon Karte", variant: "Variante:", rarity: "Seltenheit:", language: "Sprache:", condition: "Zustand:",
    closing: "Originalkarte, in einer Schutzhülle aufbewahrt. Sorgfältiger Versand mit festem Schutz.", reference: "Referenz:",
    languages: { fr: "Französisch", en: "Englisch", de: "Deutsch", it: "Italienisch", es: "Spanisch", pt: "Portugiesisch", ja: "Japanisch", ko: "Koreanisch", zh: "Chinesisch" },
    finishes: { normal: "Normal", holo: "Holo", reverse: "Reverse Holo" },
    firstEdition: "1. Edition", stamp: (stamp) => `Stempel ${stamp}`,
    graded: (grade, cert) => `Gegradet ${grade}${cert ? `, Zertifikat Nr. ${cert}` : ""}`,
    lot: (count) => `Lot mit ${count} Pokémon-Karten:`,
  },
  it: {
    title: "Carta Pokémon", variant: "Variante:", rarity: "Rarità:", language: "Lingua:", condition: "Condizione:",
    closing: "Carta autentica, conservata in bustina protettiva. Spedizione accurata con protezione rigida.", reference: "Riferimento:",
    languages: { fr: "Francese", en: "Inglese", de: "Tedesco", it: "Italiano", es: "Spagnolo", pt: "Portoghese", ja: "Giapponese", ko: "Coreano", zh: "Cinese" },
    finishes: { normal: "Normale", holo: "Holo", reverse: "Reverse Holo" },
    firstEdition: "1ª Edizione", stamp: (stamp) => `timbro ${stamp}`,
    graded: (grade, cert) => `Gradata ${grade}${cert ? `, certificato n. ${cert}` : ""}`,
    lot: (count) => `Lotto di ${count} carte Pokémon:`,
  },
  es: {
    title: "Carta Pokémon", variant: "Variante:", rarity: "Rareza:", language: "Idioma:", condition: "Estado:",
    closing: "Carta auténtica, conservada en funda. Envío cuidadoso con protección rígida.", reference: "Referencia:",
    languages: { fr: "Francés", en: "Inglés", de: "Alemán", it: "Italiano", es: "Español", pt: "Portugués", ja: "Japonés", ko: "Coreano", zh: "Chino" },
    finishes: { normal: "Normal", holo: "Holo", reverse: "Reverse Holo" },
    firstEdition: "1ª Edición", stamp: (stamp) => `sello ${stamp}`,
    graded: (grade, cert) => `Gradeada ${grade}${cert ? `, certificado n.º ${cert}` : ""}`,
    lot: (count) => `Lote de ${count} cartas Pokémon:`,
  },
};

/** Modèles de titre et de description proposés dans une langue. */
export function defaultTemplates(language: ListingLanguage): Pick<ListingSettings, "titleTemplate" | "descriptionTemplate"> {
  const w = WORDS[language];
  return {
    titleTemplate: `{nom} {numero} {serie} {variante} {langue} {etat} ${w.title}`,
    descriptionTemplate: [
      "{nom} — {serie} ({numero})",
      "",
      `${w.variant} {variante}`,
      `${w.rarity} {rarete}`,
      `${w.language} {langue_nom}`,
      `${w.condition} {etat_nom} ({etat})`,
      "",
      w.closing,
      `${w.reference} {sku}`,
    ].join("\n"),
  };
}
/** Un modèle resté celui proposé dans une langue, quelle qu'elle soit : il suit la langue du site, il n'a pas été écrit par le vendeur. */
export const isDefaultTemplate = (kind: "titleTemplate" | "descriptionTemplate", template: string): boolean =>
  LISTING_LANGUAGES.some((l) => defaultTemplates(l)[kind] === template);

/** En-tête de la description d'un lot (« Lot de 3 cartes Pokémon : ») et libellé de sa référence, dans la langue de l'annonce. */
export const lotWords = (language: ListingLanguage, count: number) => ({ heading: WORDS[language].lot(count), reference: WORDS[language].reference });

export const DEFAULT_LISTING_SETTINGS: ListingSettings = {
  ...defaultTemplates("fr"),
  photo: {
    background: { type: "gradient", from: "#1e293b", to: "#0f172a", angle: 135 },
    size: 1600, marginPercent: 9, trimPercent: 0, roundCorners: true, shadow: true, caption: "",
    logoPhotoId: null, brandPosition: "bottom-left", poweredBy: true,
  },
  promoPhotoId: null,
  autoCompose: true,
  credit: true,
};

/**
 * Mention de l'outil en bas de la description (#297). Le règlement eBay sur les liens admet le crédit d'un prestataire
 * tiers : moins de 10 mots, sans lien, sans adresse ni coordonnées, sans ton promotionnel. Elle reste donc ainsi.
 */
const CREDIT: Record<ListingLanguage, string> = {
  fr: "Annonce créée avec Dexlane",
  en: "Listing created with Dexlane",
  de: "Angebot erstellt mit Dexlane",
  it: "Inserzione creata con Dexlane",
  es: "Anuncio creado con Dexlane",
};
export const creditLine = (language: ListingLanguage): string => CREDIT[language];

export const VARIABLES = [
  { key: "nom", label: "Nom de la carte", example: "Dracaufeu" },
  { key: "numero", label: "Numéro", example: "4/102" },
  { key: "serie", label: "Série", example: "Set de Base" },
  { key: "serie_code", label: "Code de la série", example: "BASE1" },
  { key: "bloc", label: "Bloc", example: "Wizards" },
  { key: "variante", label: "Variante", example: "Holo" },
  { key: "rarete", label: "Rareté", example: "Rare" },
  { key: "langue", label: "Langue (code)", example: "FR" },
  { key: "langue_nom", label: "Langue", example: "Français" },
  { key: "etat", label: "État (code)", example: "NM" },
  { key: "etat_nom", label: "État", example: "Near Mint" },
  { key: "prix", label: "Prix cible", example: "250 €" },
  { key: "sku", label: "Référence de l'offre", example: "OF-BASE1-004-FR-H1-NM" },
  { key: "gradation", label: "Gradation", example: "PSA 10" },
] as const;
export type VariableKey = (typeof VARIABLES)[number]["key"];

/** Ce qu'on sait d'une offre pour rédiger son annonce. */
export interface ListingSubject {
  name: string;
  localNumber: string;
  setId: string;
  setName: string | null;
  serieName: string | null;
  officialCount: number | null;
  language: string;
  rarity: string | null;
  finish: string;
  edition: string;
  subtype: string;
  stamp: string;
  condition: CardCondition;
  offerSku: string;
  targetPriceCents: number | null;
  /** Devise et pays du compte (#219) : le prix s'écrit dans cette devise, comme on l'écrit dans ce pays. Sans eux : euros, France. */
  currency?: string;
  country?: string;
  /** Langue des textes de l'annonce (#223) : celle du site de vente. Sans elle : le français. */
  textLanguage?: ListingLanguage;
  /** Échelle dans laquelle l'état s'écrit ({etat}, {etat_nom}) ; celle de Cardmarket par défaut. */
  conditionScale?: ConditionScale;
  /** Carte gradée : société de gradation et note (« PSA », « 10 »). */
  grader?: string | null;
  grade?: string | null;
  certNumber?: string | null;
}

/** « PSA 10 » pour une carte gradée, vide sinon. */
export const gradingLabel = (s: Pick<ListingSubject, "grader" | "grade">) => (s.grader ? [s.grader, s.grade].filter(Boolean).join(" ") : "");

export function variantName(v: Pick<ListingSubject, "finish" | "edition" | "subtype" | "stamp" | "textLanguage">): string {
  const w = WORDS[v.textLanguage ?? "fr"];
  return [
    w.finishes[v.finish] ?? (v.finish === "unknown" ? "" : v.finish),
    v.edition === "1st" ? w.firstEdition : v.edition,
    v.subtype,
    v.stamp && w.stamp(v.stamp),
  ].filter(Boolean).join(" ");
}

/** « 250 € », « 12,50 € », « $250 » : le prix cible, sans décimales quand il est rond. */
const priceText = (s: Pick<ListingSubject, "targetPriceCents" | "currency" | "country">) =>
  s.targetPriceCents === null
    ? ""
    : formatAmount(s.targetPriceCents, s.currency ?? DEFAULT_CURRENCY, countryLocale(s.country ?? DEFAULT_COUNTRY), { trailingZeroDisplay: "stripIfInteger" } as Intl.NumberFormatOptions);

export function variablesOf(s: ListingSubject): Record<VariableKey, string> {
  // « 4/102 » quand le numéro et le total imprimé sont numériques ; les numéros spéciaux (TG05, SWSH123) restent seuls.
  const numeric = /^\d+$/.test(s.localNumber);
  return {
    nom: s.name,
    numero: numeric && s.officialCount ? `${Number(s.localNumber)}/${s.officialCount}` : s.localNumber,
    serie: s.setName ?? s.setId.toUpperCase(),
    serie_code: s.setId.toUpperCase(),
    bloc: s.serieName ?? "",
    variante: variantName(s),
    rarete: s.rarity ?? "",
    langue: s.language.toUpperCase(),
    langue_nom: WORDS[s.textLanguage ?? "fr"].languages[s.language.slice(0, 2)] ?? s.language.toUpperCase(),
    etat: conditionCode(s.condition, s.conditionScale ?? "EU"),
    etat_nom: conditionName(s.condition, s.conditionScale ?? "EU"),
    prix: priceText(s),
    sku: s.offerSku,
    gradation: gradingLabel(s),
  };
}

const KNOWN = new Set<string>(VARIABLES.map((v) => v.key));

/** Variables inconnues d'un modèle (faute de frappe) : elles resteraient telles quelles dans l'annonce. */
export function unknownVariables(template: string): string[] {
  return [...new Set([...template.matchAll(/\{([a-z_]+)\}/g)].map((m) => m[1]!).filter((key) => !KNOWN.has(key)))];
}

/**
 * Remplit un modèle. Une ligne dont toutes les variables sont vides disparaît (« Rareté : » sans rareté),
 * et les espaces laissés par une variable vide sont resserrés.
 */
export function renderTemplate(template: string, values: Record<string, string>): string {
  const lines: string[] = [];
  for (const line of template.split("\n")) {
    const used = [...line.matchAll(/\{([a-z_]+)\}/g)].map((m) => m[1]!).filter((key) => key in values);
    if (used.length > 0 && used.every((key) => values[key] === "")) continue;
    lines.push(
      line
        .replace(/\{([a-z_]+)\}/g, (whole, key: string) => (key in values ? values[key]! : whole))
        .replace(/\(\s*\)/g, "")
        .replace(/[ \t]{2,}/g, " ")
        .trim(),
    );
  }
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Coupe un titre trop long à la limite d'un mot. */
export function truncateTitle(title: string, max = TITLE_MAX): string {
  if (title.length <= max) return title;
  const cut = title.slice(0, max + 1);
  const at = cut.lastIndexOf(" ");
  return (at > max * 0.6 ? cut.slice(0, at) : title.slice(0, max)).trim();
}

export type ListingWarning = "TITLE_TOO_LONG" | "UNKNOWN_VARIABLE";

export interface ListingText {
  title: string;
  description: string;
  warnings: ListingWarning[];
}

export function buildListingText(
  subject: ListingSubject,
  settings: Pick<ListingSettings, "titleTemplate" | "descriptionTemplate" | "language" | "conditionScale">,
  /** Titre choisi pour cette offre (suggestion appliquée, titre d'un lot) : il remplace le modèle. */
  titleOverride?: string | null,
): ListingText {
  // Les mots des variables suivent la langue et l'échelle des états des réglages, sauf si l'offre dit les siennes.
  subject = { ...subject, textLanguage: subject.textLanguage ?? settings.language, conditionScale: subject.conditionScale ?? settings.conditionScale };
  const values = variablesOf(subject);
  const titleValues = { ...values };
  // Une carte gradée s'annonce par sa note (« PSA 10 ») : là où le modèle ne la place pas, elle prend la place de l'état,
  // sous sa forme courte ({etat}) comme sous sa forme longue ({etat_nom}).
  if (values.gradation) {
    if (!settings.titleTemplate.includes("{gradation}")) titleValues.etat = titleValues.etat_nom = values.gradation;
    if (!settings.descriptionTemplate.includes("{gradation}")) {
      values.etat_nom = WORDS[subject.textLanguage ?? "fr"].graded(values.gradation, subject.certNumber);
    }
  }
  const full = titleOverride?.trim() || renderTemplate(settings.titleTemplate, titleValues).replace(/\s*\n\s*/g, " ");
  const warnings: ListingWarning[] = [];
  if (full.length > TITLE_MAX) warnings.push("TITLE_TOO_LONG");
  if (unknownVariables(settings.titleTemplate + settings.descriptionTemplate).length > 0) warnings.push("UNKNOWN_VARIABLE");
  return { title: truncateTitle(full), description: renderTemplate(settings.descriptionTemplate, values), warnings };
}

/**
 * Titre suggéré : ce que les acheteurs tapent dans la recherche, du plus discriminant au moins utile, sans dépasser
 * la limite. Le nom, le numéro et l'extension d'abord ; puis la note de gradation ou l'état, la variante, la langue,
 * la rareté, et « Pokémon » s'il reste de la place. Un mot qui ferait déborder est laissé de côté, pas coupé.
 */
export function suggestTitle(subject: ListingSubject): string {
  const v = variablesOf(subject);
  const parts = [
    v.nom,
    v.numero,
    v.serie,
    v.gradation || v.etat,
    v.variante,
    v.langue,
    subject.rarity && !/^(commune|common|peu commune|uncommon)$/i.test(subject.rarity) ? v.rarete : "",
    v.gradation ? "" : v.serie_code !== v.serie.toUpperCase() ? v.serie_code : "",
    "Pokémon",
  ].map((p) => p.trim()).filter(Boolean);
  const words: string[] = [];
  for (const part of parts) {
    const next = [...words, part].join(" ");
    if (next.length <= TITLE_MAX) words.push(part);
  }
  // Mots en double (« Holo » dans le nom et la variante) : un seul suffit.
  const seen = new Set<string>();
  return words.join(" ").split(" ").filter((w) => {
    const k = w.toLowerCase();
    if (k.length > 2 && seen.has(k)) return false;
    seen.add(k);
    return true;
  }).join(" ");
}

const HEX = /^#[0-9a-f]{6}$/i;

/** Message d'erreur (en français, montré tel quel) ou null si les réglages sont valides. */
/** Ce qui ne va pas dans des réglages : `reason` pour l'interface, qui le redit dans la langue de l'utilisateur (#224) ; `message` pour les journaux. */
export interface SettingsProblem { reason: string; message: string }

export function listingSettingsProblem(s: ListingSettings): SettingsProblem | null {
  if (!s.titleTemplate.trim()) return { reason: "TITLE_EMPTY", message: "Le modèle de titre est vide." };
  if (!s.descriptionTemplate.trim()) return { reason: "DESCRIPTION_EMPTY", message: "Le modèle de description est vide." };
  if (s.titleTemplate.length > 300 || s.descriptionTemplate.length > 4000) return { reason: "TEMPLATE_TOO_LONG", message: "Le modèle est trop long." };
  const p = s.photo;
  if (!Number.isInteger(p.size) || p.size < 800 || p.size > 2400) return { reason: "PHOTO_SIZE", message: "La taille des photos doit être comprise entre 800 et 2400 pixels." };
  if (p.marginPercent < 0 || p.marginPercent > 30) return { reason: "MARGIN", message: "La marge doit être comprise entre 0 et 30 %." };
  if (p.trimPercent < 0 || p.trimPercent > 8) return { reason: "TRIM", message: "Le rognage doit être compris entre 0 et 8 %." };
  if (p.caption.length > 60) return { reason: "CAPTION_TOO_LONG", message: "Le texte des photos est limité à 60 caractères." };
  const b = p.background;
  const colors = b.type === "color" ? [b.color] : b.type === "gradient" ? [b.from, b.to] : [];
  if (colors.some((c) => !HEX.test(c))) return { reason: "BACKGROUND_COLOR", message: "Couleur de fond invalide." };
  return null;
}
export const validateListingSettings = (s: ListingSettings): string | null => listingSettingsProblem(s)?.message ?? null;

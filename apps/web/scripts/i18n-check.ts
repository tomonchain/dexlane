/**
 * Contrôle des traductions : chaque texte passé à `t()` ou `tn()` doit avoir sa traduction dans chaque dictionnaire
 * (`lib/i18n/dictionaries.ts`, un par langue), avec les mêmes variables `{…}`. Une langue ajoutée y lit ce qui lui
 * manque (#225). `--untranslated` liste en plus les lignes qui semblent contenir du français hors de `t()`
 * (repérage approximatif : à relire, pas une erreur).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { progressionTexts } from "@dexlane/insights/config";
import { BETA_FEATURES } from "@dexlane/shared";
import { AUTH, AUTH_SEO } from "../components/auth/content";
import { EDITION } from "../config/edition";
import assert from "node:assert/strict";
import { DICTIONARIES, entryOf, pluralOf, type Dictionary, type TranslatedLocale } from "../lib/i18n/dictionaries";

const ROOT = join(import.meta.dirname, "..");
const DIRS = ["app", "components", "lib"];
const SKIP = [/lib\/i18n\//, /\.test\./, /lib\/i18n\.ts$/];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(tsx?|mts)$/.test(name) && !SKIP.some((re) => re.test(path)) ? [path] : [];
  });
}

const STRING = String.raw`(["'\x60])((?:\\.|(?!\1)[\s\S])*?)\1`;
// `t("…")`, et `translate(langue, "…")` pour ce qui s'écrit hors du rendu (titres de page).
const T_CALL = new RegExp(String.raw`\b(?:t\(|translate\(\s*\w+\s*,)\s*` + STRING, "g");
const TN_CALL = new RegExp(String.raw`\btn\(\s*[^,]+?,\s*` + STRING + String.raw`\s*,\s*` + STRING.replace("\\1", "\\3").replace("(?!\\1)", "(?!\\3)"), "g");
const unescape = (s: string) => s.replace(/\\(["'\x60\\])/g, "$1").replace(/\\n/g, "\n");
const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");

/** Les textes à traduire, avec l'endroit où ils s'écrivent ; `one` : le singulier d'un texte accordé par `tn()`. */
const texts: { key: string; where: string; one?: string }[] = [];
const broken: string[] = [];
const suspicious: string[] = [];
const untranslated = process.argv.includes("--untranslated");

for (const path of files(ROOT).filter((p) => DIRS.some((d) => relative(ROOT, p).startsWith(d)))) {
  const source = readFileSync(path, "utf8");
  const lineOf = (index: number) => source.slice(0, index).split("\n").length;
  const literal = (raw: string, index: number): string | null => {
    if (!raw.includes("${")) return unescape(raw);
    broken.push(`${relative(ROOT, path)}:${lineOf(index)}  interpolation \${} dans t() : utiliser {variable}`);
    return null;
  };
  for (const m of source.matchAll(T_CALL)) {
    const key = literal(m[2]!, m.index!);
    if (key !== null) texts.push({ key, where: `${relative(ROOT, path)}:${lineOf(m.index!)}` });
  }
  for (const m of source.matchAll(TN_CALL)) {
    const [one, many] = [literal(m[2]!, m.index!), literal(m[4]!, m.index!)];
    if (one !== null && many !== null) texts.push({ key: many, one, where: `${relative(ROOT, path)}:${lineOf(m.index!)}` });
  }
  if (untranslated) {
    source.split("\n").forEach((line, i) => {
      const code = line
        .replace(/\/\/.*$/, "")
        .replace(/^\s*(\*|\/\*).*$/, "")
        .replace(/\{\/\*.*?\*\/\}/g, "")
        .replace(new RegExp(String.raw`\btn?\(\s*(?:[^,()]+?,\s*)?` + STRING + String.raw`(?:\s*,\s*` + STRING.replace("\\1", "\\3").replace("(?!\\1)", "(?!\\3)") + ")?", "g"), "")
        .replace(/(className|data-testid|href|key|id|type|name|variant|size|role|aria-hidden)=("[^"]*"|\{[^}]*\})/g, "");
      if (/[àâçéèêëîïôûùüÿœÀÂÇÉÈÊÎÔÛ]|\b(le|la|les|des|une|du|aux|est|sont|pour|avec|dans|sur|pas|vos|votre)\b\s+\w/.test(code) && /["'`>]/.test(code)) {
        suspicious.push(`${relative(ROOT, path)}:${i + 1}  ${line.trim().slice(0, 140)}`);
      }
    });
  }
}

// Textes de la configuration de la progression (étapes, succès, catégories, noms de niveaux), affichés avec t().
for (const key of progressionTexts()) texts.push({ key, where: "@dexlane/insights/config" });
// Noms et descriptions des fonctionnalités en test (#97), affichés avec t().
for (const key of BETA_FEATURES.flatMap((f) => [f.name, f.description])) texts.push({ key, where: "@dexlane/shared (BETA_FEATURES)" });

// Textes des écrans de compte (inscription, mot de passe, liens reçus par e-mail), traduits à l'affichage par t() (#217).
// Ceux que l'édition fournit (config/edition.ts) se traduisent par son champ de la langue (`en`) : ils ne sont pas contrôlés ici.
const strings = (node: unknown): string[] =>
  typeof node === "string" ? [node] : node && typeof node === "object" ? Object.values(node).flatMap(strings) : [];
const fromEdition = new Set(strings(EDITION));
for (const key of new Set([...strings(AUTH), ...strings(AUTH_SEO)])) {
  if (!fromEdition.has(key)) texts.push({ key, where: "components/auth/content.ts" });
}

/** Ce qui manque à un dictionnaire, et ce qui n'y garde pas les variables du texte français. */
function review(locale: TranslatedLocale, dictionary: Dictionary): { missing: string[]; mismatched: string[] } {
  const missing: string[] = [];
  const mismatched: string[] = [];
  const categories = new Intl.PluralRules(locale).resolvedOptions().pluralCategories as string[];
  const plain = (key: string, where: string) => {
    const translated = entryOf(dictionary, key);
    if (translated === undefined) missing.push(`${where}  ${JSON.stringify(key)}`);
    else if (vars(translated) !== vars(key)) mismatched.push(`${where}  ${JSON.stringify(key)} → ${JSON.stringify(translated)}`);
  };
  for (const { key, one, where } of texts) {
    const found = dictionary[key];
    if (one === undefined || typeof found !== "object") {
      plain(key, where);
      // Le singulier ne sert que si la langue en a un : le japonais n'en demande pas.
      if (one !== undefined && categories.includes("one")) plain(one, where);
      continue;
    }
    // Formes par catégorie : celles de la langue seulement, sans variable que le texte français n'a pas.
    const allowed = new Set([...vars(key).split(","), ...vars(one).split(",")]);
    for (const [category, form] of Object.entries(found)) {
      if (!categories.includes(category)) mismatched.push(`${where}  ${JSON.stringify(key)} : la catégorie « ${category} » n'existe pas dans cette langue (${categories.join(", ")})`);
      else if (vars(form).split(",").some((v) => v !== "" && !allowed.has(v))) mismatched.push(`${where}  ${JSON.stringify(key)} → ${JSON.stringify(form)}`);
    }
  }
  return { missing: [...new Set(missing)], mismatched: [...new Set(mismatched)] };
}

// L'accord en nombre : la forme de la catégorie quand la langue en liste, sinon le singulier ou le pluriel traduits.
const sample: Dictionary = { "{n} carte": "{n} karta", "{n} cartes": { one: "{n} karta", few: "{n} karty", other: "{n} kart" }, "{n} lot": "{n} lot", "{n} lots": "{n} lots" };
assert.equal(pluralOf(sample, "few", "{n} carte", "{n} cartes"), "{n} karty");
assert.equal(pluralOf(sample, "many", "{n} carte", "{n} cartes"), "{n} kart");
assert.equal(pluralOf(sample, "one", "{n} lot", "{n} lots"), "{n} lot");
assert.equal(pluralOf(sample, "other", "{n} lot", "{n} lots"), "{n} lots");
assert.equal(pluralOf(sample, "other", "{n} vente", "{n} ventes"), undefined);
assert.equal(entryOf(sample, "{n} cartes"), "{n} kart");

/** Un même texte peut figurer dans plusieurs fichiers d'un dictionnaire : sa traduction doit y être la même. */
async function conflicts(locale: TranslatedLocale): Promise<string[]> {
  const dir = join(ROOT, "lib", "i18n", locale);
  const seen = new Map<string, { file: string; value: string }>();
  const found: string[] = [];
  for (const file of readdirSync(dir).filter((name) => name.endsWith(".ts") && name !== "index.ts").sort()) {
    const parts = Object.values((await import(join(dir, file))) as Record<string, Dictionary>);
    for (const [key, translated] of parts.flatMap((part) => Object.entries(part))) {
      const value = JSON.stringify(translated);
      const before = seen.get(key);
      if (!before) seen.set(key, { file, value });
      else if (before.value !== value) found.push(`${locale}/${file}  ${JSON.stringify(key)} → ${value}, mais ${before.value} dans ${before.file}`);
    }
  }
  return found;
}

console.log(`${texts.reduce((n, x) => n + (x.one === undefined ? 1 : 2), 0)} textes traduisibles.`);
if (broken.length) console.log(`\nTextes que le contrôle ne peut pas lire (${broken.length}) :\n` + broken.join("\n"));
let failed = broken.length > 0;
for (const locale of Object.keys(DICTIONARIES) as TranslatedLocale[]) {
  const dictionary = await DICTIONARIES[locale]();
  const { missing, mismatched } = review(locale, dictionary);
  mismatched.push(...(await conflicts(locale)));
  console.log(`${locale} : ${Object.keys(dictionary).length} traductions${missing.length ? `, ${missing.length} manquantes` : ""}${mismatched.length ? `, ${mismatched.length} à corriger` : ""}.`);
  if (mismatched.length) console.log(`\nVariables ou formes différentes du texte français, ${locale} (${mismatched.length}) :\n` + mismatched.join("\n"));
  if (missing.length) console.log(`\nTraductions manquantes, ${locale} (${missing.length}) :\n` + missing.join("\n"));
  failed ||= missing.length > 0 || mismatched.length > 0;
}
if (untranslated) console.log(`\nLignes à vérifier, français hors de t() (${suspicious.length}) :\n` + suspicious.join("\n"));
process.exit(failed ? 1 : 0);

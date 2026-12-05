/**
 * Contrôle des messages d'erreur (#224) : chaque code que l'API émet (`new HttpError(…, "CODE", …)`,
 * `new DomainError("CODE", …)`, `errorBody("CODE", …)`) ou que le serveur web émet lui-même (`jsonError(…, "CODE", …)`)
 * doit avoir son texte dans `lib/errors.ts`, pour que l'interface ne montre jamais un message écrit dans une seule langue.
 * Un code qu'une édition ajoute avec ses propres routes a le sien dans `config/edition.ts` (`errors`, #276).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { KNOWN_ERROR_CODES } from "../lib/errors";

const REPO = join(import.meta.dirname, "..", "..", "..");

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "node_modules" || name === "test" ? [] : sources(path);
    return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) ? [path] : [];
  });
}

const roots = [
  join(REPO, "apps", "api", "src"),
  ...readdirSync(join(REPO, "packages")).map((name) => join(REPO, "packages", name, "src")),
  join(REPO, "apps", "web", "app"),
  join(REPO, "apps", "web", "lib"),
];
const EMITTED = [
  /new [A-Z]\w*Error\(\s*(?:\d{3}\s*,\s*)?"([A-Z][A-Z0-9_]+)"/g,
  /errorBody\(\s*"([A-Z][A-Z0-9_]+)"/g,
  // Le serveur web : `jsonError(statut, "CODE", …)`, le statut pouvant être une expression.
  /jsonError\([^"\n]*"([A-Z][A-Z0-9_]+)"/g,
];

const emitted = new Map<string, string>();
for (const root of roots) {
  for (const path of sources(root)) {
    const source = readFileSync(path, "utf8");
    for (const pattern of EMITTED) {
      for (const m of source.matchAll(pattern)) {
        if (!emitted.has(m[1]!)) emitted.set(m[1]!, `${relative(REPO, path)}:${source.slice(0, m.index).split("\n").length}`);
      }
    }
  }
}

const missing = [...emitted].filter(([code]) => !KNOWN_ERROR_CODES.has(code));
const stale = [...KNOWN_ERROR_CODES].filter((code) => !emitted.has(code));
if (missing.length > 0) {
  console.error(`Codes d'erreur sans texte dans apps/web/lib/errors.ts (ou, pour une route de l'édition, dans « errors » de config/edition.ts) :\n${missing.map(([code, where]) => `  ${code}  (${where})`).join("\n")}`);
}
if (stale.length > 0) console.error(`Codes de apps/web/lib/errors.ts ou de config/edition.ts que plus rien n'émet :\n${stale.map((code) => `  ${code}`).join("\n")}`);
if (missing.length > 0 || stale.length > 0) process.exit(1);
console.log(`${emitted.size} codes d'erreur de l'API et du serveur web, tous traduits.`);

import "server-only";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { compareVersions, parseChangelog, type ChangelogRelease } from "@dexlane/shared";
import { EDITION } from "@/config/edition";
import { GITHUB_URL } from "@/config/site";

/**
 * Version qui tourne et journaux des versions (#293) : celui du cœur (`CHANGELOG.md`) et, quand l'édition en a un, le
 * sien (`config/edition.ts`, `release`). Les fichiers sont lus à la racine du dépôt (inclus au déploiement par
 * `outputFileTracingIncludes`, next.config.ts).
 */

export const APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION ?? null;
export const APP_COMMIT = process.env.NEXT_PUBLIC_APP_COMMIT || null;

/**
 * Racine du dépôt : le serveur web tourne dans apps/web. Lectures hors de l'analyse du bundler (`turbopackIgnore`) : les
 * fichiers à déployer sont listés dans next.config.ts.
 */
const ROOT = join(/*turbopackIgnore: true*/ process.cwd(), "..", "..");

export interface Changelog {
  /** `core` : le cœur ; `edition` : celui de l'édition. */
  kind: "core" | "edition";
  /** Nom affiché : celui de l'édition (« dexlane.app »), `null` pour le cœur. */
  name: string | null;
  /** Dernière version publiée du journal. */
  version: string | null;
  releases: ChangelogRelease[];
  /** Page de la release d'une version sur GitHub ; `null` : pas de releases publiques (édition). */
  releaseUrl: ((version: string) => string) | null;
  /** Adresse d'une issue citée `#n` ; `null` : pas de lien (dépôt privé). */
  issueUrl: ((n: string) => string) | null;
}

let cached: Promise<Changelog[]> | null = null;

/** Les journaux, celui de l'édition d'abord. Lus une fois par processus : ils ne changent qu'au déploiement. */
export function changelogs(): Promise<Changelog[]> {
  cached ??= load().catch((e: unknown) => {
    cached = null;
    throw e;
  });
  return cached;
}

async function load(): Promise<Changelog[]> {
  const release = EDITION.release;
  const core = parseChangelog(await readFile(join(/*turbopackIgnore: true*/ ROOT, "CHANGELOG.md"), "utf8"), { installNotes: release?.coreInstallNotes ?? true });
  const logs: Changelog[] = [];
  if (release) {
    const own = parseChangelog(await readFile(join(/*turbopackIgnore: true*/ ROOT, release.changelog), "utf8"));
    logs.push({ kind: "edition", name: release.name, version: own[0]?.version ?? null, releases: own, releaseUrl: null, issueUrl: null });
  }
  logs.push({
    kind: "core",
    name: null,
    version: APP_VERSION ?? core[0]?.version ?? null,
    releases: core,
    releaseUrl: (v) => `${GITHUB_URL}/releases/tag/v${v}`,
    issueUrl: (n) => `${GITHUB_URL}/issues/${n}`,
  });
  return logs;
}

export interface LatestRelease {
  version: string;
  url: string;
}

/**
 * Dernière release publiée du cœur, d'après l'API GitHub : demandée au plus une fois par heure (cache de `fetch`), par
 * le serveur seulement. `null` si la vérification est coupée (`DEXLANE_UPDATE_CHECK=off`) ou si GitHub ne répond pas.
 */
export async function latestCoreRelease(): Promise<LatestRelease | null> {
  if (process.env.DEXLANE_UPDATE_CHECK?.trim().toLowerCase() === "off") return null;
  const repo = new URL(GITHUB_URL).pathname.replace(/^\/|\/$/g, "");
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers: { accept: "application/vnd.github+json", "user-agent": "dexlane-update-check" },
      next: { revalidate: 3600 },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { tag_name?: string; html_url?: string };
    if (!body.tag_name || !/^v?\d+\.\d+\.\d+/.test(body.tag_name)) return null;
    return { version: body.tag_name.replace(/^v/, ""), url: body.html_url ?? `${GITHUB_URL}/releases/latest` };
  } catch {
    return null;
  }
}

/** Ce que montre le bas de Réglages et l'en-tête de Réglages › Nouveautés (route `/version`). */
export interface VersionStatus {
  /** Version du cœur qui tourne, et son commit (sur Vercel). */
  version: string | null;
  commit: string | null;
  /** L'édition et sa version, quand elle a son propre journal. */
  edition: { name: string; version: string | null } | null;
  /** Dernière version publiée du cœur ; `null` : inconnue. */
  latest: LatestRelease | null;
  /** La version qui tourne est plus ancienne que la dernière publiée ; `null` : on ne sait pas. */
  behind: boolean | null;
}

export async function versionStatus(): Promise<VersionStatus> {
  const [logs, latest] = await Promise.all([changelogs().catch(() => []), latestCoreRelease()]);
  const edition = logs.find((l) => l.kind === "edition");
  return {
    version: APP_VERSION,
    commit: APP_COMMIT,
    edition: edition ? { name: edition.name ?? "", version: edition.version } : null,
    latest,
    behind: latest && APP_VERSION ? compareVersions(APP_VERSION, latest.version) < 0 : null,
  };
}

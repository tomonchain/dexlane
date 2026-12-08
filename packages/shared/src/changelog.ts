/**
 * Lecture d'un journal des versions (`CHANGELOG.md`, format « Keep a Changelog » en français, #293) : les versions
 * publiées, la plus récente d'abord, pour Réglages › Nouveautés et pour savoir si une instance est à jour.
 */

export interface ChangelogRelease {
  /** `0.15.0` */
  version: string;
  /** `2026-12-07`, ou `null` si le titre n'en a pas. */
  date: string | null;
  /** Le texte de la version, en Markdown, sans son titre. */
  body: string;
}

/** Rubrique réservée à qui installe : masquée quand le lecteur n'installe rien (service hébergé). */
const INSTALL_NOTES = /^###\s+À faire en mettant à jour\s*$/;

/**
 * Les versions publiées : chaque section `## [x.y.z] — AAAA-MM-JJ`. « Non publié », le mode d'emploi du haut du
 * fichier et les liens de fin (`[x.y.z]: https://…`) n'en font pas partie. `installNotes: false` retire la rubrique
 * « À faire en mettant à jour ».
 */
export function parseChangelog(markdown: string, opts: { installNotes?: boolean } = {}): ChangelogRelease[] {
  const releases: ChangelogRelease[] = [];
  let current: { version: string; date: string | null; lines: string[] } | null = null;
  let skipping = false;
  const close = () => {
    if (current) releases.push({ version: current.version, date: current.date, body: current.lines.join("\n").trim() });
    current = null;
  };
  for (const line of markdown.split(/\r?\n/)) {
    if (/^##\s/.test(line)) {
      close();
      skipping = false;
      const m = /^##\s+\[(\d+\.\d+\.\d+)\](?:\s+[—–-]\s+(\d{4}-\d{2}-\d{2}))?/.exec(line);
      if (m) current = { version: m[1]!, date: m[2] ?? null, lines: [] };
      continue;
    }
    if (/^\[[^\]]+\]:\s/.test(line)) {
      close();
      continue;
    }
    if (!current) continue;
    if (/^###\s/.test(line)) skipping = opts.installNotes === false && INSTALL_NOTES.test(line);
    if (!skipping) (current as { lines: string[] }).lines.push(line);
  }
  close();
  return releases;
}

/** Compare deux versions `x.y.z` : négatif si `a` est plus ancienne, 0 si égales, positif si plus récente. */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string) => v.replace(/^v/, "").split(/[.-]/).slice(0, 3).map((n) => Number.parseInt(n, 10) || 0);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

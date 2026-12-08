import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compareVersions, parseChangelog } from "../src/changelog";

const SAMPLE = `# Journal des versions

Mode d'emploi.

## [Non publié]

### Ajouté
- Pas encore publié (#9).

## [0.2.0] — 2026-12-07

Le résumé.

### À faire en mettant à jour
- Nouvelle variable \`FOO\` (#8).

### Modifié
- Une chose (#7).

## [0.1.0] — 2026-11-30

### Ajouté
- La première (#1).

[Non publié]: https://github.com/tomonchain/dexlane/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/tomonchain/dexlane/compare/v0.1.0...v0.2.0
`;

describe("parseChangelog", () => {
  it("lit les versions publiées, la plus récente d'abord, sans « Non publié » ni les liens de fin", () => {
    const releases = parseChangelog(SAMPLE);
    expect(releases.map((r) => [r.version, r.date])).toEqual([["0.2.0", "2026-12-07"], ["0.1.0", "2026-11-30"]]);
    expect(releases[0]!.body).toContain("### À faire en mettant à jour");
    expect(releases[1]!.body).toBe("### Ajouté\n- La première (#1).");
    expect(releases.some((r) => r.body.includes("Pas encore publié") || r.body.includes("https://github.com"))).toBe(false);
  });

  it("retire « À faire en mettant à jour » pour qui n'installe rien", () => {
    const [latest] = parseChangelog(SAMPLE, { installNotes: false });
    expect(latest!.body).not.toContain("FOO");
    expect(latest!.body).toContain("Le résumé.");
    expect(latest!.body).toContain("### Modifié\n- Une chose (#7).");
  });

  it("lit le journal du dépôt : sa première version est celle du package.json", () => {
    const root = new URL("../../../", import.meta.url);
    const pkg = JSON.parse(readFileSync(new URL("package.json", root), "utf8")) as { version: string };
    const [latest] = parseChangelog(readFileSync(new URL("CHANGELOG.md", root), "utf8"));
    expect(latest?.version).toBe(pkg.version);
  });
});

describe("compareVersions", () => {
  it("compare numériquement", () => {
    expect(compareVersions("0.9.0", "0.15.0")).toBeLessThan(0);
    expect(compareVersions("v0.15.0", "0.15.0")).toBe(0);
    expect(compareVersions("1.0.0", "0.99.9")).toBeGreaterThan(0);
    expect(compareVersions("0.15.1", "0.15.0")).toBeGreaterThan(0);
  });
});

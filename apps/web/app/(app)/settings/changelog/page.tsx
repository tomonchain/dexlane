import { marked } from "marked";
import { ChangelogView, type ChangelogLog } from "@/components/changelog-view";
import { changelogs } from "@/lib/release";

export const dynamic = "force-dynamic";

/** `(#287)` → lien vers l'issue, quand le dépôt est public. */
const linkIssues = (markdown: string, issueUrl: ((n: string) => string) | null) =>
  issueUrl ? markdown.replace(/(^|[\s(,;])#(\d+)\b/g, (_, before: string, n: string) => `${before}[#${n}](${issueUrl(n)})`) : markdown;

/**
 * Réglages › Nouveautés (#293) : le journal des versions, ouvert depuis le numéro de version en bas de Réglages. Le
 * Markdown vient des fichiers du dépôt (CHANGELOG.md, et celui de l'édition) : il est rendu ici, côté serveur.
 */
export default async function ChangelogPage() {
  const logs: ChangelogLog[] = (await changelogs()).map((log) => ({
    kind: log.kind,
    name: log.name,
    version: log.version,
    releases: log.releases.map((r) => ({
      version: r.version,
      date: r.date,
      html: marked.parse(linkIssues(r.body, log.issueUrl), { async: false }).replaceAll('<a href="http', '<a target="_blank" rel="noopener noreferrer" href="http'),
      url: log.releaseUrl?.(r.version) ?? null,
    })),
  }));
  return <ChangelogView logs={logs} />;
}

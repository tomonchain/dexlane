import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { previewEnabled, previewLanguages, previewTemplates, renderPreview } from "@/lib/email-preview";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "E-mails · Dexlane", robots: { index: false, follow: false } };

const CATEGORY_LABEL: Record<string, string> = {
  security: "Sécurité (obligatoire)", billing: "Facturation (obligatoire)", legal: "Conditions et données (obligatoire)", ebay: "eBay (obligatoire)",
  operations: "Fonctionnement", product: "Produit", digest: "Commandes à préparer", marketing: "Marketing", service: "Service",
};

/**
 * Prévisualisation des e-mails (#156), en développement seulement : chaque modèle avec des données fictives, en HTML
 * (clair ou sombre, selon le système) et en texte brut.
 */
export default async function EmailPreviewPage({ searchParams }: { searchParams: Promise<{ id?: string; view?: string; lang?: string }> }) {
  if (!previewEnabled()) notFound();
  const { id, view, lang } = await searchParams;
  // Langue de l'aperçu, gardée d'un lien à l'autre.
  const languages = previewLanguages();
  const language = languages.find((l) => l.value === lang)?.value ?? "fr";
  const query = (params: Record<string, string | undefined>, other = language) => {
    const q = new URLSearchParams(Object.entries({ ...params, lang: other === "fr" ? undefined : other }).flatMap(([k, v]) => (v ? [[k, v]] : [])));
    return q.size ? `?${q}` : "";
  };
  const templates = previewTemplates();
  const current = id && templates.some((t) => t.id === id) ? id : templates[0]!.id;
  const preview = renderPreview(current, language)!;
  const groups = Object.entries(Object.groupBy(templates, (t) => t.category));

  return (
    <div className="grid min-h-dvh lg:grid-cols-[18rem_1fr]">
      <nav className="border-b bg-muted/40 p-4 text-sm lg:border-r lg:border-b-0" aria-label="Modèles">
        <p className="mb-3 font-semibold">E-mails ({templates.length})</p>
        {groups.map(([category, list]) => (
          <div key={category} className="mb-4">
            <p className="mb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">{CATEGORY_LABEL[category] ?? category}</p>
            <ul className="grid gap-0.5">
              {list!.map((t) => (
                <li key={t.id}>
                  <Link href={`/dev/emails${query({ id: t.id, view: view === "text" ? "text" : undefined })}`}
                    className={`block rounded px-2 py-1 font-mono text-[13px] hover:bg-accent ${t.id === current ? "bg-accent font-semibold" : ""}`}>
                    {t.id}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <main className="grid content-start gap-4 p-4 lg:p-6">
        <header className="grid gap-1">
          <p className="font-mono text-xs text-muted-foreground">{current} · {CATEGORY_LABEL[preview.category] ?? preview.category}</p>
          <h1 className="text-xl font-semibold">{preview.subject}</h1>
          <p className="text-sm text-muted-foreground">{preview.trigger}</p>
          <p className="flex flex-wrap gap-3 text-sm">
            <Link className="underline" href={`/dev/emails${query({ id: current })}`}>HTML</Link>
            <Link className="underline" href={`/dev/emails${query({ id: current, view: "text" })}`}>Texte brut</Link>
            <a className="underline" href={`/dev/emails/${current}${query({})}`} target="_blank" rel="noreferrer">Ouvrir seul</a>
            {languages.filter((l) => l.value !== language).map((l) => (
              <Link key={l.value} className="underline" href={`/dev/emails${query({ id: current, view: view === "text" ? "text" : undefined }, l.value)}`}>{l.label}</Link>
            ))}
            {Object.keys(preview.headers).length > 0 && <span className="text-muted-foreground">En-têtes : {Object.keys(preview.headers).join(", ")}</span>}
          </p>
        </header>
        {view === "text" ? (
          <pre className="overflow-x-auto rounded-lg border bg-card p-4 text-[13px] leading-relaxed whitespace-pre-wrap">{preview.text}</pre>
        ) : (
          <iframe title={preview.subject} srcDoc={preview.html} className="h-[80dvh] w-full rounded-lg border bg-white" />
        )}
      </main>
    </div>
  );
}

import type { NextRequest } from "next/server";
import { previewEnabled, renderPreview } from "@/lib/email-preview";

export const dynamic = "force-dynamic";

/** Un modèle d'e-mail tel quel : `?format=text` pour la version texte brut, `?lang=en` (ou `de`, `es`, `it`, `pt`, `ja`) dans une autre langue. Hors production seulement (#156). */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  if (!previewEnabled()) return new Response("Not found", { status: 404 });
  const preview = renderPreview((await ctx.params).id, req.nextUrl.searchParams.get("lang"));
  if (!preview) return new Response("Not found", { status: 404 });
  if (req.nextUrl.searchParams.get("format") === "text") {
    return new Response(`Objet : ${preview.subject}\n\n${preview.text}`, { headers: { "content-type": "text/plain; charset=utf-8" } });
  }
  return new Response(preview.html, { headers: { "content-type": "text/html; charset=utf-8" } });
}

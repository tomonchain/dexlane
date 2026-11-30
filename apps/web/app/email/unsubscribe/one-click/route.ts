import type { NextRequest } from "next/server";
import { callApi } from "@/lib/backend";
import { jsonError } from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * Désinscription en un clic (RFC 8058, en-têtes List-Unsubscribe et List-Unsubscribe-Post des e-mails désactivables) :
 * la messagerie de l'utilisateur envoie ce POST elle-même, d'une autre origine, sans session. Le jeton signé de l'adresse
 * suffit ; il ne désabonne que sa catégorie (#156).
 */
export async function POST(req: NextRequest): Promise<Response> {
  const t = req.nextUrl.searchParams.get("t") ?? "";
  try {
    const res = await callApi("/api/public/email/unsubscribe", { method: "POST", body: JSON.stringify({ t }) });
    return new Response(null, { status: res.ok ? 200 : res.status });
  } catch (e) {
    console.error(e);
    return jsonError(502, "API_UNREACHABLE", "the dexlane API is not reachable");
  }
}

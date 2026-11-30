import type { NextRequest } from "next/server";
import { callApi } from "@/lib/backend";
import { isSameOrigin, jsonError } from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * Changement d'adresse (#156), depuis les liens des e-mails, sans session : confirmer la nouvelle adresse, ou bloquer
 * le changement depuis l'ancienne. Un POST après un clic, pour qu'un antivirus qui suit les liens ne décide rien.
 */
export async function POST(req: NextRequest): Promise<Response> {
  if (!isSameOrigin(req)) return jsonError(403, "CROSS_ORIGIN", "cross-origin request refused");
  const body = (await req.json().catch(() => null)) as { action?: string; token?: string } | null;
  if (!body || (body.action !== "confirm" && body.action !== "block")) return jsonError(400, "VALIDATION_ERROR", "action must be confirm or block");
  try {
    const res = await callApi(`/api/public/email/change/${body.action}`, { method: "POST", body: JSON.stringify({ token: body.token ?? "" }) });
    return new Response(res.body, { status: res.status, headers: { "content-type": "application/json" } });
  } catch (e) {
    console.error(e);
    return jsonError(502, "API_UNREACHABLE", "the dexlane API is not reachable");
  }
}

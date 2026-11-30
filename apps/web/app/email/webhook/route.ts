import type { NextRequest } from "next/server";
import { callApi } from "@/lib/backend";
import { jsonError } from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * Webhook de Resend (#156) : rebonds définitifs et plaintes pour spam. Le corps et les en-têtes de signature (Svix)
 * passent tels quels à l'API, qui les vérifie avec RESEND_WEBHOOK_SECRET.
 */
export async function POST(req: NextRequest): Promise<Response> {
  const headers = new Headers();
  for (const name of ["svix-id", "svix-timestamp", "svix-signature"]) {
    const value = req.headers.get(name);
    if (value) headers.set(name, value);
  }
  headers.set("Content-Type", "application/json");
  try {
    const res = await callApi("/api/public/email/webhook", { method: "POST", headers, body: await req.text() });
    return new Response(res.body, { status: res.status, headers: { "content-type": "application/json" } });
  } catch (e) {
    console.error(e);
    return jsonError(502, "API_UNREACHABLE", "the dexlane API is not reachable");
  }
}

import type { NextRequest } from "next/server";
import { callApi } from "@/lib/backend";
import { jsonError } from "@/lib/session";

export const dynamic = "force-dynamic";

/*
 * Notifications de suppression de compte d'eBay (#120) : l'adresse à déclarer chez eBay (Alerts & Notifications →
 * Marketplace account deletion), par exemple https://dexlane.app/ebay/account-deletion. Relayée à l'API, qui vérifie.
 */

const relay = async (path: string, init: Parameters<typeof callApi>[1]): Promise<Response> => {
  try {
    const res = await callApi(path, init);
    return new Response(res.status === 204 ? null : res.body, { status: res.status, headers: { "content-type": "application/json" } });
  } catch (e) {
    console.error(e);
    return jsonError(502, "API_UNREACHABLE", "the dexlane API is not reachable");
  }
};

/** Test de la route par eBay (`?challenge_code=…`). */
export function GET(req: NextRequest): Promise<Response> {
  const code = req.nextUrl.searchParams.get("challenge_code") ?? "";
  return relay(`/api/public/ebay/account-deletion?challenge_code=${encodeURIComponent(code)}`, {});
}

/** Une notification, corps tel quel et signature d'eBay. */
export async function POST(req: NextRequest): Promise<Response> {
  const body = await req.text();
  if (body.length > 100_000) return jsonError(413, "TOO_LARGE", "request too large");
  return relay("/api/public/ebay/account-deletion", {
    method: "POST", body, headers: new Headers({ "X-EBAY-SIGNATURE": req.headers.get("x-ebay-signature") ?? "" }),
  });
}

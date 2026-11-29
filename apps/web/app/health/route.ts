import { callApi } from "@/lib/backend";

export const dynamic = "force-dynamic";

/** Le service répond, base comprise : 200, sinon 503. Pour un service de surveillance (#54), sans session. */
export async function GET(): Promise<Response> {
  try {
    const res = await callApi("/api/public/health");
    return new Response(res.body, { status: res.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  } catch (e) {
    console.error(e);
    return Response.json({ status: "down", api: "unreachable" }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}

import { callApi } from "@/lib/backend";

export const dynamic = "force-dynamic";

/** Les tâches planifiées passent à l'heure : 200, sinon 503 (en échec ou en retard). Pour un service de surveillance (#54). */
export async function GET(): Promise<Response> {
  try {
    const res = await callApi("/api/public/health/tasks");
    return new Response(res.body, { status: res.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  } catch (e) {
    console.error(e);
    return Response.json({ status: "down", api: "unreachable" }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}

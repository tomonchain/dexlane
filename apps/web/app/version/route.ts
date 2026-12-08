import { versionStatus } from "@/lib/release";

export const dynamic = "force-dynamic";

/**
 * Version qui tourne (cœur, édition, commit) et dernière version publiée du cœur (#293), pour le bas de Réglages. Sans
 * session : rien que de public (les numéros de version), comme la release GitHub elle-même.
 */
export async function GET(): Promise<Response> {
  return Response.json(await versionStatus(), { headers: { "cache-control": "no-store" } });
}

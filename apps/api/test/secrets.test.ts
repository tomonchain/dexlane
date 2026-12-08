import { afterEach, describe, expect, it, vi } from "vitest";
import { useTestDb } from "@dexlane/db/testing";
import { createApp } from "../src/app";
import { decryptSecret, encryptSecret, refreshSecrets, unreadableSecrets } from "../src/secrets";

/* Clés d'API saisies dans l'application (#137) : chiffrées, jamais rendues, appliquées sans redémarrer. */

const sql = useTestDb("api");
const TOKEN = "test-token-0123456789abcdef";
const app = createApp({ sql, token: TOKEN, recognizer: () => { throw new Error("no scan here"); }, onError: () => undefined });
const req = async (method: string, path: string, body?: unknown) => {
  const res = await app.request(path, {
    method, headers: { Authorization: `Bearer ${TOKEN}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: res.status, text, json: (text ? JSON.parse(text) : null) as any };
};
const KEY = "lp-okapi-0123456789abcdef";
const find = (list: { secrets: { name: string }[] }, name: string) => list.secrets.find((s) => s.name === name);

afterEach(async () => {
  await sql`delete from instance_secrets`;
  await refreshSecrets(sql, true);
});

describe("API keys", () => {
  it("encrypts with a fresh nonce and refuses a wrong key", () => {
    const a = encryptSecret("valeur");
    expect(a).not.toBe(encryptSecret("valeur"));
    expect(decryptSecret(a)).toBe("valeur");
    expect(decryptSecret(a, Buffer.alloc(32))).toBeNull();
  });

  it("stores a key encrypted, never returns it, applies it at once, and gives the environment back when removed", async () => {
    const before = (await req("GET", "/api/instance/secrets")).json;
    expect(find(before, "LAPOSTE_OKAPI_KEY")).toMatchObject({ group: "Suivi des colis", kind: "secret", source: null, preview: null });
    expect((await req("GET", "/api/shipments/tracking")).json.carriers.LA_POSTE).toBe(false);

    const saved = await req("PUT", "/api/instance/secrets/LAPOSTE_OKAPI_KEY", { value: KEY });
    expect(saved.status).toBe(200);
    expect(saved.text).not.toContain(KEY);
    expect(find(saved.json, "LAPOSTE_OKAPI_KEY")).toMatchObject({ source: "app", preview: "…cdef", unreadable: false, updatedBy: "owner" });
    // En base : chiffrée, jamais en clair.
    const [row] = await sql<{ ciphertext: string }[]>`select ciphertext from instance_secrets where name = 'LAPOSTE_OKAPI_KEY'`;
    expect(row!.ciphertext).not.toContain(KEY);
    // Appliquée tout de suite : le suivi La Poste est branché, sans redémarrer.
    expect(process.env.LAPOSTE_OKAPI_KEY).toBe(KEY);
    expect((await req("GET", "/api/shipments/tracking")).json.carriers.LA_POSTE).toBe(true);

    // Un réglage non secret se montre en entier.
    await req("PUT", "/api/instance/secrets/EMAIL_FROM", { value: "dexlane <bonjour@exemple.fr>" });
    expect(find((await req("GET", "/api/instance/secrets")).json, "EMAIL_FROM")).toMatchObject({ kind: "text", preview: "dexlane <bonjour@exemple.fr>" });

    const removed = await req("DELETE", "/api/instance/secrets/LAPOSTE_OKAPI_KEY");
    expect(find(removed.json, "LAPOSTE_OKAPI_KEY")).toMatchObject({ source: null });
    expect(process.env.LAPOSTE_OKAPI_KEY).toBeUndefined();
    expect((await req("GET", "/api/shipments/tracking")).json.carriers.LA_POSTE).toBe(false);

    // La trace dit qui a changé quelle clé, jamais sa valeur.
    const audit = await sql<{ action: string; entityId: string; after: unknown }[]>`
      select action, entity_id, after from audit_events where entity = 'instance_secret' order by id`;
    expect(audit.map((a) => [a.action, a.entityId])).toEqual([
      ["secret_set", "LAPOSTE_OKAPI_KEY"], ["secret_set", "EMAIL_FROM"], ["secret_removed", "LAPOSTE_OKAPI_KEY"],
    ]);
    expect(JSON.stringify(audit)).not.toContain(KEY);
  });

  it("checks names and values, and says when a stored key can no longer be read", async () => {
    expect((await req("PUT", "/api/instance/secrets/NOT_A_KEY", { value: "x" })).status).toBe(404);
    expect((await req("PUT", "/api/instance/secrets/EBAY_ENV", { value: "prod" })).status).toBe(400);
    expect((await req("PUT", "/api/instance/secrets/EBAY_ENV", { value: "production" })).status).toBe(200);
    expect((await req("PUT", "/api/instance/secrets/RESEND_API_KEY", { value: "re_abc\nautre" })).status).toBe(400);
    expect((await req("PUT", "/api/instance/secrets/RESEND_API_KEY", { value: "  " })).status).toBe(400);

    // Chiffrée avec une autre clé (jeton d'installation changé) : illisible, à ressaisir ; l'environnement reprend.
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await sql`insert into instance_secrets (name, ciphertext, preview) values ('MONDIAL_RELAY_PRIVATE_KEY', 'aaaa:bbbb:cccc', '…zzzz')`;
    await refreshSecrets(sql, true);
    expect(find((await req("GET", "/api/instance/secrets")).json, "MONDIAL_RELAY_PRIVATE_KEY")).toMatchObject({ unreadable: true, source: null, preview: null });

    // Ne plus se taire (#275) : les journaux nomment la clé (une fois, pas à chaque relecture), jamais sa valeur…
    expect(unreadableSecrets()).toEqual(["MONDIAL_RELAY_PRIVATE_KEY"]);
    await refreshSecrets(sql, true);
    expect(logged.mock.calls.filter(([m]) => String(m).includes("MONDIAL_RELAY_PRIVATE_KEY"))).toHaveLength(1);
    expect(JSON.stringify(logged.mock.calls)).not.toContain("aaaa:bbbb");
    logged.mockRestore();
    // … et la surveillance le voit : /health/tasks passe en 503, avec le nombre de clés, sans leurs noms (route publique).
    const health = await req("GET", "/api/public/health/tasks");
    expect(health.status).toBe(503);
    const body = health.text;
    expect(health.json).toMatchObject({ status: "degraded", secrets: { state: "unreadable", unreadable: 1 } });
    expect(body).not.toContain("MONDIAL_RELAY");
    // Ressaisie, la clé redevient lisible et tout revient à la normale.
    await req("PUT", "/api/instance/secrets/MONDIAL_RELAY_PRIVATE_KEY", { value: "mr-private-key-0123456789" });
    expect(unreadableSecrets()).toEqual([]);
    expect((await req("GET", "/api/public/health/tasks")).json).toMatchObject({ status: "ok", secrets: { state: "ok", unreadable: 0 } });
  });
});

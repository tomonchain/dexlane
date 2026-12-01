import { describe, expect, it } from "vitest";
import { useTestDb } from "@dexlane/db/testing";
import { createApp } from "../src/app";

/* Conservation des données (#127) : sessions et liens échus purgés par la tâche quotidienne, le reste gardé. */

const sql = useTestDb("api");
const TOKEN = "test-token-0123456789abcdef";
const app = createApp({ sql, token: TOKEN, recognizer: () => { throw new Error("no scan here"); }, onError: () => undefined });
// /api/system/* n'est jamais relayé depuis un navigateur (apps/web/app/api/[...path]/route.ts) : seul le serveur l'appelle.
const post = () => app.request("/api/system/retention", { method: "POST", headers: { Authorization: `Bearer ${TOKEN}` } });

describe("data retention", () => {
  it("purges expired sessions and links, and keeps the live ones", async () => {
    await sql`insert into auth_users (id, name, email, "emailVerified") values ('u1', 'A', 'a@example.com', true)`;
    await sql`
      insert into auth_sessions (id, "expiresAt", token, "updatedAt", "userId", "ipAddress", "userAgent") values
        ('s-old', now() - interval '1 day', 'tok-old', now(), 'u1', '203.0.113.1', 'Firefox'),
        ('s-live', now() + interval '10 days', 'tok-live', now(), 'u1', '203.0.113.2', 'Safari')`;
    await sql`
      insert into auth_verifications (id, identifier, value, "expiresAt") values
        ('v-old', 'reset', 'x', now() - interval '1 hour'),
        ('v-live', 'reset', 'y', now() + interval '1 hour')`;

    const res = await post();
    expect(await res.json()).toEqual({ sessions: 1, verifications: 1 });
    expect((await sql<{ id: string }[]>`select id from auth_sessions`).map((r) => r.id)).toEqual(["s-live"]);
    expect((await sql<{ id: string }[]>`select id from auth_verifications`).map((r) => r.id)).toEqual(["v-live"]);
  });
});

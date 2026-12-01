import { afterEach, describe, expect, it } from "vitest";
import { testDatabaseUrl, useTestDb } from "@dexlane/db/testing";
import { createApp } from "../src/app";
import { apiEdition } from "../src/edition";

/* Le code d'offre saisi à l'inscription (flyer) arrive à l'édition, qui peut l'appliquer (#170). */

const sql = useTestDb("api");
const TOKEN = "test-token-0123456789abcdef";
const BASE = "https://dexlane.test";
const app = createApp({
  sql, token: TOKEN, recognizer: () => { throw new Error("no scan here"); }, signup: "open",
  databaseUrl: testDatabaseUrl("api"), baseUrl: BASE, mailer: { send: async () => undefined }, onError: () => undefined,
});
const signUp = (email: string, signupCode?: string) => app.request("/api/auth/sign-up/email", {
  method: "POST", headers: { Authorization: `Bearer ${TOKEN}`, Origin: BASE, "Content-Type": "application/json" },
  body: JSON.stringify({ name: "x", email, password: "un-bon-mot-de-passe", callbackURL: "/signup/verify", ...(signupCode === undefined ? {} : { signupCode }) }),
});

const original = apiEdition.accountCreated;
afterEach(() => void (apiEdition.accountCreated = original));

describe("offer code at sign-up", () => {
  it("hands the code typed at sign-up to the edition, or null", async () => {
    const seen: { accountId: string; signupCode: string | null }[] = [];
    apiEdition.accountCreated = async ({ accountId, signupCode }) => void seen.push({ accountId, signupCode });
    expect((await signUp("flyer@example.com", "  DEXLANE1000 ")).status).toBe(200);
    expect((await signUp("sans-code@example.com")).status).toBe(200);
    const accounts = await sql<{ email: string; accountId: string }[]>`select email, "accountId" as account_id from auth_users order by email`;
    expect(seen).toEqual([
      { accountId: accounts.find((a) => a.email === "flyer@example.com")!.accountId, signupCode: "DEXLANE1000" },
      { accountId: accounts.find((a) => a.email === "sans-code@example.com")!.accountId, signupCode: null },
    ]);
  });
});

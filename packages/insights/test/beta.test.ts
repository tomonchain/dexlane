import { describe, expect, it } from "vitest";
import { OWNER_ACCOUNT_ID } from "@dexlane/db";
import { DomainError } from "@dexlane/shared";
import { evaluateProgress, hasBetaAccess, requireBeta, setBetaAccess } from "../src";
import { useTestDb } from "./helpers";

/* Accès anticipé aux fonctionnalités en test (#97). */

const sql = useTestDb();

describe("early access", () => {
  it("guards a feature in testing until the account has early access", async () => {
    expect(await hasBetaAccess(sql)).toBe(false);
    const refused = await requireBeta(sql, "demo").catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(DomainError);
    expect(refused).toMatchObject({ code: "BETA_ONLY", details: { feature: "demo" } });
  });

  it("is opened or closed by hand, with a trace, even before any progression", async () => {
    await setBetaAccess(sql, OWNER_ACCOUNT_ID, true, "admin:ops@example.com");
    expect(await hasBetaAccess(sql)).toBe(true);
    await expect(requireBeta(sql, "demo")).resolves.toBeUndefined();
    await setBetaAccess(sql, OWNER_ACCOUNT_ID, false, "admin:ops@example.com");
    expect(await hasBetaAccess(sql)).toBe(false);
    const actions = (await sql<{ action: string }[]>`select action from audit_events where entity_id = ${OWNER_ACCOUNT_ID} order by id`).map((a) => a.action);
    expect(actions).toEqual(["beta_granted", "beta_revoked"]);
  });

  it("survives the progression evaluation once granted by hand", async () => {
    await setBetaAccess(sql, OWNER_ACCOUNT_ID, true, "admin");
    await evaluateProgress(sql, { timezone: "Europe/Paris" });
    expect(await hasBetaAccess(sql)).toBe(true);
  });
});

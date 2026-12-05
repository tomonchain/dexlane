import { describe, expect, it } from "vitest";
import { createTcgdexClient } from "../src";

/** Une source qui accepte la connexion et ne répond jamais : seule l'interruption de la requête y met fin. */
const hanging = (calls: { n: number }): typeof fetch => ((_url: unknown, init?: RequestInit) => {
  calls.n++;
  return new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
  });
}) as typeof fetch;

describe("TCGdex client", () => {
  it("gives up on a request that never answers, without retrying it (#271)", async () => {
    const calls = { n: 0 };
    const client = createTcgdexClient({ timeoutMs: 40, fetchImpl: hanging(calls) });
    const started = Date.now();
    await expect(client.getCard("fr", "swsh3-136")).rejects.toThrow("TCGdex /fr/cards/swsh3-136 → timeout");
    expect(calls.n).toBe(1);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("still retries a server error, then reads the answer", async () => {
    let n = 0;
    const flaky = (async () => (++n < 2 ? new Response("busy", { status: 503 }) : Response.json({ id: "swsh3-136" }))) as typeof fetch;
    const client = createTcgdexClient({ fetchImpl: flaky });
    expect(await client.getCard("fr", "swsh3-136")).toMatchObject({ id: "swsh3-136" });
    expect(n).toBe(2);
  });
});

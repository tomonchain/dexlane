import { afterEach, describe, expect, it, vi } from "vitest";
import { logMailer, mailerFromEnv, resendMailer } from "../src/mailer";

/* Le service d'envoi (#156) : Resend, SMTP, ou les journaux du serveur sans service configuré. */

describe("email delivery", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("sends through Resend with the reply-to address, the one-click unsubscribe headers and an idempotency key", async () => {
    const calls: { headers: Record<string, string>; body: Record<string, unknown> }[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      calls.push({ headers: init.headers as Record<string, string>, body: JSON.parse(init.body as string) });
      return new Response(JSON.stringify({ id: "re_123" }), { status: 200 });
    });
    const mailer = resendMailer("re_key", "Dexlane <notifications@mail.dexlane.app>", "support@dexlane.app");
    const result = await mailer.send({
      to: "a@example.com", subject: "Objet", text: "Texte", html: "<p>Texte</p>", idempotencyKey: "log-1",
      headers: { "List-Unsubscribe": "<https://x/u>", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
      tags: [{ name: "template", value: "quota_80" }],
    });
    expect(result).toEqual({ id: "re_123" });
    expect(calls[0]!.headers).toMatchObject({ Authorization: "Bearer re_key", "Idempotency-Key": "log-1" });
    expect(calls[0]!.body).toEqual({
      from: "Dexlane <notifications@mail.dexlane.app>", to: ["a@example.com"], subject: "Objet", text: "Texte", html: "<p>Texte</p>",
      reply_to: "support@dexlane.app",
      headers: { "List-Unsubscribe": "<https://x/u>", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
      tags: [{ name: "template", value: "quota_80" }],
    });
  });

  it("reports a refusal from Resend, so the queue retries later", async () => {
    vi.stubGlobal("fetch", async () => new Response("rate limited", { status: 429 }));
    await expect(resendMailer("k", "f@x.y", null).send({ to: "a@example.com", subject: "s", text: "t", html: "h" })).rejects.toThrow("Resend answered 429");
  });

  it("chooses Resend, then SMTP, then the server logs", () => {
    expect(mailerFromEnv({ RESEND_API_KEY: "k", EMAIL_FROM: "f@x.y" }).kind).toBe("resend");
    expect(mailerFromEnv({ SMTP_URL: "smtp://u:p@localhost:2525", EMAIL_FROM: "f@x.y" }).kind).toBe("smtp");
    expect(mailerFromEnv({ RESEND_API_KEY: "k" }).kind).toBe("log");
    expect(mailerFromEnv({ NODE_ENV: "production" }).kind).toBe("log");
  });

  it("writes the whole e-mail to the server logs when no service is configured", async () => {
    const lines: string[] = [];
    await logMailer((l) => lines.push(l)).send({ to: "a@example.com", subject: "Réinitialise ton mot de passe", text: "Lien : https://x/reset?token=1", html: "" });
    expect(lines[0]).toBe("[mail] à a@example.com — Réinitialise ton mot de passe\nLien : https://x/reset?token=1");
  });
});

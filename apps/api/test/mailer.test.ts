import { describe, expect, it } from "vitest";
import { recapMail, supportMail, verificationMail } from "../src/mailer";

/* Le gabarit des e-mails (#145) : mêmes contenus en HTML et en texte, rien d'injecté tel quel. */

describe("transactional e-mails", () => {
  it("puts the action first in the text and in a button, with the link in clear", () => {
    const url = "https://dexlane.test/api/auth/verify-email?token=abc&callbackURL=/welcome";
    const mail = verificationMail("a@example.com", url);
    expect(mail.subject).toBe("Confirme ton adresse e-mail");
    expect(mail.text.match(/https?:\/\/\S+/)![0]).toBe(url);
    expect(mail.text).toContain("Le lien est valable 24 heures.");
    expect(mail.html).toContain(`href="${url.replace(/&/g, "&amp;")}"`);
    expect(mail.html).toContain("Confirmer mon adresse");
    expect(mail.html).toContain("prefers-color-scheme: dark");
  });

  it("escapes what a seller wrote, keeps their line breaks, and shows who wrote", () => {
    const mail = supportMail("support@example.com", { from: "v@example.com", subject: "<b>Aide</b>", message: "Ligne 1\nLigne 2\n\n<script>x</script>", plan: "Pro", priority: true });
    expect(mail.subject).toBe("[PRIORITAIRE] Support Dexlane : <b>Aide</b>");
    expect(mail.html).not.toContain("<script>");
    expect(mail.html).toContain("&lt;b&gt;Aide&lt;/b&gt;");
    expect(mail.html).toContain("Ligne 1<br>Ligne 2");
    expect(mail.text).toContain("De : v@example.com\nForfait : Pro");
  });

  it("highlights the recap figures and offers to unsubscribe", () => {
    const mail = recapMail("a@example.com", { period: "de novembre", cardsSold: 1, timeSavedMinutes: 75, url: "https://dexlane.test/stats", unsubscribe: "https://dexlane.test/u?t=1" });
    expect(mail.headers).toEqual({ "List-Unsubscribe": "<https://dexlane.test/u?t=1>" });
    expect(mail.text).toContain("1 carte vendue · 1 h 15 de temps gagné");
    expect(mail.text.match(/https?:\/\/\S+/)![0]).toBe("https://dexlane.test/stats");
    expect(mail.html).toContain("Ne plus recevoir cet e-mail");
  });
});

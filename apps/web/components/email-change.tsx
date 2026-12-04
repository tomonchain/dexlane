"use client";

import { MailCheck, ShieldAlert } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";

/**
 * Changement d'adresse (#156), depuis les liens des e-mails, sans connexion : confirmer la nouvelle adresse, ou bloquer
 * le changement depuis l'ancienne (« Ce n'est pas moi »). Page publique, dans la langue de l'appareil.
 */
export function EmailChangeForm({ action }: { action: "confirm" | "block" }) {
  const token = useSearchParams().get("token") ?? "";
  const [state, setState] = useState<"idle" | "busy" | "done" | "expired" | "error">("idle");

  async function submit() {
    setState("busy");
    const res = await fetch("/email/change/submit", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, token }) }).catch(() => null);
    setState(res?.ok ? "done" : res?.status === 410 ? "expired" : "error");
  }

  if (action === "confirm") {
    return (
      <div className="grid gap-5">
        <h1 className="text-2xl font-semibold tracking-tight">{t("Confirmer ta nouvelle adresse")}</h1>
        {state === "done" ? (
          <div className="grid justify-items-start gap-3" data-testid="email-changed">
            <MailCheck className="size-8 text-success" aria-hidden />
            <p className="text-[15px] leading-relaxed">{t("C'est fait : ton compte Dexlane utilise désormais cette adresse. Elle sert aussi à te connecter.")}</p>
            <Button asChild><Link href="/login">{t("Se connecter")}</Link></Button>
          </div>
        ) : (
          <>
            <p className="text-[15px] leading-relaxed text-muted-foreground">{t("Utiliser cette adresse avec ton compte Dexlane, pour te connecter et recevoir nos e-mails ?")}</p>
            {state === "expired" && <Alert variant="destructive">{t("Ce lien a expiré ou a déjà servi. Refais la demande depuis Compte.")}</Alert>}
            {state === "error" && <Alert variant="destructive">{t("Le changement n'a pas pu se faire : cette adresse est peut-être déjà utilisée par un autre compte.")}</Alert>}
            <Button onClick={() => void submit()} disabled={!token || state === "busy"} className="justify-self-start">{t("Confirmer cette adresse")}</Button>
          </>
        )}
      </div>
    );
  }
  return (
    <div className="grid gap-5">
      <h1 className="text-2xl font-semibold tracking-tight">{t("Bloquer le changement d'adresse")}</h1>
      {state === "done" ? (
        <div className="grid justify-items-start gap-3" data-testid="email-change-blocked">
          <ShieldAlert className="size-8 text-success" aria-hidden />
          <p className="text-[15px] leading-relaxed">
            {t("C'est bloqué : ton compte garde ton adresse, toutes les sessions ont été fermées et ton mot de passe ne marche plus. Un lien pour en choisir un nouveau vient de partir à ton adresse.")}
          </p>
        </div>
      ) : (
        <>
          <p className="text-[15px] leading-relaxed text-muted-foreground">
            {t("Tu n'as pas demandé à changer l'adresse de ton compte ? Bloque le changement : ton adresse reste la même, toutes les sessions sont fermées et tu choisis un nouveau mot de passe.")}
          </p>
          {state === "expired" && <Alert variant="destructive">{t("Ce lien a expiré ou a déjà servi. Écris-nous en répondant à l'e-mail reçu.")}</Alert>}
          {state === "error" && <Alert variant="destructive">{t("Le blocage n'a pas pu se faire. Réessaie, ou écris-nous en répondant à l'e-mail reçu.")}</Alert>}
          <Button variant="destructive" onClick={() => void submit()} disabled={!token || state === "busy"} className="justify-self-start">{t("Ce n'est pas moi : bloquer")}</Button>
        </>
      )}
    </div>
  );
}

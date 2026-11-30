"use client";

import { MailCheck } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

/** Ce que chaque catégorie désactivable envoie, pour dire de quoi l'on se désabonne (#156). */
const CATEGORIES: Record<string, { label: string; what: string }> = {
  operations: { label: "Fonctionnement", what: "les e-mails sur ton quota du mois, tes publications planifiées en échec et tes imports" },
  product: { label: "Démarrage et récaps", what: "les relances de démarrage et le récap du mois et de l'année" },
  digest: { label: "Commandes à préparer", what: "la liste du matin des commandes à préparer" },
  marketing: { label: "Nouveautés de Dexlane", what: "les nouveautés de Dexlane" },
};

/** La catégorie que désigne le jeton (sa partie lisible ; la signature, elle, est vérifiée par l'API). */
function categoryOf(token: string): string | null {
  try {
    const data = token.split(".")[0] ?? "";
    const json = JSON.parse(atob(data.replace(/-/g, "+").replace(/_/g, "/"))) as { c?: string };
    return json.c ?? null;
  } catch {
    return null;
  }
}

/**
 * Désinscription d'une catégorie d'e-mails depuis le lien d'un e-mail, sans connexion (page publique, en français comme
 * les autres écrans de compte). Les anciens liens du récap (a, u, s) restent valables.
 */
export function UnsubscribeForm() {
  const params = useSearchParams();
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  const token = params.get("t");
  const legacy = { a: params.get("a") ?? "", u: params.get("u") ?? "", s: params.get("s") ?? "" };
  const body = token ? { t: token } : legacy;
  const valid = token ? token.length > 10 : !!(legacy.a && legacy.u && legacy.s);
  const category = CATEGORIES[(token ? categoryOf(token) : "product") ?? ""] ?? null;

  async function confirm() {
    setState("busy");
    const res = await fetch("/email/unsubscribe/confirm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    setState(res?.ok ? "done" : "error");
  }

  return (
    <div className="grid gap-5">
      <h1 className="text-2xl font-semibold tracking-tight">{category ? category.label : "Se désabonner"}</h1>
      {state === "done" ? (
        <div className="grid justify-items-start gap-3" data-testid="unsubscribed">
          <MailCheck className="size-8 text-success" aria-hidden />
          <p className="text-[15px] leading-relaxed">
            C'est fait : tu ne recevras plus {category ? category.what : "ces e-mails"}. Les autres e-mails ne changent pas, et tu peux tout régler dans Réglages › Notifications.
          </p>
        </div>
      ) : (
        <>
          <p className="text-[15px] leading-relaxed text-muted-foreground">
            Ne plus recevoir {category ? category.what : "ce type d'e-mails"} ? Les e-mails liés à la sécurité de ton compte, à eBay et à tes données continuent d'arriver.
          </p>
          {!valid && <Alert variant="destructive">Ce lien est incomplet. Ouvre-le à nouveau depuis l'e-mail, ou règle tes e-mails dans Réglages › Notifications.</Alert>}
          {state === "error" && <Alert variant="destructive">Ce lien n'est pas valable. Règle tes e-mails dans Réglages › Notifications, une fois connecté.</Alert>}
          <Button onClick={() => void confirm()} disabled={!valid || state === "busy"} className="justify-self-start">Me désabonner</Button>
        </>
      )}
    </div>
  );
}

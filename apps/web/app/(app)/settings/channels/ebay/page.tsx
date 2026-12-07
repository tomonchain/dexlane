"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ebayMessage } from "@/components/ebay-setup";
import { Alert } from "@/components/ui/alert";
import { BackLink, Loading, Page, PageHeader } from "@/components/ui/misc";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";

/**
 * Pourquoi eBay est revenu sans code (#159) : consentement refusé, RuName réglé en Auth'n'Auth au lieu d'OAuth, ou une
 * erreur d'OAuth, dont le code et la description d'eBay sont montrés tels quels.
 */
function returnError(params: URLSearchParams): string {
  const error = params.get("error");
  if (params.has("ebaytkn") || params.has("isAuthSuccessful") || params.has("tknexp")) {
    return t("eBay a répondu en Auth'n'Auth : le RuName de l'application doit être réglé en OAuth (developer.ebay.com › User Tokens), avec cette page comme adresse d'acceptation et de refus.");
  }
  if (error === "access_denied") return t("L'autorisation a été refusée sur eBay : le compte n'est pas connecté.");
  if (error) {
    const description = params.get("error_description");
    return t("eBay a refusé la connexion ({error}{description}) : vérifie les clés eBay (App ID, Cert ID, RuName et environnement) dans les clés d'API.", {
      error, description: description ? ` : ${description}` : "",
    });
  }
  if (params.get("code")) return t("Retour d'eBay incomplet : recommence la connexion.");
  return t("eBay est revenu sans autorisation : le consentement a été refusé ou annulé, ou le RuName n'est pas réglé en OAuth. Recommence la connexion.");
}

/**
 * Retour de l'autorisation eBay (adresse d'acceptation et de refus du RuName) : eBay renvoie ici avec un code à usage
 * unique, valable cinq minutes, qu'on échange aussitôt contre les jetons du compte.
 */
export default function EbayConsentReturnPage() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const params = new URLSearchParams(window.location.search);
    const code = params.get("code");
    const state = params.get("state");
    if (!code || !state) {
      setError(returnError(params));
      return;
    }
    api.ebayCompleteConsent({ state, code })
      .then((c) => {
        // Le nom de la boutique quand eBay vient de le donner (#283), sinon le pseudo.
        const name = c.profile?.store?.name ?? c.account?.username;
        toast.success(name ? t("Compte eBay connecté : {name}", { name }) : t("Compte eBay connecté"));
        router.replace("/settings/channels");
      })
      .catch((e: unknown) => setError(ebayMessage(e)));
  }, [router]);

  return (
    <Page className="mx-auto w-full max-w-2xl">
      <PageHeader back={<BackLink href="/settings/channels">{t("Canaux de vente")}</BackLink>} title={t("Connexion à eBay")} />
      {error ? (
        <div className="grid gap-3">
          <Alert variant="destructive">{error}</Alert>
          <Link href="/settings/channels" className="text-sm font-medium text-primary underline-offset-2 hover:underline">{t("Revenir aux canaux de vente")}</Link>
        </div>
      ) : <Loading>{t("Connexion du compte eBay…")}</Loading>}
    </Page>
  );
}

"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";

/**
 * Bandeau de l'adresse invalide (#156) : la messagerie a refusé définitivement nos e-mails (rebond). Plus rien ne part
 * à cette adresse, ni la sécurité, ni eBay : le bandeau reste tant qu'elle n'est pas corrigée.
 */
export function EmailNotice() {
  const [invalid, setInvalid] = useState(false);
  useEffect(() => {
    api.account().then((a) => setInvalid(a.emailInvalid === true)).catch(() => undefined);
  }, []);
  if (!invalid) return null;
  return (
    <Alert variant="warning" className="mb-4 max-lg:mr-12 max-lg:[[data-corner-add]_&]:mr-24" data-testid="email-notice">
      {t("Ton adresse e-mail ne reçoit plus nos e-mails : ta messagerie les refuse. Tu ne serais prévenu ni d'une connexion inhabituelle, ni d'une coupure avec eBay.")}{" "}
      <Link href="/account" className="font-medium underline underline-offset-2">{t("Corriger mon adresse")}</Link>
    </Alert>
  );
}

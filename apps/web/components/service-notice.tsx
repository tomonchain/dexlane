"use client";

import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import type { InstanceNotice } from "@/lib/types";

const DISMISSED = "dexlane:notice-dismissed";

/**
 * Bandeau d'annonce de l'installation (#132), réglé par l'administrateur : en haut de l'application, pour tous les
 * utilisateurs connectés. Fermé, il ne revient pas ; un nouveau message (autre identifiant) réapparaît. Sur téléphone, il
 * laisse la place à l'icône de recherche, en haut à droite.
 */
export function ServiceNotice() {
  const [notice, setNotice] = useState<InstanceNotice | null>(null);
  useEffect(() => {
    api.instanceNotice().then((r) => {
      if (!r.notice) return;
      let dismissed: string | null = null;
      try {
        dismissed = localStorage.getItem(DISMISSED);
      } catch {
        // Stockage indisponible (navigation privée) : le bandeau s'affiche à chaque chargement.
      }
      if (dismissed !== r.notice.id) setNotice(r.notice);
    }).catch(() => undefined);
  }, []);
  if (!notice) return null;
  function dismiss() {
    try {
      localStorage.setItem(DISMISSED, notice!.id);
    } catch {
      // Sans stockage, il est fermé pour cette page seulement.
    }
    setNotice(null);
  }
  return (
    <Alert variant={notice.level === "warning" ? "warning" : "info"} className="relative mb-4 pr-10 max-lg:mr-12 max-lg:[[data-corner-add]_&]:mr-24" data-testid="service-notice">
      <span className="whitespace-pre-line">{notice.message}</span>
      <button type="button" onClick={dismiss} aria-label={t("Fermer l'annonce")}
        className="absolute top-2.5 right-2.5 rounded-md p-1 opacity-70 outline-none hover:opacity-100 focus-visible:ring-[3px] focus-visible:ring-ring/30">
        <X className="size-4" aria-hidden />
      </button>
    </Alert>
  );
}

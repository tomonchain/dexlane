"use client";

import { CircleSlash } from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { useAccount } from "@/components/plan";
import { StockCard } from "@/components/stock-card";
import { BackLink, EmptyState } from "@/components/ui/misc";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import type { ChannelState } from "@/lib/types";

/** La fiche d'une carte du stock en pleine page : le même contenu que le panneau du stock, sur toute la largeur (#279). */
export default function StockCardPage() {
  const { offerId } = useParams<{ offerId: string }>();
  const router = useRouter();
  const { account } = useAccount();
  const [channels, setChannels] = useState<ChannelState[]>([]);
  const [version, setVersion] = useState(0);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    api.channels().then((r) => setChannels(r.channels.filter((c) => c.mode !== "OFF"))).catch(() => setChannels([]));
  }, []);
  const changed = useCallback(() => setVersion((v) => v + 1), []);
  // Sortie du stock par une action de la fiche (dernier exemplaire vendu, position retirée) : retour au stock, comme
  // le panneau qui se refermait. Adresse qui ne mène à aucune carte : un état vide.
  const onMissing = useCallback((seen: boolean) => {
    if (!seen) return setMissing(true);
    toast(t("Cette carte n'est plus en stock"));
    router.replace("/stock");
  }, [router]);

  if (missing) {
    return (
      <div className="grid gap-5">
        <BackLink href="/stock">{t("Stock")}</BackLink>
        <EmptyState icon={<CircleSlash />} title={t("Carte introuvable")}>
          {t("Elle n'est plus en stock, ou le lien ne mène à aucune carte.")}
        </EmptyState>
      </div>
    );
  }
  return <StockCard key={offerId} layout="page" offerId={offerId} version={version} channels={channels} account={account} onChanged={changed} onMissing={onMissing} />;
}

"use client";

import { ExternalLink, RefreshCw } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { BetaBadge } from "@/components/beta";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { Spinner } from "@/components/ui/misc";
import { api } from "@/lib/api";
import { formatIn } from "@/lib/format";
import { t, tn } from "@/lib/i18n";
import { age } from "@/lib/pricing";
import { CONDITIONS, type CardCondition, type EbayDeals, type EbayWatch } from "@/lib/types";

/*
 * Scanner de bonnes affaires eBay sur les cartes suivies (#128), en test : montré dans `<Beta feature="ebay-deals">`.
 * Le seuil d'un état est le prix auquel la carte se vend dans cet état ; une annonce à prix fixe au moins N % dessous,
 * port compris, est une affaire.
 */

const DISCOUNTS = [10, 15, 20, 25, 30, 40, 50];
/** Les quatre niveaux d'état d'eBay, ramenés à l'échelle Dexlane. */
const EBAY_LEVELS: CardCondition[] = ["NM", "EX", "GD", "PL"];
/** Les écarts proposés, plus celui déjà réglé s'il n'en fait pas partie. */
const discountChoices = (current: number | null) => (current === null || DISCOUNTS.includes(current) ? DISCOUNTS : [...DISCOUNTS, current].sort((a, b) => a - b));
const conditionName = (code: CardCondition) => `${code} · ${CONDITIONS.find((c) => c.code === code)?.label ?? code}`;

/** Le réglage commun d'Achats, au-dessus de la liste des cartes suivies. */
export function EbayDealsSettings({ data, onChanged }: { data: EbayDeals; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  async function save(discountPercent: number) {
    setBusy(true);
    try {
      await api.saveEbayDealSettings(discountPercent);
      toast.success(t("Alerte eBay à {percent} % sous le prix de vente", { percent: discountPercent }));
      onChanged();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="grid gap-2 rounded-lg border bg-card px-4 py-3" data-testid="ebay-deals-settings">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="flex items-center gap-2 text-sm font-medium">{t("Bonnes affaires eBay")} <BetaBadge /></span>
        <label className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted-foreground">
          {t("Alerte dès qu'une annonce est")}
          <Select value={data.discountPercent} disabled={busy} onChange={(e) => void save(Number(e.target.value))} aria-label={t("Écart minimal sous le prix de vente")} className="h-8 w-auto text-[13px] md:h-8">
            {discountChoices(data.discountPercent).map((v) => <option key={v} value={v}>{t("{percent} %", { percent: v })}</option>)}
          </Select>
          {t("sous le prix de vente de son état, port compris")}
        </label>
      </div>
      <p className="text-xs text-muted-foreground">
        {t("Chaque heure, les annonces eBay à prix fixe des cartes suivies sont comparées au prix auquel la carte se vend dans l'état de l'annonce (ventes Cardmarket × coefficient d'état de Réglages › Prix). Chaque carte peut avoir son propre écart et un état minimum.")}
      </p>
      {!data.configured && (
        <Alert variant="warning">{t("Les clés de l'application eBay ne sont pas configurées (EBAY_CLIENT_ID, EBAY_CLIENT_SECRET) : aucune annonce n'est relevée.")}</Alert>
      )}
    </div>
  );
}

/** Sous une carte suivie : son écart, son état minimum, et les annonces eBay retenues. */
export function EbayWatchPanel({ watch, defaultDiscount, cardName, onChanged }: { watch: EbayWatch; defaultDiscount: number; cardName: string; onChanged: () => void }) {
  const [busy, setBusy] = useState<"settings" | "scan" | null>(null);
  async function update(change: { discountPercent?: number | null; minCondition?: CardCondition | null }) {
    setBusy("settings");
    try {
      await api.updateEbayWatch(watch.watchedId, change);
      onChanged();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  }
  async function scan() {
    setBusy("scan");
    try {
      const r = await api.scanEbayDeals(watch.watchedId);
      toast.success(r.newDeals > 0 ? tn(r.newDeals, "{n} nouvelle affaire eBay", "{n} nouvelles affaires eBay") : t("Annonces eBay relevées : rien de nouveau"));
      onChanged();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  }
  return (
    <div className="grid gap-2 rounded-md border bg-card p-3" data-testid="ebay-watch">
      <div className="flex flex-wrap items-center gap-2 text-[13px]">
        <span className="font-medium">eBay</span>
        <Select value={watch.discountPercent ?? ""} disabled={busy !== null} onChange={(e) => void update({ discountPercent: e.target.value === "" ? null : Number(e.target.value) })}
          aria-label={t("Écart minimal pour {name}", { name: cardName })} className="h-8 w-auto text-[13px] md:h-8">
          <option value="">{t("Écart commun ({percent} %)", { percent: defaultDiscount })}</option>
          {discountChoices(watch.discountPercent).map((v) => <option key={v} value={v}>{t("Au moins {percent} % dessous", { percent: v })}</option>)}
        </Select>
        <Select value={watch.minCondition ?? ""} disabled={busy !== null} onChange={(e) => void update({ minCondition: e.target.value === "" ? null : (e.target.value as CardCondition) })}
          aria-label={t("État minimum pour {name}", { name: cardName })} className="h-8 w-auto text-[13px] md:h-8">
          <option value="">{t("Tous les états")}</option>
          {EBAY_LEVELS.map((c) => <option key={c} value={c}>{t("{condition} ou mieux", { condition: conditionName(c) })}</option>)}
        </Select>
        <span className="text-xs text-muted-foreground">{watch.checkedAt ? t("Relevé eBay {age}", { age: age(watch.checkedAt) }) : t("Pas encore relevée sur eBay")}</span>
        <Button variant="ghost" size="sm" onClick={scan} disabled={busy !== null} className="ml-auto">{busy === "scan" ? <Spinner /> : <RefreshCw />} {t("Relever maintenant")}</Button>
      </div>
      {watch.deals.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t("Aucune annonce eBay assez sous le prix de vente pour l'instant.")}</p>
      ) : (
        <ul className="divide-y rounded-md border" aria-label={t("Bonnes affaires eBay pour {name}", { name: cardName })}>
          {watch.deals.map((d) => (
            <li key={d.itemId} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2" data-testid="ebay-deal">
              <a href={d.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-w-0 basis-full items-center gap-1 text-[13px] sm:basis-0 sm:flex-1 font-medium underline-offset-2 outline-none hover:underline focus-visible:underline">
                <span className="truncate">{d.title}</span> <ExternalLink className="size-3 shrink-0" aria-hidden />
              </a>
              <Badge variant="outline">{conditionName(d.condition)}</Badge>
              <span className="tabular text-[13px]">
                <span className="font-medium">{formatIn(d.totalCents, d.currency)}</span>{" "}
                <span className="text-muted-foreground">{d.shippingCents > 0 ? t("dont {price} de port", { price: formatIn(d.shippingCents, d.currency) }) : t("port offert")}</span>
              </span>
              <span className="tabular text-[13px]" title={t("Prix de vente de cet état : {price}", { price: formatIn(d.thresholdCents, d.currency) })}>
                <span className="font-semibold text-success">−{t("{percent} %", { percent: d.discountPercent })}</span>{" "}
                <span className="text-muted-foreground">{t("sous {price}", { price: formatIn(d.thresholdCents, d.currency) })}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

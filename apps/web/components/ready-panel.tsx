"use client";

import { CalendarClock, CircleCheck, Send } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { CardThumb } from "@/components/card-chooser";
import { PlanModal } from "@/components/plan-modal";
import { PublishNowModal } from "@/components/publish-now-modal";
import { ActionBar } from "@/components/ui/action-bar";
import { Button } from "@/components/ui/button";
import { Code, EmptyState } from "@/components/ui/misc";
import { formatMoney, formatNumber } from "@/lib/format";
import { t, tn } from "@/lib/i18n";
import type { ChannelState, StockPage, StockRow } from "@/lib/types";
import { conditionCode } from "@/lib/conditions";

/** Ce qui manque pour publier, d'après la ligne du stock (le serveur a le dernier mot). */
function blockers(row: StockRow): string[] {
  return [
    !row.photoUrl && "une photo de l'exemplaire",
    row.variantIncomplete && "une variante confirmée",
  ].filter((b): b is string => !!b);
}

/**
 * Les cartes prêtes qui n'ont pas de mise en ligne planifiée (#184) : à publier tout de suite ou à planifier, une par
 * une ou en cochant une sélection, sans passer par le stock.
 */
export function ReadyPanel({ page, channels, onMore, onChanged }: {
  page: StockPage;
  channels: ChannelState[];
  /** Charge les cartes suivantes ; absent : tout est affiché (ou le plafond est atteint). */
  onMore?: () => void;
  onChanged: () => void;
}) {
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [publishing, setPublishing] = useState<{ ids: string[]; scope?: string } | null>(null);
  const [planning, setPlanning] = useState<{ ids: string[]; scope?: string } | null>(null);
  const rows = page.items;
  // Dans l'ordre de la liste : c'est l'ordre de mise en ligne d'une sélection planifiée.
  const selected = rows.filter((r) => checked.has(r.offerId)).map((r) => r.offerId);
  const all = rows.length > 0 && selected.length === rows.length;
  const usable = channels.length > 0;
  const toggle = (id: string) => setChecked((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const done = () => {
    setPublishing(null);
    setPlanning(null);
    setChecked(new Set());
    onChanged();
  };

  if (rows.length === 0) {
    return (
      <EmptyState icon={<CircleCheck />} title={t("Aucune carte prête en attente")}>
        {t("Les cartes prêtes à vendre (prix fixé, exemplaire validé) qui ne sont pas encore planifiées apparaissent ici, pour les publier tout de suite ou les planifier.")}
      </EmptyState>
    );
  }

  return (
    <>
      <section className="overflow-hidden rounded-lg border bg-card" aria-label={t("Cartes prêtes, non planifiées")} data-testid="ready-cards">
        <div className="flex items-center gap-3 border-b bg-muted/50 px-3 py-2 sm:px-4">
          <input
            type="checkbox"
            checked={all}
            onChange={() => setChecked(all ? new Set() : new Set(rows.map((r) => r.offerId)))}
            aria-label={t("Sélectionner toutes les cartes affichées")}
            className="size-4 cursor-pointer accent-foreground"
          />
          <h2 className="flex-1 text-[13px] font-medium">{tn(page.total, "{n} carte prête, non planifiée", "{n} cartes prêtes, non planifiées")}</h2>
        </div>
        <ul className="divide-y">
          {rows.map((row) => {
            const missing = blockers(row);
            return (
              <li key={row.offerId} className="flex items-center gap-3 px-3 py-2 sm:px-4" data-testid={`ready-${row.offerSku}`}>
                {/* Zone de toucher élargie autour de la case : sur téléphone, elle se coche sans viser. */}
                <label className="-m-2 flex shrink-0 cursor-pointer p-2">
                  <input
                    type="checkbox"
                    checked={checked.has(row.offerId)}
                    onChange={() => toggle(row.offerId)}
                    aria-label={t("Sélectionner {name} {condition}", { name: row.name, condition: conditionCode(row.condition) })}
                    className="size-4 cursor-pointer accent-foreground"
                  />
                </label>
                {row.photoUrl
                  ? <img src={row.photoUrl} alt="" loading="lazy" className="aspect-[63/88] w-9 shrink-0 rounded-[3px] bg-muted object-cover ring-1 ring-border" />
                  : <CardThumb imageUrl={row.imageUrl} size="sm" className="w-9 shrink-0 rounded-[3px]" />}
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <Link href={`/stock?offer=${row.offerId}`} className="truncate text-sm font-medium underline-offset-2 outline-none hover:underline focus-visible:underline">{row.name}</Link>
                  <span className="truncate text-xs text-muted-foreground">
                    <Code>{row.setCode}</Code> · {conditionCode(row.condition)}{row.targetPriceCents !== null && ` · ${formatMoney(row.targetPriceCents)}`}
                  </span>
                  {missing.length > 0 && (
                    <span className="text-xs text-warning">{t("Pour publier, il manque {list}.", { list: missing.map((m) => t(m)).join(t(" et ")) })}</span>
                  )}
                </span>
                <span className="flex shrink-0 gap-1">
                  <Button size="sm" variant="outline" disabled={!usable} className="max-sm:px-2.5"
                    onClick={() => setPublishing({ ids: [row.offerId], scope: `${row.name} · ${row.setCode} · ${conditionCode(row.condition)}` })}>
                    <Send /><span className="max-sm:sr-only">{t("Publier")}</span>
                  </Button>
                  <Button size="sm" variant="ghost" disabled={!usable} className="max-sm:px-2.5"
                    onClick={() => setPlanning({ ids: [row.offerId], scope: `${row.name} · ${row.setCode} · ${conditionCode(row.condition)}` })}>
                    <CalendarClock /><span className="max-sm:sr-only">{t("Planifier")}</span>
                  </Button>
                </span>
              </li>
            );
          })}
        </ul>
        {page.total > rows.length && (
          <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 border-t px-3 py-2.5 text-[13px]">
            {onMore
              ? <Button variant="ghost" size="sm" onClick={onMore}>{t("Afficher {n} de plus", { n: formatNumber(Math.min(50, page.total - rows.length)) })}</Button>
              : <Link href="/stock?status=READY" className="font-medium underline underline-offset-2">{tn(page.total - rows.length, "{n} autre carte prête dans le stock", "{n} autres cartes prêtes dans le stock")}</Link>}
          </div>
        )}
      </section>

      {selected.length > 0 && (
        <ActionBar message={<span className="flex flex-wrap items-center gap-x-3"><strong className="font-semibold text-foreground">{tn(selected.length, "{n} carte sélectionnée", "{n} cartes sélectionnées")}</strong>
          <button type="button" onClick={() => setChecked(new Set())} className="text-xs underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:underline">{t("Désélectionner")}</button></span>}
        >
          <Button size="sm" variant="outline" disabled={!usable} onClick={() => setPlanning({ ids: selected })}><CalendarClock /> {t("Planifier")}</Button>
          <Button size="sm" disabled={!usable} onClick={() => setPublishing({ ids: selected })}><Send /> {t("Publier maintenant")}</Button>
        </ActionBar>
      )}

      {publishing && (
        <PublishNowModal channels={channels} offerIds={publishing.ids} scope={publishing.scope} onClose={() => setPublishing(null)} onPublished={done} />
      )}
      {planning && (
        <PlanModal channels={channels} selected={planning.ids} readyCount={page.total} scope={planning.scope} onClose={() => setPlanning(null)} onPlanned={done} />
      )}
    </>
  );
}

"use client";

import { CalendarClock, CircleCheck, Globe, Plug } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { PlanModal } from "@/components/plan-modal";
import { PublicationCalendarView } from "@/components/publication-calendar";
import { ReadyPanel } from "@/components/ready-panel";
import { SchedulePanel } from "@/components/schedule-panel";
import { ListSkeleton } from "@/components/skeletons";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { EmptyState, Page, PageHeader } from "@/components/ui/misc";
import { SegmentedTabs } from "@/components/ui/tabs";
import { api } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import { t, tn } from "@/lib/i18n";
import type { ChannelState, Schedule, StockPage } from "@/lib/types";
import { useCachedState } from "@/lib/cache";

/** Cartes prêtes chargées à la fois ; au-delà du plafond de l'API, la suite se voit dans le stock. */
const READY_PAGE = 50;
const READY_MAX = 200;

/**
 * Mises en ligne : le planning jour par jour, les publications en échec, et ce qui attend encore d'être planifié.
 * Le stock ne garde que les cartes ; c'est ici qu'on décide quand elles partent sur les marketplaces : tout de suite
 * ou à une date, carte par carte ou en groupe (#184).
 */
export default function PublicationsPage() {
  const [schedule, setSchedule] = useCachedState<Schedule>("schedule");
  const [stock, setStock] = useCachedState<StockPage>("schedule:stock");
  const [channels, setChannels] = useCachedState<ChannelState[]>("schedule:channels");
  const [readyCards, setReadyCards] = useCachedState<StockPage>("schedule:ready");
  const [readyLimit, setReadyLimit] = useState(READY_PAGE);
  const [error, setError] = useState<string | null>(null);
  const [planning, setPlanning] = useState(false);
  const [view, setView] = useState<"calendar" | "list" | "ready">("calendar");
  const [calendarVersion, setCalendarVersion] = useState(0);

  const load = useCallback(() => {
    Promise.all([api.schedule(), api.stock({ limit: 1 }), api.channels(), api.stock({ status: "READY", planned: false, limit: readyLimit })])
      .then(([sched, st, ch, rd]) => {
        setSchedule(sched);
        setStock(st);
        setChannels(ch.channels.filter((c) => c.mode !== "OFF"));
        setReadyCards(rd);
      })
      .catch((e: Error) => setError(e.message));
  }, [readyLimit]);
  useEffect(load, [load]);

  // Prêtes et sans mise en ligne planifiée : le compte exact, celui de la liste « Prêtes ».
  const ready = readyCards?.total ?? 0;
  const loaded = schedule && stock && channels && readyCards;
  const changed = () => {
    setCalendarVersion((v) => v + 1);
    load();
  };

  return (
    <Page>
      <PageHeader
        title={t("Mises en ligne")}
        description={t("Quand tes cartes partent sur eBay et CardTrader : le planning jour par jour, et ce qui n'a pas pu être publié.")}
        actions={loaded && channels.length > 0 && ready > 0 && (
          <Button onClick={() => setPlanning(true)}><CalendarClock /> {tn(ready, "Planifier {n} carte", "Planifier {n} cartes")}</Button>
        )}
      />
      {error && <Alert variant="destructive">{error}</Alert>}
      {!loaded && !error && <ListSkeleton count={4} label={t("Chargement du planning")} />}

      {loaded && (
        <>
          {channels.length === 0 && (
            <Alert variant="info">
              {t("Aucun canal de vente n'est actif : active eBay ou CardTrader, en simulation pour tout essayer sans rien publier, dans")}{" "}
              <Link href="/settings/channels" className="font-medium underline underline-offset-2">{t("Réglages › Canaux de vente")}</Link>.
            </Alert>
          )}

          <div className="grid grid-cols-3 gap-px overflow-hidden rounded-lg border bg-border shadow-xs">
            <Figure icon={<CircleCheck />} label={t("Prêtes, non planifiées")} value={ready} onClick={() => setView("ready")} />
            <Figure icon={<CalendarClock />} label={t("Planifiées")} value={schedule.pending} />
            <Figure icon={<Globe />} label={t("En ligne")} value={stock.counts.LISTED} href="/stock?status=LISTED" />
          </div>

          <div>
            <SegmentedTabs
              label={t("Affichage du planning")}
              value={view}
              onChange={setView}
              tabs={[
                { value: "calendar", label: t("Calendrier") },
                { value: "list", label: t("Liste"), count: schedule.pending + schedule.failed.length },
                { value: "ready", label: t("Prêtes"), count: ready },
              ]}
            />
          </div>

          {view === "ready" ? (
            <ReadyPanel
              page={readyCards}
              channels={channels}
              onMore={readyLimit < READY_MAX ? () => setReadyLimit((n) => Math.min(n + READY_PAGE, READY_MAX)) : undefined}
              onChanged={changed}
            />
          ) : view === "calendar" ? (
            <PublicationCalendarView key={calendarVersion} channels={channels} onChanged={load} />
          ) : schedule.pending > 0 || schedule.failed.length > 0 ? (
            <SchedulePanel schedule={schedule} channels={channels} onChanged={changed} />
          ) : (
            <EmptyState
              icon={channels.length > 0 ? <CalendarClock /> : <Plug />}
              title={t("Rien n'est planifié")}
              action={channels.length > 0 && ready > 0 && <Button size="sm" onClick={() => setPlanning(true)}>{t("Planifier les {n} cartes prêtes", { n: formatNumber(ready) })}</Button>}
            >
              {t("Planifie les cartes prêtes pour les publier quelques-unes par jour, ou choisis lesquelles publier ou planifier dans l'onglet « Prêtes ».")}
            </EmptyState>
          )}
        </>
      )}

      {planning && channels && stock && (
        <PlanModal
          channels={channels}
          selected={[]}
          readyCount={stock.counts.READY}
          onClose={() => setPlanning(false)}
          onPlanned={() => {
            setPlanning(false);
            changed();
          }}
        />
      )}
    </Page>
  );
}

function Figure({ icon, label, value, href, onClick }: { icon: ReactNode; label: string; value: number; href?: string; onClick?: () => void }) {
  const body = (
    <>
      <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground [&_svg]:size-3.5">{icon} {label}</span>
      <span className="tabular text-lg leading-none font-semibold tracking-tight sm:text-2xl">{formatNumber(value)}</span>
    </>
  );
  const link = "grid content-start gap-2 bg-card p-3 text-left outline-none transition-colors hover:bg-accent/50 focus-visible:bg-accent sm:p-4";
  if (href) return <Link href={href} className={link}>{body}</Link>;
  if (onClick) return <button type="button" onClick={onClick} className={link}>{body}</button>;
  return <div className="grid content-start gap-2 bg-card p-3 sm:p-4">{body}</div>;
}

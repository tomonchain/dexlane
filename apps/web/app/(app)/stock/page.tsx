"use client";

import { BadgeCheck, CalendarClock, Check, ChevronUp, Download, Images, MoveRight, Package, ScanLine, Search, SlidersHorizontal, X } from "lucide-react";
import { DropdownMenu, Popover } from "radix-ui";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { AddMenu } from "@/components/add-menu";
import { CardThumb } from "@/components/card-chooser";
import { LocationPicker } from "@/components/location-picker";
import { PlanModal } from "@/components/plan-modal";
import { useAccount } from "@/components/plan";
import { CreateLotModal } from "@/components/stock-extras";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { ActionBar } from "@/components/ui/action-bar";
import { Code, Page, PageHeader, Spinner } from "@/components/ui/misc";
import { Modal } from "@/components/ui/modal";
import { Pagination, SegmentedTabs } from "@/components/ui/tabs";
import { api } from "@/lib/api";
import { formatMoney, formatNumber, moneyRange, parseMoney, scaledAmount } from "@/lib/format";
import { t, tn } from "@/lib/i18n";
import { CONFIDENCE_LABEL, age, moneyInput, quoteLabel, sourceNote } from "@/lib/pricing";
import { type ChannelState, type StockFacets, type StockPage, type StockRow, type StockStatus } from "@/lib/types";
import { cn } from "@/lib/utils";
import { exportStockCsv } from "@/lib/export";
import { StockRowsSkeleton } from "@/components/skeletons";
import { useCachedState } from "@/lib/cache";
import { conditionCode, conditionLabel, conditionName } from "@/lib/conditions";
import { StockPositions } from "@/components/stock-positions";
import { StockTabs, stockCategory } from "@/components/stock-tabs";
import { SuppliesView } from "@/components/supplies";
import { MovementsView } from "@/components/stock-movements";
import { StatusMark, StockCard, stockMessage, stockSubtitle } from "@/components/stock-card";

const PAGE_SIZE = 50;
type Filter = StockStatus | "ALL";
type Sort = "recent" | "value" | "name";

/** Prix d'une ligne, modifiable sur place : cliquer, taper, Entrée. Un prix suggéré s'accepte d'un clic. */
function PriceCell({ row, onSaved }: { row: StockRow; onSaved: () => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save(cents: number) {
    setSaving(true);
    try {
      await api.setOfferPrice(row.offerId, { targetPriceCents: cents });
      setDraft(null);
      onSaved();
    } catch (e) {
      toast.error(stockMessage(e));
    } finally {
      setSaving(false);
    }
  }
  function commit() {
    const cents = draft === null ? null : parseMoney(draft);
    if (cents === null || cents === row.targetPriceCents) return setDraft(null);
    void save(cents);
  }

  if (draft !== null) {
    return (
      <input
        autoFocus
        inputMode="decimal"
        value={draft}
        disabled={saving}
        aria-label={t("Prix de {name}", { name: row.name })}
        onChange={(e) => setDraft(e.target.value)}
        onFocus={(e) => e.target.select()}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          if (e.key === "Escape") setDraft(null);
        }}
        className="tabular h-7 w-24 rounded-md border border-ring bg-card px-2 text-right text-sm outline-none ring-[3px] ring-ring/15"
      />
    );
  }
  const edit = (cents: number | null) => setDraft(cents === null ? "" : moneyInput(cents));
  if (row.targetPriceCents !== null) {
    return (
      <button type="button" onClick={() => edit(row.targetPriceCents)} aria-label={t("Modifier le prix de {name}", { name: row.name })} className="tabular h-7 rounded-md px-2 text-sm font-medium outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/30">
        {formatMoney(row.targetPriceCents)}
      </button>
    );
  }
  return (
    <span className="inline-flex items-center gap-1">
      <button type="button" onClick={() => edit(row.suggestedPriceCents)} aria-label={t("Fixer le prix de {name}", { name: row.name })} className="tabular h-7 rounded-md px-2 text-sm text-muted-foreground outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/30">
        {row.suggestedPriceCents === null ? t("Fixer") : formatMoney(row.suggestedPriceCents)}
      </button>
      {row.suggestedPriceCents !== null && (
        <button
          type="button"
          disabled={saving}
          onClick={() => save(row.suggestedPriceCents!)}
          aria-label={t("Accepter {price} pour {name}", { price: formatMoney(row.suggestedPriceCents), name: row.name })}
          title={t("Accepter le prix suggéré")}
          className="flex size-7 items-center justify-center rounded-md border bg-card text-foreground shadow-xs outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/30"
        >
          {saving ? <Spinner className="size-3.5" /> : <Check className="size-3.5" strokeWidth={2.5} />}
        </button>
      )}
    </span>
  );
}

const FILTERS: Filter[] = ["ALL", "TO_PRICE", "READY", "LISTED", "DRAFT"];

interface Filters { setId: string; location: string; condition: string; price: string }
const NO_FILTERS: Filters = { setId: "", location: "", condition: "", price: "" };
/** Fourchettes de prix : prix fixé, sinon prix suggéré. Bornes pensées en euros, lues à l'échelle de la devise du compte. */
const PRICE_RANGES: { value: string; min?: number; max?: number }[] = [
  { value: "lt1", max: 100 },
  { value: "1-10", min: 100, max: 1000 },
  { value: "10-50", min: 1000, max: 5000 },
  { value: "50-200", min: 5000, max: 20000 },
  { value: "gte200", min: 20000 },
];
const priceRange = (value: string) => {
  const range = PRICE_RANGES.find((r) => r.value === value);
  return range && { min: scaledAmount(range.min), max: scaledAmount(range.max) };
};

const SORTS: { value: Sort; label: string }[] = [
  { value: "recent", label: "Plus récentes" },
  { value: "value", label: "Plus chères" },
  { value: "name", label: "Nom" },
];

/** Un filtre du panneau : libellé au-dessus, liste déroulante pleine largeur. */
function FilterSelect({ label, value, all, options, onChange }: {
  label: string; value: string; all: string; options: { value: string; label: string; count?: number }[]; onChange: (value: string) => void;
}) {
  return (
    <label className="grid gap-1.5">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      <Select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} className={cn("h-9 w-full text-sm md:h-9", value && "border-primary/50 font-medium")}>
        <option value="">{all}</option>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}{o.count !== undefined ? ` (${formatNumber(o.count)})` : ""}</option>)}
      </Select>
    </label>
  );
}

/** Les filtres posés, pour les puces sous la recherche : ce qu'ils filtrent et la valeur lisible. */
function activeFilters(filters: Filters, facets: StockFacets): { key: keyof Filters; label: string; value: string }[] {
  const out: { key: keyof Filters; label: string; value: string }[] = [];
  if (filters.setId) out.push({ key: "setId", label: t("Série"), value: facets.sets.find((x) => x.id === filters.setId)?.name ?? filters.setId });
  if (filters.location) out.push({ key: "location", label: t("Boîte"), value: filters.location });
  if (filters.condition) out.push({ key: "condition", label: t("État"), value: conditionName(filters.condition) });
  if (filters.price) {
    const range = priceRange(filters.price);
    out.push({ key: "price", label: t("Prix"), value: range ? moneyRange(range.min, range.max) : filters.price });
  }
  return out;
}

/**
 * Filtres regroupés derrière un seul bouton : la barre reste lisible, le nombre de filtres posés s'affiche sur le bouton.
 * Sur téléphone, le tri y est aussi.
 */
function FiltersPopover({ facets, filters, onChange, onClear, sort, onSort, desktop }: {
  facets: StockFacets | null; filters: Filters; onChange: (key: keyof Filters, value: string) => void; onClear: () => void; sort: Sort; onSort: (sort: Sort) => void;
  desktop: boolean;
}) {
  const [open, setOpen] = useState(false);
  const active = Object.values(filters).filter(Boolean).length;
  const trigger = (
    <Button variant="outline" className="h-9 shrink-0 px-3" onClick={desktop ? undefined : () => setOpen(true)}
      aria-label={active > 0 ? tn(active, "Filtres, {n} actif", "Filtres, {n} actifs") : t("Filtres")} data-testid="stock-filters-button">
      <SlidersHorizontal />
      <span className="hidden sm:inline">{t("Filtres")}</span>
      {active > 0 && <span className="tabular flex size-5 items-center justify-center rounded-full bg-primary text-[11px] font-semibold text-primary-foreground">{active}</span>}
    </Button>
  );
  const fields = (close: ReactNode) => (
    <>
      {!desktop && (
        <label className="grid gap-1.5">
          <span className="text-xs font-medium text-muted-foreground">{t("Trier par")}</span>
          <Select value={sort} onChange={(e) => onSort(e.target.value as Sort)} className="h-10 w-full text-sm md:h-10">
            {SORTS.map((o) => <option key={o.value} value={o.value}>{t(o.label)}</option>)}
          </Select>
        </label>
      )}
      {facets && (
        <>
          <FilterSelect label={t("Série")} value={filters.setId} onChange={(v) => onChange("setId", v)} all={t("Toutes les séries")}
            options={facets.sets.map((x) => ({ value: x.id, label: x.name, count: x.cards }))} />
          <FilterSelect label={t("Boîte")} value={filters.location} onChange={(v) => onChange("location", v)} all={t("Toutes les boîtes")}
            options={facets.locations.map((l) => ({ value: l.code, label: l.code, count: l.cards }))} />
          <FilterSelect label={t("État")} value={filters.condition} onChange={(v) => onChange("condition", v)} all={t("Tous les états")}
            options={facets.conditions.map((c) => ({ value: c.code, label: conditionLabel(c.code), count: c.cards }))} />
        </>
      )}
      <FilterSelect label={t("Prix")} value={filters.price} onChange={(v) => onChange("price", v)} all={t("Tous les prix")}
        options={PRICE_RANGES.map((r) => ({ value: r.value, label: moneyRange(scaledAmount(r.min), scaledAmount(r.max)) }))} />
      <div className="flex items-center justify-between gap-2 border-t pt-3">
        <Button variant="ghost" size={desktop ? "sm" : "default"} onClick={onClear} disabled={active === 0}>{t("Effacer")}</Button>
        {close}
      </div>
    </>
  );

  // Sur téléphone, un tiroir depuis le bas : des champs pleine largeur, atteignables au pouce.
  if (!desktop) {
    return (
      <>
        {trigger}
        {open && (
          <Modal title={t("Filtres du stock")} onClose={() => setOpen(false)}>
            <div className="grid gap-4">{fields(<Button onClick={() => setOpen(false)}>{t("Voir les cartes")}</Button>)}</div>
          </Modal>
        )}
      </>
    );
  }
  return (
    <Popover.Root>
      <Popover.Trigger asChild>{trigger}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={6}
          collisionPadding={16}
          className="z-50 grid w-[min(20rem,calc(100vw-2rem))] gap-3 rounded-xl border bg-popover p-4 text-popover-foreground shadow-lg outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95"
          aria-label={t("Filtres du stock")}
        >
          {fields(<Popover.Close asChild><Button size="sm">{t("Voir les cartes")}</Button></Popover.Close>)}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/**
 * Actions sur les cartes cochées, dans une barre fixée en bas : ce qu'elles permettent dépend de leur état
 * (prix suggéré à accepter, brouillons à valider). Sur téléphone, les actions se replient dans un menu.
 */
function SelectionBar({ rows, busy, onClear, onBulk, onMove, onPlan, onLot }: {
  rows: StockRow[];
  busy: boolean;
  onClear: () => void;
  onBulk: (action: "ACCEPT_PRICE" | "ACTIVATE") => void;
  onMove: () => void;
  onPlan: () => void;
  onLot: () => void;
}) {
  const toPrice = rows.filter((r) => r.targetPriceCents === null && r.suggestedPriceCents !== null).length;
  const drafts = rows.filter((r) => r.draft > 0).length;
  const actions: { key: string; label: string; icon: ReactNode; onSelect: () => void; primary?: boolean }[] = [
    ...(toPrice > 0 ? [{ key: "price", label: t("Accepter les prix ({n})", { n: formatNumber(toPrice) }), icon: <Check />, onSelect: () => onBulk("ACCEPT_PRICE") }] : []),
    ...(drafts > 0 ? [{ key: "activate", label: t("Valider les brouillons ({n})", { n: formatNumber(drafts) }), icon: <BadgeCheck />, onSelect: () => onBulk("ACTIVATE") }] : []),
    { key: "move", label: t("Déplacer"), icon: <MoveRight />, onSelect: onMove },
    ...(rows.filter((r) => r.available > 0).length >= 2 ? [{ key: "lot", label: t("Créer un lot"), icon: <Package />, onSelect: onLot }] : []),
    { key: "csv", label: t("Exporter"), icon: <Download />, onSelect: () => exportStockCsv(rows) },
    { key: "plan", label: t("Mettre en ligne"), icon: <CalendarClock />, onSelect: onPlan, primary: true },
  ];
  const n = rows.length;
  return (
    <ActionBar message={<span className="flex flex-wrap items-center gap-x-3"><strong className="font-semibold text-foreground">{tn(n, "{n} carte sélectionnée", "{n} cartes sélectionnées")}</strong>
      <button type="button" onClick={onClear} className="text-xs underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:underline">{t("Désélectionner")}</button></span>}
    >
      {busy && <Spinner />}
      <span className="hidden items-center gap-2 md:flex" data-testid="selection-actions">
        {actions.map((a) => (
          <Button key={a.key} size="sm" variant={a.primary ? "default" : "outline"} disabled={busy} onClick={a.onSelect}>{a.icon} {a.label}</Button>
        ))}
      </span>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <Button size="sm" disabled={busy} className="md:hidden">{t("Actions")} <ChevronUp /></Button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content side="top" align="end" sideOffset={8} className="z-50 w-60 rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg outline-none">
            {actions.map((a) => (
              <DropdownMenu.Item key={a.key} onSelect={a.onSelect} className="flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-sm outline-none data-[highlighted]:bg-accent [&_svg]:size-4 [&_svg]:text-muted-foreground">
                {a.icon} {a.label}
              </DropdownMenu.Item>
            ))}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </ActionBar>
  );
}

export default function StockPage() {
  return (
    <Suspense>
      <StockSections />
    </Suspense>
  );
}

/** Le stock en quatre rubriques : les cartes, leurs positions physiques, les fournitures d'expédition, et le journal des mouvements. */
function StockSections() {
  const params = useSearchParams();
  const category = stockCategory(params.get("section"));
  const [toReorder, setToReorder] = useState(0);
  useEffect(() => {
    api.supplies().then((d) => setToReorder(d.toReorder)).catch(() => undefined);
  }, [category]);
  const tabs = <StockTabs current={category} badges={{ supplies: toReorder }} />;
  if (category === "supplies") {
    return (
      <Page className="gap-4">
        <SuppliesView header={(meta, actions, badge) => (
          <>
            <PageHeader title={t("Stock")} meta={meta} actions={actions} />
            <StockTabs current="supplies" badges={{ supplies: badge }} />
          </>
        )} />
      </Page>
    );
  }
  if (category === "positions") {
    // Le lien « Voir le contenu » d'un emplacement arrive ici filtré (« ?location=BOX-03 ») : un autre emplacement
    // demandé repart d'un filtre neuf.
    const location = params.get("location") ?? "";
    return (
      <Page className="gap-4">
        <StockPositions key={location} initialLocation={location} header={(meta) => (
          <>
            <PageHeader title={t("Stock")} meta={meta} description={t("Chaque ligne est une position physique : une carte (ou un lot) à un emplacement.")} />
            {tabs}
          </>
        )} />
      </Page>
    );
  }
  if (category === "movements") {
    return (
      <Page className="gap-4">
        <PageHeader title={t("Stock")} description={t("Tout ce qui entre, sort, est corrigé ou déplacé, cartes et fournitures.")} />
        {tabs}
        <MovementsView initialCategory={params.get("category") === "SUPPLY" ? "SUPPLY" : undefined} />
      </Page>
    );
  }
  return <Stock tabs={tabs} />;
}

function Stock({ tabs }: { tabs: ReactNode }) {
  // L'accueil renvoie ici avec un filtre déjà posé (« ?status=TO_PRICE »).
  const params = useSearchParams();
  const requested = params.get("status") as Filter | null;
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>(requested && FILTERS.includes(requested) ? requested : "ALL");
  const [sort, setSort] = useState<Sort>("recent");
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [facets, setFacets] = useCachedState<StockFacets>("stock:facets");
  const [page, setPage] = useState(1);
  const [data, setData] = useCachedState<StockPage>(`stock:${JSON.stringify([query.trim(), filter, sort, page, filters])}`, { keepPrevious: true });
  const [error, setError] = useState<string | null>(null);
  // La fiche d'une carte renvoie ici sur une offre précise (« ?offer=… ») : son panneau s'ouvre d'emblée.
  const [selected, setSelected] = useState<string | null>(params.get("offer"));
  const [version, setVersion] = useState(0);
  const [channels, setChannels] = useState<ChannelState[]>([]);
  const [accepting, setAccepting] = useState(false);
  // La sélection garde les lignes elles-mêmes : les actions groupées en ont besoin, même d'une page à l'autre.
  const [checked, setChecked] = useState<Map<string, StockRow>>(new Map());
  const [lotting, setLotting] = useState(false);
  const { account } = useAccount();
  const [scheduled, setScheduled] = useState(0);
  const [planning, setPlanning] = useState(false);
  const [moving, setMoving] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const desktop = useIsDesktop();

  // Seule la réponse à la dernière demande compte : filtres et frappes rapides envoient plusieurs requêtes, et une
  // réponse plus lente ne doit pas remplacer celle de la demande suivante.
  const latest = useRef(0);
  const load = useCallback(() => {
    const request = ++latest.current;
    const price = priceRange(filters.price);
    api.stock({
      q: query.trim() || undefined, status: filter, sort, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE,
      setId: filters.setId || undefined, location: filters.location || undefined, condition: filters.condition || undefined,
      minCents: price?.min, maxCents: price?.max,
    })
      .then((d) => {
        if (request !== latest.current) return;
        setData(d);
        setError(null);
      })
      .catch((e: Error) => request === latest.current && setError(e.message));
  }, [query, filter, sort, page, filters]);
  useEffect(() => {
    const timer = setTimeout(load, query ? 200 : 0);
    return () => clearTimeout(timer);
  }, [load, query]);
  useEffect(() => {
    api.channels().then((r) => setChannels(r.channels.filter((c) => c.mode !== "OFF"))).catch(() => setChannels([]));
  }, []);

  // Les valeurs des filtres suivent le stock : rechargées à chaque changement (entrée, vente, correction).
  useEffect(() => {
    api.stockFacets().then(setFacets).catch(() => setFacets(null));
  }, [version]);

  const loadSchedule = useCallback(() => {
    api.schedule().then((r) => setScheduled(r.pending)).catch(() => setScheduled(0));
  }, []);
  useEffect(loadSchedule, [loadSchedule]);

  const changed = useCallback(() => {
    load();
    loadSchedule();
    setVersion((v) => v + 1);
  }, [load, loadSchedule]);

  const toggle = (row: StockRow) => setChecked((current) => {
    const next = new Map(current);
    if (!next.delete(row.offerId)) next.set(row.offerId, row);
    return next;
  });
  const pageIds = (data?.items ?? []).map((r) => r.offerId);
  const allChecked = pageIds.length > 0 && pageIds.every((id) => checked.has(id));

  const suggested = (data?.items ?? []).filter((r) => r.targetPriceCents === null && r.suggestedPriceCents !== null);
  async function acceptAll() {
    setAccepting(true);
    let done = 0;
    try {
      for (const row of suggested) {
        await api.setOfferPrice(row.offerId, { targetPriceCents: row.suggestedPriceCents! });
        done++;
      }
      toast.success(tn(done, "{n} prix accepté", "{n} prix acceptés"));
    } catch (e) {
      toast.error(stockMessage(e));
    } finally {
      setAccepting(false);
      changed();
    }
  }

  /** Flèches haut et bas : passer d'une carte à l'autre sans quitter le clavier. */
  function onRowKey(e: KeyboardEvent<HTMLTableRowElement>, index: number) {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      setSelected(data!.items[index]!.offerId);
    }
    const next = e.key === "ArrowDown" ? index + 1 : e.key === "ArrowUp" ? index - 1 : null;
    if (next === null || !data?.items[next]) return;
    e.preventDefault();
    (e.currentTarget.parentElement?.children[next] as HTMLElement | undefined)?.focus();
    if (selected) setSelected(data.items[next].offerId);
  }

  const filtered = Object.values(filters).some(Boolean);
  const clearFilters = () => {
    setFilters(NO_FILTERS);
    setPage(1);
  };
  async function bulk(action: "ACCEPT_PRICE" | "ACTIVATE" | "MOVE", locationCode?: string) {
    const offerIds = [...checked.keys()];
    setBulkBusy(true);
    try {
      const { affected } = await api.stockBulk(action === "MOVE" ? { action, offerIds, locationCode: locationCode! } : { action, offerIds });
      toast.success(
        action === "ACCEPT_PRICE" ? tn(affected, "{n} prix accepté", "{n} prix acceptés")
          : action === "ACTIVATE" ? tn(affected, "{n} exemplaire validé", "{n} exemplaires validés")
          : affected === 0 ? t("Déjà rangées dans {code}", { code: locationCode! })
          : tn(affected, "{n} position déplacée dans {code}", "{n} positions déplacées dans {code}", { code: locationCode! }),
      );
      setChecked(new Map());
    } catch (e) {
      toast.error(stockMessage(e));
    } finally {
      setBulkBusy(false);
      changed();
    }
  }
  const empty = data && data.counts.ALL === 0 && !query && !filtered;
  const setFilterValue = (key: keyof Filters, value: string) => {
    setFilters((current) => ({ ...current, [key]: value }));
    setPage(1);
  };
  const closeCard = useCallback(() => setSelected(null), []);
  const inspector = selected && (
    <StockCard key={selected} layout="panel" offerId={selected} version={version} channels={channels} account={account} onChanged={changed} onMissing={closeCard} onClose={closeCard} />
  );

  return (
    <Page className="gap-4">
      <PageHeader
        title={t("Stock")}
        meta={data && data.counts.ALL > 0 && (
          <span className="tabular" data-testid="stock-totals">
            {tn(data.totals.cards, "{n} carte", "{n} cartes")} · {formatMoney(data.totals.valueCents)}
          </span>
        )}
        actions={<>
          <Button asChild variant="outline">
            <Link href="/listings">
              <CalendarClock /> {t("Mises en ligne")}
              {scheduled > 0 && <span className="tabular rounded-full bg-muted px-1.5 text-[11px] font-semibold text-muted-foreground">{scheduled}</span>}
            </Link>
          </Button>
          <AddMenu />
        </>}
      />
      {tabs}

      {error && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive-soft px-3 py-2 text-sm text-destructive">{error}</p>}

      {empty ? (
        <div className="grid justify-items-center gap-4 rounded-lg border border-dashed px-6 py-16 text-center">
          <div className="grid gap-1">
            <p className="text-base font-semibold">{t("Ton stock est vide")}</p>
            <p className="max-w-sm text-sm text-muted-foreground">{t("Fais entrer tes cartes : elles sont identifiées, estimées, puis prêtes à vendre.")}</p>
          </div>
          <div className="flex flex-wrap justify-center gap-2">
            <Button asChild><Link href="/scanner/batch"><Images /> {t("Importer un lot d'images")}</Link></Button>
            <Button asChild variant="outline"><Link href="/add"><ScanLine /> {t("Ajouter une carte")}</Link></Button>
          </div>
        </div>
      ) : (
        <>
          <div className="grid gap-3">
            <div>
              <SegmentedTabs
                label={t("Statut")}
                value={filter}
                onChange={(next) => {
                  setFilter(next);
                  setPage(1);
                }}
                tabs={[
                  { value: "ALL", label: t("Tout"), count: data?.counts.ALL },
                  { value: "TO_PRICE", label: t("À tarifer"), count: data?.counts.TO_PRICE },
                  { value: "READY", label: t("Prêtes"), count: data?.counts.READY },
                  { value: "LISTED", label: t("En ligne"), count: data?.counts.LISTED },
                  { value: "DRAFT", label: t("Brouillons"), count: data?.counts.DRAFT },
                ]}
              />
            </div>

            <div className="flex items-center gap-2" role="search">
              <div className="relative min-w-0 flex-1 sm:max-w-md">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setPage(1);
                  }}
                  placeholder={t("Nom, série, numéro ou référence")}
                  aria-label={t("Rechercher dans le stock")}
                  className="h-9 w-full rounded-md border border-input bg-card pr-3 pl-8 text-sm outline-none placeholder:text-muted-foreground/70 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/15"
                />
              </div>
              <FiltersPopover facets={facets} filters={filters} onChange={setFilterValue} onClear={clearFilters} sort={sort} onSort={setSort} desktop={desktop} />
              <Select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label={t("Trier")} className="hidden h-9 w-auto text-sm lg:ml-auto lg:block md:h-9">
                {SORTS.map((o) => <option key={o.value} value={o.value}>{t(o.label)}</option>)}
              </Select>
            </div>

            {filtered && facets && (
              <div className="flex flex-wrap items-center gap-1.5" data-testid="stock-filters" aria-label={t("Filtres actifs")}>
                {activeFilters(filters, facets).map((f) => (
                  <span key={f.key} className="inline-flex h-7 items-center gap-1 rounded-full border bg-accent pr-1 pl-2.5 text-xs font-medium">
                    <span className="text-muted-foreground">{t("{label} :", { label: f.label })}</span> {f.value}
                    <button type="button" onClick={() => setFilterValue(f.key, "")} aria-label={t("Retirer le filtre {label}", { label: f.label })} className="flex size-5 items-center justify-center rounded-full text-muted-foreground outline-none hover:bg-background hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40">
                      <X className="size-3" />
                    </button>
                  </span>
                ))}
                <button type="button" onClick={clearFilters} className="px-1.5 text-xs font-medium text-muted-foreground underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:underline">
                  {t("Tout effacer")}
                </button>
              </div>
            )}
          </div>

          {suggested.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border bg-card px-3 py-2 text-sm">
              <Check className="size-4 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1 text-muted-foreground">
                {tn(suggested.length, "{n} carte a un prix suggéré à valider sur cette page.", "{n} cartes ont un prix suggéré à valider sur cette page.")}
              </span>
              <Button variant="outline" size="sm" onClick={acceptAll} disabled={accepting}>
                {accepting ? <Spinner /> : <Check />} {t("Accepter les {n} prix suggérés", { n: formatNumber(suggested.length) })}
              </Button>
            </div>
          )}

          <div className={cn("grid items-start gap-4", selected && desktop && "lg:grid-cols-[minmax(0,1fr)_25rem]")}>
            <div className="overflow-hidden rounded-lg border bg-card">
              <table className="w-full border-collapse text-left text-sm">
                <thead className="border-b bg-muted/50 text-xs text-muted-foreground">
                  <tr>
                    <th className="h-9 w-9 pl-3">
                      <input
                        type="checkbox"
                        checked={allChecked}
                        aria-label={t("Sélectionner toutes les cartes de la page")}
                        onChange={() => setChecked((current) => {
                          const next = new Map(current);
                          for (const row of data?.items ?? []) if (allChecked) next.delete(row.offerId); else next.set(row.offerId, row);
                          return next;
                        })}
                        className="size-4 cursor-pointer accent-foreground"
                      />
                    </th>
                    <th className="h-9 px-3 font-medium">{t("Carte")}</th>
                    <th className="hidden px-3 font-medium sm:table-cell">{t("Extension")}</th>
                    <th className="hidden px-3 font-medium sm:table-cell">{t("État")}</th>
                    <th className="px-3 text-right font-medium">{t("Qté")}</th>
                    <th className="hidden px-3 font-medium md:table-cell">{t("Emplacement")}</th>
                    <th className={cn("hidden px-3 text-right font-medium", selected ? "2xl:table-cell" : "lg:table-cell")} title={t("Prix estimé d'après les ventes réussies, toutes langues et tous états confondus")}>{t("Cote ventes")}</th>
                    <th className="px-3 text-right font-medium">{t("Prix")}</th>
                    <th className="hidden px-3 font-medium sm:table-cell">{t("Statut")}</th>
                  </tr>
                </thead>
                <tbody>
                  {data?.items.map((row, index) => (
                    <tr
                      key={row.offerId}
                      tabIndex={0}
                      aria-selected={row.offerId === selected}
                      data-testid={`stock-${row.offerSku}`}
                      onClick={() => setSelected(row.offerId)}
                      onKeyDown={(e) => onRowKey(e, index)}
                      className={cn(
                        "cursor-pointer border-b outline-none transition-colors last:border-b-0 hover:bg-accent/50 focus-visible:bg-accent/70",
                        row.offerId === selected && "bg-accent/70 hover:bg-accent/70",
                      )}
                    >
                      <td className="w-9 pl-3" onClick={(e) => e.stopPropagation()}>
                        <input type="checkbox" checked={checked.has(row.offerId)} onChange={() => toggle(row)} aria-label={t("Sélectionner {name} {condition}", { name: row.name, condition: conditionCode(row.condition) })} className="size-4 cursor-pointer accent-foreground" />
                      </td>
                      <td className="px-3 py-1.5">
                        <span className="flex items-center gap-3">
                          {row.photoUrl
                            ? <img src={row.photoUrl} alt="" loading="lazy" className="aspect-[63/88] w-8 shrink-0 rounded-[3px] bg-muted object-cover ring-1 ring-border" />
                            : <CardThumb imageUrl={row.imageUrl} size="sm" className="w-8 rounded-[3px]" />}
                          <span className="grid min-w-0">
                            <span className="truncate font-medium">{row.name}</span>
                            <span className="truncate text-xs text-muted-foreground"><span className="sm:hidden">{conditionCode(row.condition)} · {row.setCode} · </span>{stockSubtitle(row)}</span>
                          </span>
                        </span>
                      </td>
                      <td className="hidden px-3 sm:table-cell" title={row.setName ?? undefined}><Code className="text-xs font-medium" data-testid="stock-set-code">{row.setCode}</Code></td>
                      <td className="hidden px-3 font-mono text-xs sm:table-cell">{conditionCode(row.condition)}</td>
                      <td className="tabular px-3 text-right whitespace-nowrap">
                        {row.onHand}
                        {row.reserved > 0 && <span className="block text-[11px] leading-tight text-muted-foreground" title={tn(row.reserved, "{n} réservée par une vente", "{n} réservées par une vente")}>{t("{n} rés.", { n: formatNumber(row.reserved) })}</span>}
                      </td>
                      <td className="hidden px-3 md:table-cell">
                        <Code className="text-xs">{row.locations[0]}</Code>
                        {row.locations.length > 1 && <span className="text-xs text-muted-foreground"> +{row.locations.length - 1}</span>}
                      </td>
                      <td className={cn("tabular hidden px-3 text-right text-muted-foreground", selected ? "2xl:table-cell" : "lg:table-cell")} title={row.reference ? (row.sales
                        ? t("Ventes réussies {source} ({confidence}), relevées {age}", { source: sourceNote(row.reference), confidence: t(CONFIDENCE_LABEL[row.sales.confidence]), age: age(row.reference.observedAt) })
                        : t("Aucune vente récente : {quote} des annonces {source}, relevée {age}", { source: sourceNote(row.reference), quote: quoteLabel(row.reference.quoteType).toLowerCase(), age: age(row.reference.observedAt) })) : undefined}>
                        {row.reference ? `${row.sales ? "" : "≈ "}${formatMoney(row.reference.amountCents)}` : "—"}
                      </td>
                      <td className="px-3 text-right" onClick={(e) => e.stopPropagation()}>
                        <PriceCell row={row} onSaved={changed} />
                      </td>
                      <td className="hidden px-3 sm:table-cell"><StatusMark status={row.status} plannedOn={row.planned?.plannedOn} /></td>
                    </tr>
                  ))}
                </tbody>
                {!data && <StockRowsSkeleton wideSales={!selected} />}
              </table>
              {data && data.items.length === 0 && <p className="px-4 py-10 text-center text-sm text-muted-foreground">{t("Aucune carte ne correspond.")}</p>}
            </div>
            {desktop ? inspector : selected && <Modal title={t("Carte")} onClose={() => setSelected(null)}>{inspector}</Modal>}
          </div>
          {data && <Pagination page={page} pageCount={Math.ceil(data.total / PAGE_SIZE)} onChange={setPage} />}
        </>
      )}

      {checked.size > 0 && (
        <SelectionBar
          rows={[...checked.values()]}
          busy={bulkBusy}
          onClear={() => setChecked(new Map())}
          onBulk={bulk}
          onMove={() => setMoving(true)}
          onLot={() => setLotting(true)}
          onPlan={() => {
            if (channels.length > 0) setPlanning(true);
            else toast.error(t("Aucun canal de vente actif"), { description: t("Active eBay ou CardTrader, en simulation ou en réel, dans Réglages › Canaux de vente.") });
          }}
        />
      )}
      {moving && (
        <LocationPicker value="" onClose={() => setMoving(false)} onPick={(code) => {
          setMoving(false);
          void bulk("MOVE", code);
        }} />
      )}
      {lotting && (
        <CreateLotModal
          rows={[...checked.values()]}
          onClose={() => setLotting(false)}
          onCreated={() => {
            setLotting(false);
            setChecked(new Map());
            changed();
          }}
        />
      )}
      {planning && data && (
        <PlanModal
          channels={channels}
          selected={[...checked.keys()]}
          readyCount={data.counts.READY}
          onClose={() => setPlanning(false)}
          onPlanned={() => {
            setPlanning(false);
            setChecked(new Map());
            changed();
          }}
        />
      )}
    </Page>
  );
}

function useIsDesktop() {
  const [desktop, setDesktop] = useState(true);
  useEffect(() => {
    const media = window.matchMedia("(min-width: 1024px)");
    const update = () => setDesktop(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return desktop;
}

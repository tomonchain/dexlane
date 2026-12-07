"use client";

import { BadgeCheck, CalendarClock, ChevronDown, Copy, Maximize2, Megaphone, RefreshCw, ShoppingCart, Wand2, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { CardThumb } from "@/components/card-chooser";
import { OfferPhotos } from "@/components/offer-photos";
import { PhotoStack, PhotoViewer, type ViewerPhoto } from "@/components/photo-viewer";
import { PriceHistory } from "@/components/price-history";
import { SalesBasis } from "@/components/sales-basis";
import { InspectorSkeleton, PageSkeleton } from "@/components/skeletons";
import { GradingEditor, SuggestionsPanel } from "@/components/stock-extras";
import { RecentMovements } from "@/components/stock-movements";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { BackLink, Code, PageHeader } from "@/components/ui/misc";
import { ApiError, api } from "@/lib/api";
import { useCachedState } from "@/lib/cache";
import { useCardImage } from "@/lib/card-image";
import { conditionCode } from "@/lib/conditions";
import { dayLabel, formatMoney, formatNumber, inCurrency, moneySymbol, parseMoney, variantLabel } from "@/lib/format";
import { t, tn } from "@/lib/i18n";
import { moneyInput, reasonLabel } from "@/lib/pricing";
import type { AccountSummary, ChannelState, ListingBlocker, StockDetail, StockRow, StockStatus } from "@/lib/types";
import { cn } from "@/lib/utils";
import { composeMissingVisuals } from "@/lib/visuals";

const STATUS: Record<StockStatus, { label: string; dot: string }> = {
  TO_PRICE: { label: "À tarifer", dot: "bg-brand" },
  READY: { label: "Prête", dot: "bg-foreground/35" },
  LISTED: { label: "En ligne", dot: "bg-success" },
  DRAFT: { label: "Brouillon", dot: "border border-muted-foreground/70" },
};
const BLOCKERS: Record<ListingBlocker, string> = { PRICE: "un prix", PHOTO: "une photo de l'exemplaire", VARIANT: "une variante confirmée" };
const ERRORS: Record<string, string> = {
  FLOOR_ABOVE_TARGET: "Ce prix est inférieur au plancher de l'offre.",
  CHANNEL_DISABLED: "Ce canal est désactivé.",
  LISTING_NOT_READY: "Il manque un prix, une photo ou une variante confirmée pour publier.",
  OFFER_NOT_SELLABLE: "Cette carte n'a plus de stock vendable.",
};

/** Message d'erreur d'une action du stock, dans la langue de l'interface. */
export const stockMessage = (e: unknown) => (e instanceof ApiError ? (ERRORS[e.code] ? t(ERRORS[e.code]!) : e.message) : (e as Error).message);
/** Série, numéro et variante d'une carte du stock. */
export const stockSubtitle = (r: StockRow) => `${r.setName ?? r.setId.toUpperCase()} · ${r.localNumber} · ${variantLabel(r)}`;

export function StatusMark({ status, plannedOn }: { status: StockStatus; plannedOn?: string | null }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[13px] whitespace-nowrap">
      <span className={cn("size-2 rounded-full", STATUS[status].dot)} aria-hidden />
      {plannedOn && status === "READY" ? t("Planifiée {day}", { day: dayLabel(plannedOn) }) : t(STATUS[status].label)}
    </span>
  );
}

/** Un bloc de la fiche : séparé d'un trait dans le panneau, une carte à part sur la page. */
function Section({ title, aside, boxed, children }: { title?: string; aside?: ReactNode; boxed: boolean; children: ReactNode }) {
  return (
    <section className={cn("grid gap-2.5 px-4 py-4", boxed ? "rounded-lg border bg-card" : "border-t")}>
      {title && (
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
          {aside}
        </div>
      )}
      {children}
    </section>
  );
}

/** Ce que la personne a ouvert ou refermé sur cet appareil : la fiche suivante s'ouvre de la même façon. */
const FOLD_KEY = "dexlane:stock-card:folds";
function savedFolds(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(FOLD_KEY) ?? "{}") as Record<string, boolean>;
  } catch {
    return {};
  }
}

/**
 * Un bloc repliable de la fiche (#284) : l'essentiel (prix, mise en ligne) reste ouvert au-dessus, le détail se déplie
 * à la demande. Fermé, il se résume en quelques mots (`summary`) ; son contenu n'est chargé qu'à l'ouverture.
 * `attention` : quelque chose y attend la personne (une photo manquante, une position à valider), il s'ouvre de lui-même.
 */
function Fold({ id, title, summary, boxed, openByDefault, attention = false, children }: {
  id: string;
  title: string;
  summary?: ReactNode;
  boxed: boolean;
  openByDefault: boolean;
  attention?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(() => attention || (savedFolds()[id] ?? openByDefault));
  useEffect(() => {
    if (attention) setOpen(true);
  }, [attention]);
  const toggle = () => {
    const next = !open;
    setOpen(next);
    try {
      localStorage.setItem(FOLD_KEY, JSON.stringify({ ...savedFolds(), [id]: next }));
    } catch {
      // Stockage indisponible (navigation privée) : le choix vaut pour cette fiche seulement.
    }
  };
  return (
    <section className={cn(boxed ? "rounded-lg border bg-card" : "border-t")} data-testid={`stock-fold-${id}`}>
      <h3>
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          className="flex w-full items-center gap-3 px-4 py-3 text-left outline-none transition-colors hover:bg-accent/50 focus-visible:bg-accent"
        >
          <span className="text-sm font-medium">{title}</span>
          {!open && summary && <span className="min-w-0 flex-1 truncate text-right text-[13px] text-muted-foreground">{summary}</span>}
          <ChevronDown className={cn("ml-auto size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", open && "rotate-180")} aria-hidden />
        </button>
      </h3>
      {open && <div className="grid gap-2.5 px-4 pb-4">{children}</div>}
    </section>
  );
}

function Figure({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="grid gap-0.5" title={hint}>
      <dt className="text-xs text-muted-foreground">{label}{hint && <span className="sr-only">{t(" : {hint}", { hint })}</span>}</dt>
      <dd className="tabular text-sm font-medium">{children}</dd>
    </div>
  );
}

/**
 * La fiche d'une carte du stock : tout ce qui sert à la vendre, au même endroit. L'essentiel d'abord (prix, mise en
 * ligne), le détail en blocs repliables (#284). Deux mises en page pour le même contenu : le panneau latéral du stock
 * (une feuille sur téléphone), et la page `/stock/[offerId]` (#279).
 */
export function StockCard({ offerId, version, channels, account, layout, onChanged, onMissing, onClose }: {
  offerId: string;
  version: number;
  channels: ChannelState[];
  account: AccountSummary | null;
  layout: "panel" | "page";
  onChanged: () => void;
  /** L'offre n'est pas (ou plus) en stock ; `seen` : la fiche venait d'être lue, une action l'a fait sortir du stock. */
  onMissing: (seen: boolean) => void;
  /** Panneau : la croix qui le ferme. */
  onClose?: () => void;
}) {
  const page = layout === "page";
  const [detail, setDetail] = useCachedState<StockDetail>(`stock:detail:${offerId}`);
  const [supplies, setSupplies] = useState(0);
  const [price, setPrice] = useState("");
  const [busy, setBusy] = useState(false);
  // Après une action, la fiche attend d'être relue : ses photos affichées peuvent ne plus exister (#78).
  const [reloading, setReloading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const loadedFor = useRef<string | null>(null);
  // Sleeve et top-loader : ce que coûte chaque carte vendue, en plus de son prix d'achat.
  useEffect(() => {
    // Fournitures par carte : d'après les prix du stock s'ils sont renseignés, sinon les frais d'envoi.
    api.shippingCosts().then((c) => setSupplies(c.stock ? c.stock.perCardCents : c.supplies.sleeveCents + c.supplies.toploaderCents)).catch(() => setSupplies(0));
  }, []);

  useEffect(() => {
    let cancelled = false;
    api.stockDetail(offerId)
      .then((d) => {
        if (cancelled) return;
        setDetail(d);
        setReloading(false);
        // Le champ suit le prix enregistré, sans écraser une saisie en cours sur la même carte.
        if (loadedFor.current !== `${offerId}:${d.targetPriceCents}`) setPrice(d.targetPriceCents === null ? "" : moneyInput(d.targetPriceCents));
        loadedFor.current = `${offerId}:${d.targetPriceCents}`;
      })
      .catch((e: ApiError) => {
        if (cancelled) return;
        setReloading(false);
        // Une adresse mal formée (400) ne mène à aucune carte, comme une offre sortie du stock (404).
        if (e.status === 404 || e.status === 400) onMissing(loadedFor.current !== null);
        else setError(e.message);
      });
    return () => {
      cancelled = true;
    };
  }, [offerId, version, onMissing]);

  async function run(action: () => Promise<string | void>) {
    setBusy(true);
    setError(null);
    try {
      const done = await action();
      if (done) toast.success(done);
    } catch (e) {
      setError(stockMessage(e));
    } finally {
      setReloading(true);
      setBusy(false);
      onChanged();
    }
  }

  // Avant tout retour anticipé : un hook s'appelle à chaque rendu.
  const catalogPicture = useCardImage(detail?.imageUrl ?? null, "high");
  const [viewing, setViewing] = useState<number | null>(null);
  if (!detail) {
    if (page) return error ? <Alert variant="destructive">{error}</Alert> : <PageSkeleton label={t("Chargement de la carte")} />;
    return error ? <aside className="rounded-lg border bg-card p-4 text-sm text-muted-foreground lg:sticky lg:top-6">{error}</aside> : <InspectorSkeleton />;
  }
  const d = detail;
  const cents = parseMoney(price);
  const dirty = cents !== null && cents !== d.targetPriceCents;
  const savePrice = (value: number) => run(async () => {
    await api.setOfferPrice(d.offerId, { targetPriceCents: value });
  });
  const copy = (text: string, done: string) => void navigator.clipboard?.writeText(text).then(() => toast.success(done));
  // Les vues de l'exemplaire : scans recto et verso, visuels d'annonce, puis l'image du catalogue.
  const frontScan = d.photos.find((p) => p.kind === "SCAN_FRONT");
  const backScan = d.photos.find((p) => p.kind === "SCAN_BACK");
  const visuals = d.photos.filter((p) => p.kind === "LISTING");
  const views: ViewerPhoto[] = [
    ...(frontScan ? [{ src: frontScan.url, label: t("Recto") }] : []),
    ...(backScan ? [{ src: backScan.url, label: t("Verso") }] : []),
    ...visuals.map((p, i) => ({ src: p.url, label: visuals.length > 1 ? t("Photo d'annonce {n}", { n: i + 1 }) : t("Photo d'annonce"), shape: "square" as const })),
    ...(catalogPicture.src ? [{ src: catalogPicture.src, label: t("Image du catalogue") }] : []),
  ];

  const picture = (
    <>
      {views.length > 0
        ? <PhotoStack front={views[0]!} back={frontScan && backScan ? views[1] : null} onOpen={setViewing} className={page ? "w-28 sm:w-36" : "w-24"} />
        : <CardThumb imageUrl={null} size="lg" />}
      {viewing !== null && <PhotoViewer photos={views} start={viewing} title={`${d.name} · ${conditionCode(d.condition)}`} onClose={() => setViewing(null)} />}
    </>
  );
  const identity = <p className="text-[13px] text-muted-foreground"><Code className="font-medium text-foreground/80">{d.setCode}</Code> · {stockSubtitle(d)} · {conditionCode(d.condition)}</p>;
  const figures = (
    <dl className={cn("grid gap-3", page ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-4 border-t px-4 py-3")}>
      <Figure label={t("En stock")}>{d.onHand}</Figure>
      <Figure label={t("Vendable")}>{d.available}</Figure>
      <Figure label={t("Coût")}>{formatMoney(d.averageCostCents)}</Figure>
      <Figure label={t("Marge")} hint={t("{formula}. L'affranchissement et l'enveloppe se comptent sur la vente, en face du port facturé.", {
        formula: supplies > 0 ? t("Prix − coût d'achat − fournitures par carte ({price})", { price: formatMoney(supplies) }) : t("Prix − coût d'achat"),
      })}>
        <span data-testid="stock-margin">{d.targetPriceCents === null ? "—" : formatMoney(d.targetPriceCents - d.averageCostCents - supplies)}</span>
      </Figure>
    </dl>
  );

  const pricing = (
    <Section title={t("Prix")} boxed={page}>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (cents !== null && dirty) void savePrice(cents);
        }}
      >
        <span className="relative min-w-0 flex-1">
          <input
            inputMode="decimal"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            placeholder={d.suggestedPriceCents === null ? t("Prix de vente") : moneyInput(d.suggestedPriceCents)}
            aria-label={inCurrency(t("Prix de vente"))}
            aria-invalid={price !== "" && cents === null}
            className="tabular h-10 w-full rounded-md border border-input bg-card pr-8 pl-3 text-base font-medium outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/15 aria-invalid:border-destructive"
          />
          <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-sm text-muted-foreground">{moneySymbol()}</span>
        </span>
        <Button type="submit" disabled={busy || !dirty}>{t("Enregistrer")}</Button>
      </form>
      <div className="flex items-end justify-between gap-3">
        <div className="grid gap-1 text-[13px] text-muted-foreground">
          <SalesBasis reference={d.reference} sales={d.sales} />
          {d.suggestedPriceCents !== null && d.suggestedPriceCents !== d.targetPriceCents && (
            <p>
              {t("Suggéré pour cet état :")} <span className="tabular font-medium text-foreground">{formatMoney(d.suggestedPriceCents)}</span>{" "}
              <button type="button" disabled={busy} onClick={() => savePrice(d.suggestedPriceCents!)} className="font-medium text-foreground underline underline-offset-2 outline-none hover:no-underline focus-visible:ring-2 focus-visible:ring-ring/40">
                {t("Accepter")}
              </button>
            </p>
          )}
          {d.priceReasons.map((r) => <p key={r} className="text-warning">{reasonLabel(r)}</p>)}
        </div>
      </div>
    </Section>
  );

  const history = (
    <Fold id="history" title={t("Évolution du prix")} boxed={page} openByDefault={page}>
      <PriceHistory variantId={d.variantId} title={null} />
    </Fold>
  );

  const grading = (
    <Fold id="grading" title={t("Gradation")} boxed={page} openByDefault={false} summary={d.grader && d.grade ? `${d.grader} ${d.grade}` : t("Non gradée")}>
      <GradingEditor detail={d} onSaved={(next) => { setDetail(next); onChanged(); }} />
    </Fold>
  );

  // Ce que l'annonce montrera : ses photos composées, à défaut les scans de l'exemplaire.
  const listingPhotos = visuals.length || d.photos.filter((p) => p.kind === "SCAN_FRONT" || p.kind === "SCAN_BACK").length;
  const listing = (
    <Fold
      id="listing" title={t("Annonce et photos")} boxed={page} openByDefault={page} attention={d.missing.includes("PHOTO")}
      summary={d.missing.includes("PHOTO") ? <span className="text-warning">{t("Photo manquante")}</span> : tn(listingPhotos, "{n} photo", "{n} photos")}
    >
      <div className="flex items-start gap-2">
        <p className="flex-1 text-sm leading-snug [overflow-wrap:anywhere]" data-testid="stock-listing-title">{d.text.title}</p>
        <Button variant="ghost" size="icon-sm" onClick={() => copy(d.text.title, t("Titre copié"))} aria-label={t("Copier le titre")}><Copy /></Button>
      </div>
      <SuggestionsPanel detail={d} account={account} onChanged={(next) => { if (next) setDetail(next); onChanged(); }} />
      <details className="text-[13px]">
        <summary className="cursor-pointer text-muted-foreground outline-none select-none hover:text-foreground focus-visible:underline">{t("Description")}</summary>
        <div className="mt-2 flex items-start gap-2">
          <p className="flex-1 whitespace-pre-wrap">{d.text.description}</p>
          <Button variant="ghost" size="icon-sm" onClick={() => copy(d.text.description, t("Description copiée"))} aria-label={t("Copier la description")}><Copy /></Button>
        </div>
      </details>
      <OfferPhotos offerId={d.offerId} photos={d.photos} disabled={busy || reloading} run={(action) => void run(action)} onOpen={(photo) => setViewing(Math.max(0, views.findIndex((v) => v.src === photo.url)))} />
      {d.photos.some((p) => p.kind === "SCAN_FRONT" || p.kind === "SCAN_BACK") && (
        <Button
          variant="outline" size="sm" className="justify-self-start" disabled={busy}
          onClick={() => run(async () => {
            const n = await composeMissingVisuals([d.offerId], undefined, { force: true, all: true });
            return tn(n, "{n} photo d'annonce composée", "{n} photos d'annonce composées");
          })}
        >
          <Wand2 /> {d.photos.some((p) => p.kind === "LISTING") ? t("Recomposer les photos d'annonce") : t("Composer les photos d'annonce")}
        </Button>
      )}
      <Link href="/settings/listing" className="justify-self-start text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground">{t("Modèle d'annonce et style des photos")}</Link>
    </Fold>
  );

  // Mise en ligne : ce qui manque pour publier, la date prévue, puis chaque canal avec son action. Juste sous le prix,
  // sans avoir à défiler (#284).
  const publication = (
    <Section title={t("Mise en ligne")} boxed={page}>
      {d.missing.length > 0 && <p className="text-[13px] text-warning" data-testid="stock-missing">{t("Pour publier, il manque {list}.", { list: d.missing.map((m) => t(BLOCKERS[m])).join(t(" et ")) })}</p>}
      {d.missing.includes("VARIANT") && (
        // Série récente : le catalogue ne connaît pas encore ses finitions ; le vendeur confirme, carte en main (#164).
        <div className="grid gap-2 rounded-lg bg-warning-soft px-3 py-2.5 text-[13px]" data-testid="confirm-variant">
          <p>{t("Série récente : le catalogue ne connaît pas encore toutes ses variantes. Vérifie sur ta carte qu'il s'agit bien de : {variant}.", { variant: variantLabel(d) })}</p>
          <Button size="sm" variant="outline" className="justify-self-start" disabled={busy}
            onClick={() => run(async () => { await api.confirmVariant(d.offerId); return t("Variante confirmée"); })}>
            <BadgeCheck /> {t("C'est bien cette variante")}
          </Button>
        </div>
      )}
      {d.planned && (
        <p className="flex items-center gap-2 text-[13px]">
          <CalendarClock className="size-3.5 text-muted-foreground" aria-hidden />
          <span className="flex-1">{t("Mise en ligne prévue {day}", { day: dayLabel(d.planned.plannedOn) })}</span>
          <button type="button" disabled={busy} onClick={() => run(async () => { await api.cancelPublications({ offerId: d.offerId }); return t("Mise en ligne annulée"); })} className="font-medium underline underline-offset-2 outline-none hover:no-underline focus-visible:ring-2 focus-visible:ring-ring/40">
            {t("Annuler")}
          </button>
        </p>
      )}
      {channels.map((channel) => {
        const listed = d.listings.find((l) => l.channel === channel.id);
        return (
          <div key={channel.id} className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2" data-testid={`stock-channel-${channel.id}`}>
            <span className="text-sm font-medium">{channel.label}</span>
            {(listed ? listed.simulated : channel.mode === "SIMULATION") && <span className="text-xs text-muted-foreground">{t("simulation")}</span>}
            {listed ? (
              <>
                <span className="tabular text-xs text-muted-foreground">
                  {listed.status === "ACTIVE" ? t("en ligne") : listed.status === "PAUSED" ? t("en pause") : t("erreur")} · {listed.quantitySent} × {formatMoney(listed.priceCents)}
                </span>
                <span className="ml-auto flex gap-1">
                  {listed.simulated && listed.status === "ACTIVE" && (
                    <Button variant="ghost" size="icon-sm" disabled={busy} aria-label={t("Simuler un achat")} title={t("Simuler un achat")} onClick={() => run(async () => t("Commande {id} reçue", { id: (await api.simulateOrder(listed.id)).externalId }))}><ShoppingCart /></Button>
                  )}
                  {d.available > 0 && (
                    <Button variant="ghost" size="icon-sm" disabled={busy} aria-label={t("Mettre à jour l'annonce {channel}", { channel: channel.label })} title={t("Mettre à jour")} onClick={() => run(async () => { await api.publishListing(d.offerId, channel.id); return t("Annonce mise à jour"); })}><RefreshCw /></Button>
                  )}
                  <Button variant="ghost" size="icon-sm" disabled={busy} aria-label={t("Retirer l'annonce {channel}", { channel: channel.label })} title={t("Retirer")} onClick={() => run(async () => { await api.endListing(listed.id); return t("Annonce retirée"); })}><X /></Button>
                </span>
              </>
            ) : (
              <Button size="sm" className="ml-auto" disabled={busy || d.missing.length > 0 || d.available === 0} onClick={() => run(async () => { await composeMissingVisuals([d.offerId]); await api.publishListing(d.offerId, channel.id); return t("Publiée sur {channel}", { channel: channel.label }); })}>
                <Megaphone /> {t("Publier")}
              </Button>
            )}
          </div>
        );
      })}
      {channels.length === 0 && (
        <p className="text-[13px] text-muted-foreground">
          {t("Aucun canal de vente n'est actif.")}{" "}
          <Link href="/settings/channels" className="font-medium text-foreground underline underline-offset-2 hover:no-underline">{t("Activer un canal")}</Link>
        </p>
      )}
    </Section>
  );

  const locations = [...new Set(d.positions.map((p) => p.locationCode))];
  const positions = (
    <Fold
      id="positions" title={d.positions.length > 1 ? t("{n} positions", { n: formatNumber(d.positions.length) }) : t("Position")} boxed={page} openByDefault={page}
      attention={d.positions.some((p) => p.lifecycle === "DRAFT")}
      summary={<Code>{locations.slice(0, 2).join(" · ")}{locations.length > 2 ? " …" : ""}</Code>}
    >
      <p className="text-[11px] text-muted-foreground">{t("Corriger ou déplacer : ouvre la position")}</p>
      <ul className="grid gap-1">
        {d.positions.map((p) => (
          <li key={p.id} className="flex items-center gap-3 text-[13px]">
            <Link href={`/inventory/${p.unitSku}`} className="font-mono text-xs font-medium underline-offset-2 outline-none hover:underline focus-visible:underline">{p.unitSku}</Link>
            <Code className="text-xs text-muted-foreground">{p.locationCode}</Code>
            <span className="tabular ml-auto">× {p.onHand}</span>
            {p.lifecycle === "DRAFT" && (
              <Button variant="outline" size="sm" disabled={busy} onClick={() => run(async () => { await api.activate(p.id); return t("Position validée"); })}>{t("Valider")}</Button>
            )}
          </li>
        ))}
      </ul>
    </Fold>
  );

  const movements = (
    <Fold id="movements" title={t("Derniers mouvements")} boxed={page} openByDefault={false}>
      <RecentMovements offerId={d.offerId} version={version} />
    </Fold>
  );

  if (page) {
    return (
      <div className="grid gap-5" data-testid="stock-card-page">
        <PageHeader
          back={<BackLink href="/stock">{t("Stock")}</BackLink>}
          title={d.name}
          testId="stock-card-name"
          meta={<><Code className="text-foreground/80" data-testid="stock-card-sku">{d.offerSku}</Code><span aria-hidden>·</span><StatusMark status={d.status} plannedOn={d.planned?.plannedOn} /></>}
        />
        {error && <Alert variant="destructive">{error}</Alert>}
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="grid gap-4">
            <section className="flex gap-4 rounded-lg border bg-card p-4" aria-label={t("Carte {name}", { name: d.name })}>
              {picture}
              <div className="grid min-w-0 flex-1 content-start gap-3">
                <div className="grid gap-1">
                  {identity}
                  <Link href={`/card/${d.catalogCardId}`} className="justify-self-start text-[13px] font-medium underline underline-offset-2 outline-none hover:no-underline focus-visible:ring-2 focus-visible:ring-ring/40">
                    {t("Fiche de la carte : toutes ses variantes et tous ses exemplaires")}
                  </Link>
                </div>
                {figures}
              </div>
            </section>
            {pricing}
            {publication}
            {positions}
            {grading}
          </div>
          <div className="grid gap-4">
            {listing}
            {history}
            {movements}
          </div>
        </div>
      </div>
    );
  }

  return (
    <aside className="overflow-hidden rounded-lg border bg-card lg:sticky lg:top-6 lg:max-h-[calc(100dvh-3rem)] lg:overflow-y-auto" aria-label={t("Carte {name}", { name: d.name })} data-testid="stock-inspector">
      <div className="flex gap-3 p-4">
        {picture}
        <div className="grid min-w-0 flex-1 content-start gap-1">
          <h2 className="text-base leading-snug font-semibold [overflow-wrap:anywhere]">
            <Link href={`/card/${d.catalogCardId}`} className="underline-offset-2 outline-none hover:underline focus-visible:underline" title={t("Fiche de la carte : toutes ses variantes et tous ses exemplaires")}>{d.name}</Link>
          </h2>
          {identity}
          <div className="mt-1"><StatusMark status={d.status} /></div>
        </div>
        <div className="-mt-0.5 -mr-1 flex shrink-0 flex-col gap-1 lg:flex-row lg:items-start">
          <Link href={`/stock/${d.offerId}`} aria-label={t("Ouvrir en pleine page")} title={t("Ouvrir en pleine page")} className="flex size-7 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/30">
            <Maximize2 className="size-4" />
          </Link>
          {onClose && (
            <button type="button" onClick={onClose} aria-label={t("Fermer la fiche")} className="hidden size-7 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/30 lg:flex">
              <X className="size-4" />
            </button>
          )}
        </div>
      </div>
      {error && <p role="alert" className="border-t px-4 py-3 text-sm text-destructive">{error}</p>}
      {figures}
      {pricing}
      {publication}
      {listing}
      {history}
      {positions}
      {grading}
      {movements}
    </aside>
  );
}

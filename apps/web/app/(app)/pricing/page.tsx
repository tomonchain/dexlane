"use client";

import { Check, CircleCheckBig, Pencil, RefreshCw, Search, Tags } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { CardThumb } from "@/components/card-chooser";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardTitle } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/input";
import { BackLink, Code, EmptyState, Loading, PageHeader, Spinner } from "@/components/ui/misc";
import { Modal } from "@/components/ui/modal";
import { StrategyPicker } from "@/components/strategy-picker";
import { Pagination, SegmentedTabs } from "@/components/ui/tabs";
import { Choice, ChoiceGroup } from "@/components/ui/toggle-group";
import { ApiError, api } from "@/lib/api";
import { CARD_CONDITIONS, parseAmount } from "@dexlane/shared";
import { amountInput, formatMoney, formatNumber, inCurrency, parseMoney, variantLabel } from "@/lib/format";
import { country, currency, t, tn } from "@/lib/i18n";
import { CATEGORY_LABEL, CATEGORY_VARIANT, DECIDABLE_CATEGORIES, FEE_PRESETS, age, moneyInput, minimumSingleCents, quoteLabel, reasonLabel, roundPrice, tierOf, type Category } from "@/lib/pricing";
import { type FeePresets, type OfferPricing, type PricingSettings } from "@/lib/types";
import { ListSkeleton } from "@/components/skeletons";
import { SaveBar } from "@/components/ui/action-bar";
import { useCachedState } from "@/lib/cache";
import { conditionChoices, conditionCode, conditionColumns, conditionName } from "@/lib/conditions";
import { cn } from "@/lib/utils";
import { useAccount } from "@/components/plan";

const PAGE_SIZE = 25;
type Tab = "REVIEW" | "ALL" | "RULES";
const message = (e: unknown) =>
  e instanceof ApiError && e.code === "FLOOR_ABOVE_TARGET" ? t("Le plancher ne peut pas dépasser le prix cible.")
  : e instanceof ApiError && e.code === "INVALID_PRICING_SETTINGS" ? t("Règles incohérentes : les seuils doivent être croissants (vrac ≤ lot ≤ unité ≤ premium) et le pas d'arrondi d'au moins {montant}.", { montant: formatMoney(1) })
  : (e as Error).message;

export default function PricingPage() {
  const [tab, setTab] = useState<Tab>("REVIEW");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ items: OfferPricing[]; total: number; reviewCount: number; allCount: number } | null>(null);
  const [settings, setSettings] = useCachedState<PricingSettings>("pricing:settings");
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<OfferPricing | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const request = useRef(0);

  useEffect(() => {
    // Lien depuis une fiche de position : /pricing?q=<SKU de l'offre>
    const preset = new URLSearchParams(window.location.search).get("q");
    if (preset) {
      setQ(preset);
      setTab("ALL");
    }
    api.pricingSettings().then(setSettings).catch((e: Error) => setError(e.message));
  }, []);

  const load = useCallback(() => {
    const id = ++request.current;
    api.pricedOffers({ status: tab === "ALL" ? "ALL" : "REVIEW", q: q.trim() || undefined, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE })
      .then((r) => {
        if (id !== request.current) return;
        setData(r);
        setError(null);
      })
      .catch((e: Error) => id === request.current && setError(e.message));
  }, [tab, q, page]);
  useEffect(() => {
    const timer = setTimeout(load, 200);
    return () => clearTimeout(timer);
  }, [load]);

  async function recompute() {
    setBusy("recompute");
    try {
      const { repriced } = await api.recomputePricing();
      toast.success(tn(repriced, "{n} offre recalculée", "{n} offres recalculées"));
      load();
    } catch (e) {
      toast.error(message(e));
    } finally {
      setBusy(null);
    }
  }

  async function accept(o: OfferPricing) {
    if (o.suggestedPriceCents === null || !settings) return;
    setBusy(o.offerId);
    try {
      await api.setOfferPrice(o.offerId, { targetPriceCents: o.suggestedPriceCents, category: tierOf(o.suggestedPriceCents, settings) });
      toast.success(t("{label} : {value}", { label: o.card.name, value: formatMoney(o.suggestedPriceCents) }));
      load();
    } catch (e) {
      toast.error(message(e));
    } finally {
      setBusy(null);
    }
  }

  const pageCount = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;

  return (
    <div className="grid gap-5">
      <PageHeader
        back={<BackLink href="/settings">{t("Réglages")}</BackLink>}
        title={t("Prix")}
        description={t("Chaque offre reçoit une estimation à partir des cotations importées. Tu décides du prix ; il ne change jamais tout seul.")}
        actions={
          <Button variant="outline" onClick={recompute} disabled={busy !== null}>
            {busy === "recompute" ? <Spinner /> : <RefreshCw />} {t("Recalculer")}
          </Button>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedTabs
          label={t("Prix")}
          value={tab}
          onChange={(next) => {
            setTab(next);
            setPage(1);
          }}
          tabs={[
            { value: "REVIEW", label: t("À revoir"), count: data?.reviewCount },
            { value: "ALL", label: t("Toutes"), count: data?.allCount },
            { value: "RULES", label: t("Règles") },
          ]}
        />
        {tab !== "RULES" && (
          <span className="relative block min-w-56 flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input type="search" placeholder={t("Nom de carte ou SKU d'offre")} value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} aria-label={t("Rechercher une offre")} autoCorrect="off" className="pl-9" />
          </span>
        )}
      </div>

      {error && <Alert variant="destructive">{error}</Alert>}

      {tab === "RULES" ? (
        settings ? <Rules settings={settings} onSaved={(s) => { setSettings(s); load(); }} /> : <Loading />
      ) : !data ? (
        !error && <ListSkeleton count={5} thumb label={t("Chargement des prix")} />
      ) : data.items.length === 0 ? (
        <EmptyState icon={tab === "REVIEW" ? <CircleCheckBig /> : <Tags />} title={q.trim() ? t("Aucune offre ne correspond") : tab === "REVIEW" ? t("Rien à revoir") : t("Aucune offre en stock")}>
          {q.trim() ? undefined : tab === "REVIEW" ? t("Toutes les offres en stock ont un prix décidé et cohérent avec le marché.") : t("Les cartes entrées en stock apparaîtront ici avec leur estimation.")}
        </EmptyState>
      ) : (
        <>
          <Card className="divide-y overflow-hidden">
            {data.items.map((o) => {
              const canAccept = o.suggestedPriceCents !== null && o.suggestedPriceCents !== o.targetPriceCents && !o.reasons.includes("NO_REFERENCE");
              return (
                <div key={o.offerId} className="grid gap-3 px-4 py-3.5 sm:px-5 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center" data-testid={`offer-${o.offerSku}`}>
                  <div className="flex min-w-0 items-start gap-3">
                    <CardThumb imageUrl={o.card.imageUrl} size="sm" />
                    <div className="grid min-w-0 gap-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="truncate text-sm font-semibold">{o.card.name}</span>
                        <Badge variant={CATEGORY_VARIANT[o.category]}>{t(CATEGORY_LABEL[o.category])}</Badge>
                        <span className="tabular text-xs text-muted-foreground">× {o.onHand}</span>
                      </div>
                      <p className="truncate text-xs text-muted-foreground">
                        {o.card.setId} {o.card.localNumber} · {o.card.language.toUpperCase()} · {variantLabel({ ...o.card, stamp: "", subtype: "" })} · {conditionCode(o.condition)}{o.isUnique ? ` · ${t("unique")}` : ""}
                      </p>
                      {o.reasons.length > 0 && (
                        <ul className="grid gap-0.5 text-xs text-warning">
                          {o.reasons.map((r) => <li key={r}>• {reasonLabel(r)}</li>)}
                        </ul>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 lg:justify-end">
                    <dl className="tabular flex gap-5 text-sm">
                      <div className="grid gap-0.5">
                        <dt className="text-[11px] text-muted-foreground">{t("Prix cible")}</dt>
                        <dd className="font-semibold">{o.targetPriceCents === null ? "—" : formatMoney(o.targetPriceCents)}</dd>
                      </div>
                      <div className="grid gap-0.5">
                        <dt className="text-[11px] text-muted-foreground">{t("Suggéré")}</dt>
                        <dd className={o.suggestedPriceCents !== null && o.suggestedPriceCents !== o.targetPriceCents ? "font-semibold text-primary" : "text-muted-foreground"}>
                          {o.suggestedPriceCents === null ? "—" : formatMoney(o.suggestedPriceCents)}
                        </dd>
                      </div>
                      <div className="grid gap-0.5">
                        <dt className="text-[11px] text-muted-foreground">{o.reference ? `${quoteLabel(o.reference.quoteType)} · ${age(o.reference.observedAt)}` : t("Référence")}</dt>
                        <dd className="text-muted-foreground">{o.reference ? formatMoney(o.reference.amountCents) : "—"}</dd>
                      </div>
                    </dl>
                    <div className="flex gap-2">
                      {canAccept && (
                        <Button size="sm" onClick={() => accept(o)} disabled={busy !== null || !settings} aria-label={t("Accepter {price} pour {name}", { price: formatMoney(o.suggestedPriceCents!), name: o.card.name })}>
                          {busy === o.offerId ? <Spinner className="text-primary-foreground" /> : <Check strokeWidth={2.5} />} {t("Accepter")}
                        </Button>
                      )}
                      <Button variant="outline" size="sm" onClick={() => setEditing(o)} disabled={busy !== null} aria-label={t("Fixer le prix de {name}", { name: o.card.name })}>
                        <Pencil /> {t("Fixer le prix")}
                      </Button>
                    </div>
                  </div>
                </div>
              );
            })}
          </Card>
          <Pagination page={page} pageCount={pageCount} onChange={setPage} />
        </>
      )}

      {editing && settings && (
        <PriceModal offer={editing} settings={settings} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />
      )}
    </div>
  );
}

function PriceModal({ offer, settings, onClose, onSaved }: { offer: OfferPricing; settings: PricingSettings; onClose: () => void; onSaved: () => void }) {
  const saleCost = useSaleCost();
  const start = offer.targetPriceCents ?? offer.suggestedPriceCents;
  const [target, setTarget] = useState(start === null ? "" : moneyInput(start));
  const [floor, setFloor] = useState("");
  const [category, setCategory] = useState<Exclude<Category, "REVIEW">>(
    offer.category !== "REVIEW" ? offer.category : start !== null ? tierOf(start, settings) : "SINGLE",
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const targetCents = parseMoney(target);
  const floorCents = floor.trim() === "" ? undefined : parseMoney(floor);
  const autoFloor = targetCents === null ? null
    : Math.min(targetCents, Math.max(
        roundPrice(Math.round((targetCents * settings.floorPercent) / 100), settings),
        // Vente à l'unité : le prix minimum rentable, frais et fournitures compris (#162) ; vrac et lot : le coût.
        category === "SINGLE" || category === "PREMIUM" ? minimumSingleCents(offer.averageCostCents, saleCost ?? 0, settings) : offer.averageCostCents,
      ));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (targetCents === null || floorCents === null) return;
    setBusy(true);
    setError(null);
    try {
      await api.setOfferPrice(offer.offerId, { targetPriceCents: targetCents, floorPriceCents: floorCents, category });
      toast.success(t("{label} : {value}", { label: offer.card.name, value: formatMoney(targetCents) }));
      onSaved();
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  }

  return (
    <Modal title={t("Prix de {name}", { name: offer.card.name })} description={`${conditionName(offer.condition)} · ${t("{n} en stock", { n: formatNumber(offer.onHand) })}`} onClose={onClose}>
      <form className="grid gap-4" onSubmit={submit}>
        <dl className="tabular grid grid-cols-3 gap-px overflow-hidden rounded-lg border bg-border text-sm">
          {[
            [t("Suggéré"), offer.suggestedPriceCents === null ? "—" : formatMoney(offer.suggestedPriceCents)],
            [offer.reference ? quoteLabel(offer.reference.quoteType) : t("Référence"), offer.reference ? formatMoney(offer.reference.amountCents) : "—"],
            [t("Coût moyen"), formatMoney(offer.averageCostCents)],
          ].map(([label, value]) => (
            <div key={label} className="grid gap-0.5 bg-card px-3 py-2">
              <dt className="text-[11px] text-muted-foreground">{label}</dt>
              <dd className="font-semibold">{value}</dd>
            </div>
          ))}
        </dl>
        {offer.reasons.length > 0 && (
          <Alert variant="warning"><ul className="grid gap-0.5">{offer.reasons.map((r) => <li key={r}>{reasonLabel(r)}</li>)}</ul></Alert>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label={inCurrency(t("Prix cible"))}>
            <Input inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} onFocus={(e) => e.target.select()} aria-invalid={target !== "" && targetCents === null} required autoFocus className="tabular" />
          </Field>
          <Field label={inCurrency(t("Prix plancher"))} hint={autoFloor !== null && floor.trim() === "" ? t("Automatique : {price}", { price: formatMoney(autoFloor) }) : undefined}>
            <Input inputMode="decimal" value={floor} onChange={(e) => setFloor(e.target.value)} placeholder={t("Automatique")} aria-invalid={floorCents === null} className="tabular" />
          </Field>
        </div>
        <Field label={t("Catégorie de vente")}>
          <Select value={category} onChange={(e) => setCategory(e.target.value as Exclude<Category, "REVIEW">)}>
            {DECIDABLE_CATEGORIES.map((c) => <option key={c} value={c}>{t(CATEGORY_LABEL[c])}</option>)}
          </Select>
        </Field>
        {error && <Alert variant="destructive">{error}</Alert>}
        <Button type="submit" size="lg" disabled={busy || targetCents === null || floorCents === null}>{t("Enregistrer le prix")}</Button>
        <p className="text-xs text-muted-foreground">{t("Un prix fixé à la main n'est plus modifié par les règles ; un écart notable avec le marché le ramènera seulement dans « À revoir ».")}</p>
      </form>
    </Modal>
  );
}

/** Fournitures d'une vente à l'unité (sleeve, top-loader, enveloppe), lues une fois ; null le temps de les lire. */
function useSaleCost(): number | null {
  const [cents, setCents] = useState<number | null>(null);
  useEffect(() => {
    api.saleCost().then((r) => setCents(r.saleCostCents)).catch(() => setCents(0));
  }, []);
  return cents;
}

/** Frais de départ du site eBay du compte (#221) ; ceux d'eBay.fr tant qu'ils ne sont pas lus. */
function useFeePresets(): FeePresets {
  const [presets, setPresets] = useState<FeePresets>({ site: { id: "EBAY_FR", label: "eBay.fr", country: "FR" }, own: false, presets: FEE_PRESETS });
  useEffect(() => {
    api.feePresets().then(setPresets).catch(() => undefined);
  }, []);
  return presets;
}

/** Un pourcentage en centièmes, tel que saisi : 1122 → « 11,22 », quelle que soit la devise du compte. */
const percentInput = (basisPoints: number) => amountInput(basisPoints, "EUR");

/** Valeurs du formulaire des règles, telles que saisies, à partir des réglages enregistrés. */
const rulesForm = (settings: PricingSettings) => ({
  strategy: settings.strategy,
  fees: {
    sellerStatus: settings.sellerStatus,
    percent: percentInput(settings.feeBasisPoints), perSale: moneyInput(settings.feePerSaleCents), perListing: moneyInput(settings.feePerListingCents),
  },
  numbers: { maxAgeDays: String(settings.maxAgeDays), floorPercent: String(settings.floorPercent), driftPercent: String(settings.driftPercent) },
  euros: {
    bulkBelowCents: moneyInput(settings.bulkBelowCents), lotBelowCents: moneyInput(settings.lotBelowCents),
    singleFromCents: moneyInput(settings.singleFromCents), premiumFromCents: moneyInput(settings.premiumFromCents),
    minMarginCents: moneyInput(settings.minMarginCents), roundFromCents: moneyInput(settings.roundFromCents),
    roundStepCents: moneyInput(settings.roundStepCents),
  },
  conditions: Object.fromEntries(CARD_CONDITIONS.map((c) => [c, String(settings.conditionPercent[c])])),
});

function Rules({ settings, onSaved }: { settings: PricingSettings; onSaved: (s: PricingSettings) => void }) {
  const { account } = useAccount();
  const initial = rulesForm(settings);
  const [strategy, setStrategy] = useState(initial.strategy);
  const [fees, setFees] = useState(initial.fees);
  const saleCost = useSaleCost();
  const feePresets = useFeePresets();
  const [numbers, setNumbers] = useState(initial.numbers);
  const [euros, setEuros] = useState(initial.euros);
  const [conditions, setConditions] = useState(initial.conditions);
  const dirty = JSON.stringify({ strategy, fees, numbers, euros, conditions }) !== JSON.stringify(initial);
  const discard = () => {
    setStrategy(initial.strategy);
    setFees(initial.fees);
    setNumbers(initial.numbers);
    setEuros(initial.euros);
    setConditions(initial.conditions);
  };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const int = (s: string) => (/^\d{1,5}$/.test(s.trim()) ? Number(s) : null);
  const parsed = {
    numbers: Object.fromEntries(Object.entries(numbers).map(([k, v]) => [k, int(v)])),
    euros: Object.fromEntries(Object.entries(euros).map(([k, v]) => [k, parseMoney(v)])),
    conditions: Object.fromEntries(Object.entries(conditions).map(([k, v]) => [k, int(v)])),
    fees: { feeBasisPoints: parseAmount(fees.percent, "EUR"), feePerSaleCents: parseMoney(fees.perSale), feePerListingCents: parseMoney(fees.perListing) },
  };
  const feesValid = Object.values(parsed.fees).every((v) => v !== null) && parsed.fees.feeBasisPoints! <= 5000;
  const valid = feesValid && [...Object.values(parsed.numbers), ...Object.values(parsed.euros), ...Object.values(parsed.conditions)].every((v) => v !== null);
  /** Les frais saisis, pour montrer le prix minimum d'une carte vendue seule. */
  const draft: PricingSettings | null = valid ? {
    ...settings, ...(parsed.fees as Pick<PricingSettings, "feeBasisPoints" | "feePerSaleCents" | "feePerListingCents">),
    minMarginCents: parsed.euros.minMarginCents as number,
  } : null;
  const chooseStatus = (sellerStatus: PricingSettings["sellerStatus"]) => {
    const preset = feePresets.presets[sellerStatus];
    setFees({ sellerStatus, percent: percentInput(preset.feeBasisPoints), perSale: moneyInput(preset.feePerSaleCents), perListing: moneyInput(preset.feePerListingCents) });
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!valid) return;
    setBusy(true);
    setError(null);
    try {
      const saved = await api.savePricingSettings({
        strategy, sellerStatus: fees.sellerStatus, ...(parsed.fees as Pick<PricingSettings, "feeBasisPoints" | "feePerSaleCents" | "feePerListingCents">),
        ...(parsed.numbers as Pick<PricingSettings, "maxAgeDays" | "floorPercent" | "driftPercent">),
        ...(parsed.euros as Pick<PricingSettings, "bulkBelowCents" | "lotBelowCents" | "singleFromCents" | "premiumFromCents" | "minMarginCents" | "roundFromCents" | "roundStepCents">),
        conditionPercent: parsed.conditions as PricingSettings["conditionPercent"],
      });
      toast.success(tn(saved.repriced, "Règles enregistrées, {n} offre recalculée", "Règles enregistrées, {n} offres recalculées"));
      onSaved(saved.settings);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  const euro = (key: keyof typeof euros, label: string, hint?: string) => (
    <Field label={label} hint={hint}>
      <Input inputMode="decimal" value={euros[key]} onChange={(e) => setEuros({ ...euros, [key]: e.target.value })} aria-invalid={parsed.euros[key] === null} className="tabular" />
    </Field>
  );
  const number = (key: keyof typeof numbers, label: string, hint?: string) => (
    <Field label={label} hint={hint}>
      <Input inputMode="numeric" value={numbers[key]} onChange={(e) => setNumbers({ ...numbers, [key]: e.target.value })} aria-invalid={parsed.numbers[key] === null} className="tabular" />
    </Field>
  );

  return (
    <form className="grid gap-5 lg:grid-cols-2" onSubmit={submit}>
      <Card className="lg:col-span-2">
        <CardContent className="grid gap-4">
          <div className="grid gap-1">
            <CardTitle>{t("Stratégie")}</CardTitle>
            <CardDescription>{t("Où placer le prix dans la fourchette du marché : plus bas pour vendre vite, plus haut pour la marge.")}</CardDescription>
          </div>
          <StrategyPicker value={strategy} onChange={setStrategy} />
        </CardContent>
      </Card>
      <Card className="lg:col-span-2" data-testid="pricing-fees">
        <CardContent className="grid gap-4">
          <div className="grid gap-1">
            <CardTitle>{t("Frais de vente sur eBay")}</CardTitle>
            <CardDescription>{t("Ce que prend eBay sur chaque vente. Une carte vendue seule doit les couvrir, avec ses fournitures et ta marge minimale ; en dessous, elle est proposée en lot.")}</CardDescription>
          </div>
          <ChoiceGroup value={fees.sellerStatus} onValueChange={(v) => chooseStatus(v as PricingSettings["sellerStatus"])} aria-label={t("Statut du vendeur sur eBay")} className="grid grid-cols-2 gap-1.5 sm:max-w-md">
            <Choice value="PRIVATE">{t("Particulier")}</Choice>
            <Choice value="PROFESSIONAL">{t("Professionnel")}</Choice>
          </ChoiceGroup>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={t("Commission (%)")} hint={t("Sur le prix de vente, TVA comprise.")}>
              <Input inputMode="decimal" value={fees.percent} onChange={(e) => setFees({ ...fees, percent: e.target.value })} aria-invalid={!feesValid && (parsed.fees.feeBasisPoints === null || parsed.fees.feeBasisPoints > 5000)} className="tabular" />
            </Field>
            <Field label={inCurrency(t("Frais par vente"))} hint={t("Par commande, TVA comprise.")}>
              <Input inputMode="decimal" value={fees.perSale} onChange={(e) => setFees({ ...fees, perSale: e.target.value })} aria-invalid={parsed.fees.feePerSaleCents === null} className="tabular" />
            </Field>
            <Field label={inCurrency(t("Frais par annonce"))} hint={t("Frais d'insertion, au-delà des annonces gratuites.")}>
              <Input inputMode="decimal" value={fees.perListing} onChange={(e) => setFees({ ...fees, perListing: e.target.value })} aria-invalid={parsed.fees.feePerListingCents === null} className="tabular" />
            </Field>
          </div>
          <p className="text-xs text-muted-foreground">
            {feePresets.own
              ? t("{site} : frais de départ indicatifs pour les cartes à collectionner, {percent} % du total de la vente et {perSale} par commande. Vérifie-les sur la page des frais d'eBay : ils changent selon ton statut, ta boutique et le montant de la commande.", {
                  site: feePresets.site.label, percent: formatNumber(feePresets.presets[fees.sellerStatus].feeBasisPoints / 100),
                  perSale: formatMoney(feePresets.presets[fees.sellerStatus].feePerSaleCents),
                })
              : country() !== "FR" || currency() !== "EUR"
                ? t("Frais de départ d'après ceux d'eBay.fr, à l'échelle de ta devise. Vérifie-les sur la page des frais de ton site eBay.")
              : fees.sellerStatus === "PROFESSIONAL"
                ? t("eBay.fr, professionnel : 9 % et 0,35 % de frais réglementaires, plus 0,35 € par commande, TVA de 20 % comprise. Vérifie les montants sur la page des frais d'eBay.")
                : t("eBay.fr, particulier : ni commission ni frais par commande ; 0,35 € par annonce au-delà de 150 annonces par mois.")}
          </p>
          {draft && saleCost !== null && (
            <p className="text-sm" data-testid="pricing-minimum-single">
              {t("Prix minimum d'une carte vendue seule, sans prix d'achat : {min} (fournitures {supplies} et marge minimale {margin} comprises).", {
                min: formatMoney(minimumSingleCents(0, saleCost, draft)), supplies: formatMoney(saleCost), margin: formatMoney(draft.minMarginCents),
              })}
            </p>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardContent className="grid gap-4">
          <div className="grid gap-1">
            <CardTitle>{t("Ventes réussies")}</CardTitle>
            <CardDescription>{account?.priceSource === "tcgplayer"
              ? t("Le prix part du prix du marché de TCGplayer, que la plateforme calcule d'après ses ventes récentes. Une carte que TCGplayer ne cote pas prend les ventes de Cardmarket, converties.")
              : t("Le prix part des ventes réalisées sur Cardmarket : celles du mois donnent la base, celles de la semaine la direction. Sans vente récente, la tendance des annonces sert de repère.")}</CardDescription>
          </div>
          {number("maxAgeDays", t("Ancienneté maximale (jours)"), t("Au-delà, le relevé est jugé périmé et l'offre part en revue."))}
          <div className="grid gap-2">
            <span className="text-[13px] leading-none font-medium text-foreground/80">{t("Part du prix des ventes selon l'état (%)")}</span>
            <div className={cn("grid gap-1.5", conditionColumns(conditionChoices().length))}>
              {conditionChoices().map((c) => (
                <label key={c.value} className="grid gap-1 text-center">
                  <span className="font-mono text-xs text-muted-foreground" title={c.name}>{c.code}</span>
                  <Input inputMode="numeric" value={conditions[c.value]} onChange={(e) => setConditions({ ...conditions, [c.value]: e.target.value })} aria-label={t("Part pour {condition}", { condition: c.name })} aria-invalid={parsed.conditions[c.value] === null} className="tabular px-1 text-center" />
                </label>
              ))}
            </div>
            <span className="text-xs text-muted-foreground">{t("La source ne distingue pas les états : ce coefficient corrige la référence.")}</span>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="grid gap-4">
          <div className="grid gap-1">
            <CardTitle>{t("Catégories et garde-fous")}</CardTitle>
            <CardDescription>{t("Seuils sur le prix estimé. Entre « lot » et « à l'unité », l'offre part en revue : à toi de trancher.")}</CardDescription>
          </div>
          <div className="grid grid-cols-2 gap-3">
            {euro("bulkBelowCents", inCurrency(t("Vrac en dessous de")))}
            {euro("lotBelowCents", inCurrency(t("Lot en dessous de")))}
            {euro("singleFromCents", inCurrency(t("À l'unité à partir de")))}
            {euro("premiumFromCents", inCurrency(t("Premium à partir de")))}
          </div>
          <div className="grid grid-cols-2 gap-3">
            {number("floorPercent", t("Plancher (% du prix cible)"))}
            {euro("minMarginCents", inCurrency(t("Marge minimale à l'unité")), t("En plus du coût, des fournitures et des frais d'eBay, pour une vente à l'unité."))}
          </div>
          {number("driftPercent", t("Écart qui renvoie en revue (%)"), t("Entre un prix décidé et la suggestion du moment."))}
          <div className="grid grid-cols-2 gap-3">
            {euro("roundFromCents", inCurrency(t("Arrondir à partir de")), t("En dessous, les prix restent au centime."))}
            {euro("roundStepCents", inCurrency(t("Pas d'arrondi")), t("1,00 = à l'euro ; 5,00 = aux 5 euros."))}
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-3 lg:col-span-2">
        {error && <Alert variant="destructive">{error}</Alert>}
        <p className="text-xs text-muted-foreground">{t("À l'enregistrement, toutes les offres sont recalculées ; les prix déjà décidés ne changent pas.")}</p>
        {dirty && <SaveBar submit message={t("Règles de prix modifiées : toutes les offres seront recalculées")} saveLabel={t("Enregistrer les règles")} saving={busy} disabled={!valid} onDiscard={discard} />}
      </div>
    </form>
  );
}

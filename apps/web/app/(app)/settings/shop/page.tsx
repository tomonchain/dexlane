"use client";

import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { SaveBar } from "@/components/ui/action-bar";
import { Alert } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardTitle } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { BackLink, Loading, Page, PageHeader } from "@/components/ui/misc";
import { COUNTRIES, CURRENCIES, currencyOf, defaultPriceSource } from "@dexlane/shared";
import { Beta, BetaBadge } from "@/components/beta";
import { syncDevice } from "@/components/i18n-provider";
import { useAccount } from "@/components/plan";
import { Button } from "@/components/ui/button";
import { SwitchRow } from "@/components/ui/switch";
import { EDITION } from "@/config/edition";
import { ApiError, api } from "@/lib/api";
import { formatDay, formatNumber } from "@/lib/format";
import { intlLocale, t } from "@/lib/i18n";
import { receiptMentionHelp, reviewMessage } from "@/lib/sales";
import type { AccountMarket, AppSettings, PriceSourceId } from "@/lib/types";

type Form = Pick<AppSettings, "seller" | "slipPaper" | "reviewMessage" | "slipFooter">;
const PAPERS: { value: AppSettings["slipPaper"]; label: string }[] = [
  { value: "ROLL_80", label: "Rouleau thermique 80 mm" },
  { value: "ROLL_58", label: "Rouleau thermique 58 mm" },
  { value: "LABEL_100X150", label: "Étiquette 100 × 150 mm" },
  { value: "A4", label: "Feuille A4" },
];

/** Boutique et documents : ce qui s'imprime sur les bons de livraison et les reçus, et sur quel papier. */
export default function ShopSettingsPage() {
  const [saved, setSaved] = useState<Form | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.appSettings()
      .then((s) => {
        const f = { seller: s.seller, slipPaper: s.slipPaper, reviewMessage: s.reviewMessage ?? "", slipFooter: s.slipFooter };
        setSaved(f);
        setForm(f);
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!form) return;
    setSaving(true);
    setError(null);
    try {
      const s = await api.saveAppSettings({ seller: form.seller, slipPaper: form.slipPaper, reviewMessage: form.reviewMessage, slipFooter: form.slipFooter });
      const f = { seller: s.seller, slipPaper: s.slipPaper, reviewMessage: s.reviewMessage ?? "", slipFooter: s.slipFooter };
      setSaved(f);
      setForm(f);
      toast.success(t("Boutique enregistrée"));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const seller = (key: keyof Form["seller"], value: string) => form && setForm({ ...form, seller: { ...form.seller, [key]: value } });
  return (
    <Page width="narrow" className="mx-auto w-full">
      <PageHeader
        back={<BackLink href="/settings">{t("Réglages")}</BackLink>}
        title={t("Boutique et documents")}
        description={t("En tête des bons de livraison et des reçus imprimés chaque jour, et le format de ton imprimante.")}
      />
      {error && <Alert variant="destructive">{error}</Alert>}
      {!form ? !error && <Loading /> : (
        <form onSubmit={save} className="grid gap-4">
          <Card>
            <CardContent className="grid gap-4">
              <div className="grid gap-1">
                <CardTitle>{t("Ta boutique")}</CardTitle>
                <CardDescription>{t("Imprimé en haut de chaque bon de livraison et de chaque reçu.")}</CardDescription>
              </div>
              <Field label={t("Nom de la boutique")}>
                <Input value={form.seller.name} onChange={(e) => seller("name", e.target.value)} maxLength={80} placeholder={t("Ma boutique de cartes")} />
              </Field>
              <Field label={t("Adresse")} hint={t("Une ligne par élément : rue, code postal et ville, pays.")}>
                <Textarea value={form.seller.address} onChange={(e) => seller("address", e.target.value)} maxLength={300} className="min-h-20" />
              </Field>
              <Field label={t("Mention du reçu")} hint={receiptMentionHelp().hint}>
                <Textarea value={form.seller.legal} onChange={(e) => seller("legal", e.target.value)} maxLength={300} className="min-h-16" placeholder={receiptMentionHelp().placeholder} />
              </Field>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="grid gap-4">
              <div className="grid gap-1">
                <CardTitle>{t("Imprimante")}</CardTitle>
                <CardDescription>{t("Le papier des bons et des reçus ; modifiable aussi au moment d'imprimer.")}</CardDescription>
              </div>
              <Field label={t("Papier")}>
                <Select value={form.slipPaper} onChange={(e) => setForm({ ...form, slipPaper: e.target.value as Form["slipPaper"] })}>
                  {PAPERS.map((p) => <option key={p.value} value={p.value}>{t(p.label)}</option>)}
                </Select>
              </Field>
              {EDITION.slipFooter && (
                <SwitchRow label={t("Encart au pied des bons de livraison")}
                  description={t("Une ligne discrète et un QR qui présentent l'outil, sans lien vers ta boutique. Coupé : rien ne s'imprime.")}
                  checked={form.slipFooter} onCheckedChange={(slipFooter) => setForm({ ...form, slipFooter })} />
              )}
            </CardContent>
          </Card>
          <Card>
            <CardContent className="grid gap-4">
              <div className="grid gap-1">
                <CardTitle>{t("Demande d'avis")}</CardTitle>
                <CardDescription>{t("Proposé dans chaque vente 24 h après la livraison, à copier dans la messagerie du canal ou un e-mail. {acheteur} et {boutique} sont remplacés.")}</CardDescription>
              </div>
              <Field label={t("Message")} hint={t("Laisse vide pour le message par défaut.")}>
                <Textarea value={form.reviewMessage} onChange={(e) => setForm({ ...form, reviewMessage: e.target.value })} maxLength={1000} className="min-h-32"
                  placeholder={reviewMessage("", "{acheteur}", "{boutique}")} data-testid="review-template" />
              </Field>
            </CardContent>
          </Card>
          {JSON.stringify(form) !== JSON.stringify(saved) && (
            <SaveBar submit message={t("Boutique modifiée")} saveLabel={t("Enregistrer")} saving={saving} onDiscard={() => setForm(saved)} />
          )}
        </form>
      )}
      <Beta feature="currencies"><MarketCard /></Beta>
    </Page>
  );
}

/**
 * Pays et devise du compte (#219) : tous ses montants (prix, coûts, ventes directes) sont dans cette devise, et le prix
 * d'une annonce s'écrit comme dans ce pays. Réservé au propriétaire ; la devise ne change plus dès que le compte a des
 * montants. Après l'enregistrement, l'appareil reprend la devise du compte et la page se recharge.
 */
function MarketCard() {
  const { account } = useAccount();
  const [market, setMarket] = useState<AccountMarket | null>(null);
  const [country, setCountry] = useState("");
  const [money, setMoney] = useState("");
  const [source, setSource] = useState<PriceSourceId>("cardmarket");
  // La source suit le pays tant qu'elle n'a pas été choisie, ici ou avant.
  const [sourceChosen, setSourceChosen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void api.market().then((m) => {
      setMarket(m);
      setCountry(m.country);
      setMoney(m.currency);
      setSource(m.priceSource);
    }).catch((e: Error) => setError(e.message));
  }, []);
  if (!account || !market) return null;

  const regions = new Intl.DisplayNames([intlLocale()], { type: "region" });
  const currencies = new Intl.DisplayNames([intlLocale()], { type: "currency" });
  const countries = COUNTRIES.map((code) => ({ code, name: regions.of(code) ?? code })).sort((a, b) => a.name.localeCompare(b.name, intlLocale()));
  const changed = country !== market.country || money !== market.currency || source !== market.priceSource;

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const saved = await api.saveMarket({ country, currency: money, ...(sourceChosen ? { priceSource: source } : {}) });
      const otherSource = saved.priceSource !== market!.priceSource;
      setMarket(saved);
      setSource(saved.priceSource);
      setSourceChosen(false);
      toast.success(t("Pays et devise enregistrés"));
      // L'appareil reprend le pays et la devise du compte : la page se recharge s'ils ont changé, ou si les écrans
      // doivent nommer une autre source.
      await syncDevice();
      if (otherSource) window.location.reload();
    } catch (e) {
      if (e instanceof ApiError && e.code === "CURRENCY_LOCKED") {
        // Un prix posé entre-temps : le pays reste à enregistrer seul, la devise revient à celle du compte.
        setMarket({ ...market!, currencyLocked: true });
        setMoney(market!.currency);
        setError(t("La devise ne se change plus une fois que le compte a des prix, des coûts ou des ventes : 12 € deviendraient 12 $."));
      } else setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card data-testid="market-card">
      <CardContent className="grid gap-4">
        <div className="grid gap-1">
          <CardTitle className="flex items-center gap-2">{t("Pays et devise")} <BetaBadge /></CardTitle>
          <CardDescription>{t("Tes prix, tes coûts et tes ventes sont dans cette devise. Les prix suggérés partent des cotes de la source choisie, converties dans ta devise au taux du jour.")}</CardDescription>
        </div>
        <Field label={t("Pays de la boutique")}>
          <Select value={country} disabled={!account.isOwner} data-testid="market-country"
            onChange={(e) => {
              setCountry(e.target.value);
              // La devise du pays est proposée tant que celle du compte peut encore changer, et sa source de cotes
              // tant qu'aucune n'a été choisie.
              if (!market.currencyLocked) setMoney(currencyOf(e.target.value));
              if (market.priceSourceByDefault && !sourceChosen) setSource(defaultPriceSource(e.target.value));
            }}>
            {countries.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
          </Select>
        </Field>
        <Field label={t("Devise")} hint={!account.isOwner ? t("Seul le propriétaire du compte peut la changer.")
          : market.currencyLocked ? t("Elle ne se change plus : le compte a des prix, des coûts ou des ventes.")
          : t("Elle ne se change plus une fois que le compte a des prix, des coûts ou des ventes.")}>
          <Select value={money} disabled={!account.isOwner || market.currencyLocked} onChange={(e) => setMoney(e.target.value)} data-testid="market-currency">
            {CURRENCIES.map((code) => <option key={code} value={code}>{`${code} · ${currencies.of(code) ?? code}`}</option>)}
          </Select>
        </Field>
        <Field label={t("Cotes de référence")} hint={market.rate === null
          ? t("Aucun taux de change connu pour l'instant : les prix suggérés attendent le prochain relevé.")
          : market.rate !== 1 && market.rateDay
            ? t("Converties au taux du {date} : 1 {from} = {rate} {to} (Banque centrale européenne).", {
                date: formatDay(market.rateDay), from: market.priceSourceCurrency, rate: formatNumber(market.rate, { maximumSignificantDigits: 5 }), to: market.currency,
              })
            : t("Dans la devise du compte : aucune conversion.")}>
          <Select value={source} disabled={!account.isOwner} data-testid="market-source"
            onChange={(e) => { setSource(e.target.value as PriceSourceId); setSourceChosen(true); }}>
            <option value="cardmarket">{t("Cardmarket (euros)")}</option>
            <option value="tcgplayer">{t("TCGplayer (dollars)")}</option>
          </Select>
        </Field>
        {error && <Alert variant="destructive">{error}</Alert>}
        {changed && account.isOwner && (
          <div className="flex justify-end">
            <Button onClick={() => void save()} disabled={saving} data-testid="market-save">{t("Enregistrer")}</Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

"use client";

import { Check, PackageOpen } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { ListSkeleton } from "@/components/skeletons";
import { SaveBar } from "@/components/ui/action-bar";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardTitle } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
import { BackLink, Code, Page, PageHeader, Spinner } from "@/components/ui/misc";
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/api";
import { formatMoney, inCurrency, parseMoney } from "@/lib/format";
import { t } from "@/lib/i18n";
import { moneyInput } from "@/lib/pricing";
import type { ShippingCosts, ShippingCostsView } from "@/lib/types";
import { SHIPPING_MODES, carrierLabel, shippingLabel } from "@/lib/sales";

type PostalMode = keyof ShippingCosts["postage"];
const POSTAL: PostalMode[] = ["LETTER_UNTRACKED", "LETTER_TRACKED", "PARCEL_TRACKED"];
const SUPPLIES: [keyof ShippingCosts["supplies"], string, string][] = [
  ["sleeveCents", "Sleeve", "Par carte"],
  ["toploaderCents", "Top-loader", "Par carte"],
  ["envelopeCents", "Enveloppe", "Par envoi postal"],
];

/** Frais d'envoi : ce qu'un envoi coûte, pour que la marge soit la vraie. */
export default function ShippingCostsPage() {
  type Form = { postage: Record<PostalMode, string>; supplies: Record<keyof ShippingCosts["supplies"], string> };
  const [form, setForm] = useState<Form | null>(null);
  const [saved, setSaved] = useState<Form | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [stock, setStock] = useState<ShippingCostsView["stock"]>(null);
  const [carriers, setCarriers] = useState<Record<"LA_POSTE" | "MONDIAL_RELAY", boolean> | null>(null);
  useEffect(() => {
    api.trackingStatus().then((r) => setCarriers(r.carriers)).catch(() => undefined);
  }, []);

  useEffect(() => {
    api.shippingCosts()
      .then((c) => {
        setStock(c.stock);
        const loaded: Form = {
          postage: Object.fromEntries(POSTAL.map((m) => [m, c.postage[m] === null ? "" : moneyInput(c.postage[m]!)])) as Record<PostalMode, string>,
          supplies: Object.fromEntries(SUPPLIES.map(([k]) => [k, moneyInput(c.supplies[k])])) as Record<keyof ShippingCosts["supplies"], string>,
        };
        setForm(loaded);
        setSaved(loaded);
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  const parsed = form && {
    postage: Object.fromEntries(POSTAL.map((m) => [m, form.postage[m].trim() === "" ? null : parseMoney(form.postage[m])])) as Record<PostalMode, number | null>,
    supplies: Object.fromEntries(SUPPLIES.map(([k]) => [k, parseMoney(form.supplies[k])])) as Record<keyof ShippingCosts["supplies"], number | null>,
  };
  const invalid = (raw: string, value: number | null) => raw.trim() !== "" && value === null;
  const valid = parsed !== null && POSTAL.every((m) => !invalid(form!.postage[m], parsed.postage[m])) && SUPPLIES.every(([k]) => parsed.supplies[k] !== null);
  const perCard = parsed && (parsed.supplies.sleeveCents ?? 0) + (parsed.supplies.toploaderCents ?? 0);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!parsed || !valid) return;
    setSaving(true);
    setError(null);
    try {
      await api.saveShippingCosts({ postage: parsed.postage, supplies: parsed.supplies as ShippingCosts["supplies"] });
      toast.success(t("Frais d'envoi enregistrés"));
      setSaved(form);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Page width="narrow" className="mx-auto w-full">
      <PageHeader
        back={<BackLink href="/settings">{t("Réglages")}</BackLink>}
        title={t("Frais d'envoi")}
        description={t("Ce qu'un envoi te coûte. La marge d'une vente déduit l'affranchissement et les fournitures ; ils sont figés à la remise, changer ces tarifs ne réécrit pas les ventes passées.")}
      />
      {error && <Alert variant="destructive">{error}</Alert>}
      {!form ? !error && <ListSkeleton count={3} label={t("Chargement des frais d'envoi")} /> : (
        <form onSubmit={save} className="grid gap-4">
          <Card>
            <CardContent className="grid gap-4">
              <div className="grid gap-1">
                <CardTitle>{t("Affranchissement habituel")}</CardTitle>
                <CardDescription>{t("Prérempli à la remise, modifiable vente par vente. Laisse vide un mode que tu n'utilises pas.")}</CardDescription>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                {POSTAL.map((m) => (
                  <Field key={m} label={inCurrency(shippingLabel(m))}>
                    <Input inputMode="decimal" value={form.postage[m]} placeholder="—" aria-invalid={invalid(form.postage[m], parsed!.postage[m])}
                      onChange={(e) => setForm({ ...form, postage: { ...form.postage, [m]: e.target.value } })} className="tabular" />
                  </Field>
                ))}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="grid gap-4">
              <div className="grid gap-1">
                <CardTitle>{t("Fournitures")}</CardTitle>
                <CardDescription>
                  {stock
                    ? t("Calculées d'après les prix d'achat des fournitures du stock, pour les envois qui les utilisent. Change-les dans Stock › Fournitures.")
                    : t("Sleeve et top-loader pour chaque carte vendue, une enveloppe par envoi postal (pas pour une remise en main propre).")}
                </CardDescription>
              </div>
              {stock ? (
                <div className="grid gap-3" data-testid="supplies-from-stock">
                  <ul className="divide-y rounded-lg border text-sm">
                    {stock.items.map((x) => (
                      <li key={x.name} className="flex items-baseline gap-3 px-3 py-2">
                        <span className="min-w-0 flex-1 truncate font-medium">{x.name}</span>
                        <span className="text-xs text-muted-foreground">{x.usage === "PER_CARD" ? t("par carte") : t("par envoi")}{x.perUse > 1 ? ` × ${x.perUse}` : ""}</span>
                        <span className={x.unitCostCents === null ? "tabular text-xs text-warning" : "tabular"}>{x.unitCostCents === null ? t("sans prix") : formatMoney(x.unitCostCents)}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="text-xs text-muted-foreground" data-testid="supplies-per-card">
                    {t("Soit {amount} de fournitures par carte, plus par envoi : {modes}.", {
                      amount: formatMoney(stock.perCardCents),
                      modes: SHIPPING_MODES.map((m) => `${shippingLabel(m).toLowerCase()} ${formatMoney(stock.perShipmentCents[m])}`).join(", "),
                    })}
                  </p>
                  <Button asChild variant="outline" size="sm" className="justify-self-start"><Link href="/stock?section=supplies"><PackageOpen /> {t("Gérer les fournitures")}</Link></Button>
                </div>
              ) : (
                <>
                  <div className="grid gap-3 sm:grid-cols-3">
                    {SUPPLIES.map(([k, label, hint]) => (
                      <Field key={k} label={inCurrency(t(label))} hint={t(hint)}>
                        <Input inputMode="decimal" value={form.supplies[k]} aria-invalid={parsed!.supplies[k] === null}
                          onChange={(e) => setForm({ ...form, supplies: { ...form.supplies, [k]: e.target.value } })} className="tabular" />
                      </Field>
                    ))}
                  </div>
                  {perCard !== null && <p className="text-xs text-muted-foreground" data-testid="supplies-per-card">{t("Soit {amount} de fournitures par carte, plus l'enveloppe par envoi.", { amount: formatMoney(perCard) })}</p>}
                  <p className="text-xs text-muted-foreground">{t("Renseigne le prix d'achat de tes fournitures dans Stock › Fournitures : il remplacera ces montants, envoi par envoi.")}</p>
                </>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardContent className="grid gap-3" data-testid="tracking-carriers">
              <div className="grid gap-1">
                <CardTitle>{t("Suivi des colis")}</CardTitle>
                <CardDescription>{t("Chaque matin, les colis en route sont suivis chez le transporteur ; une vente livrée depuis 24 h passe en « avis à demander ». Sans transporteur relié, la livraison se note à la main dans la vente.")}</CardDescription>
              </div>
              <ul className="divide-y rounded-lg border text-sm">
                {([["LA_POSTE", "LAPOSTE_OKAPI_KEY", "Clé « Suivi » gratuite sur developer.laposte.fr"], ["MONDIAL_RELAY", "MONDIAL_RELAY_ENSEIGNE, MONDIAL_RELAY_PRIVATE_KEY", "Code enseigne et clé privée du compte Mondial Relay"]] as const).map(([carrier, env, hint]) => (
                  <li key={carrier} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5">
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">{carrierLabel(carrier)}</span>
                      {!carriers?.[carrier] && <span className="block text-xs text-muted-foreground">{t(hint)} · <Code className="text-[11px]">{env}</Code></span>}
                    </span>
                    {carriers && <Badge variant={carriers[carrier] ? "success" : "outline"}>{carriers[carrier] ? t("Relié") : t("Non relié")}</Badge>}
                  </li>
                ))}
              </ul>
              <p className="text-xs text-muted-foreground">{t("Les autres transporteurs (USPS, UPS, FedEx, Royal Mail, Evri, Deutsche Post, DHL, Canada Post, Australia Post) sont reconnus à leur numéro de suivi et ont leur lien de suivi sur la vente ; la livraison s'y note à la main.")}</p>
              <p className="text-xs text-muted-foreground">{t("Les identifiants se renseignent dans les variables d'environnement du déploiement (Vercel), jamais dans l'application.")}</p>
            </CardContent>
          </Card>
          {JSON.stringify(form) !== JSON.stringify(saved) && (
            <SaveBar submit message={t("Frais d'envoi modifiés")} saveLabel={t("Enregistrer les frais")} saving={saving} disabled={!valid} onDiscard={() => setForm(saved)} />
          )}
        </form>
      )}
    </Page>
  );
}

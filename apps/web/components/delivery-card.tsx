"use client";

import { Check, Copy, ExternalLink, MessageSquareHeart, Pencil, RefreshCw, Send, Truck, Undo2 } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, Eyebrow } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Code, Spinner } from "@/components/ui/misc";
import type { MenuAction } from "@/components/ui/actions-menu";
import { api, ApiError } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { t } from "@/lib/i18n";
import { carrierChoices, carrierLabel, DELIVERY_LABEL, DELIVERY_VARIANT, detectCarrier, reviewMessage, trackingUrl } from "@/lib/sales";
import type { Carrier, OrderDetail } from "@/lib/types";

/** Étape suivante d'une vente, en bouton principal en haut à droite de la page. */
export interface NextStep {
  key: string;
  label: string;
  icon: ReactNode;
  onSelect: () => void;
  disabled?: boolean;
  /** L'action est en cours : le bouton montre un indicateur d'attente. */
  busy?: boolean;
  testId?: string;
}

const channelLabel = (channel: string) => (channel === "ebay" ? "eBay" : channel === "cardtrader" ? "CardTrader" : channel);

/** Longueur d'un message à l'acheteur sur eBay (texte brut). */
const REVIEW_MAX_LENGTH = 2000;

/** La demande d'avis part par la messagerie du canal : les ventes eBay (#201). Les autres se copient. */
const canSendReview = (order: OrderDetail) => order.channel === "ebay";

/**
 * Suivi d'une vente remise : état partagé entre la carte Livraison (ce qu'on lit et ce qu'on édite : suivi, message
 * d'avis) et les actions de l'en-tête de la vente (étape suivante et menu « Actions »).
 */
export function useDelivery(order: OrderDetail | null | undefined, onChange: (order: OrderDetail) => void) {
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [connected, setConnected] = useState<Record<string, boolean> | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const shipped = order?.stage === "SHIPPED" && !!order.shipment;
  const buyerName = order?.buyerName ?? null;

  useEffect(() => {
    if (!shipped) return;
    api.trackingStatus().then((r) => setConnected(r.carriers)).catch(() => setConnected({}));
    api.appSettings().then((s) => setMessage(reviewMessage(s.reviewMessage ?? "", buyerName, s.seller.name))).catch(() => setMessage(reviewMessage("", buyerName, "")));
  }, [shipped, buyerName]);

  async function run(key: string, action: () => Promise<OrderDetail | unknown>, done?: string) {
    if (!order) return false;
    setBusy(key);
    try {
      const result = await action();
      if (result && typeof result === "object" && "id" in result) onChange(result as OrderDetail);
      else onChange(await api.order(order.id));
      if (done) toast.success(done);
      return true;
    } catch (e) {
      toast.error((e as Error).message);
      // Demande déjà faite (depuis un autre onglet, par exemple) : la vente se met à jour.
      if (e instanceof ApiError && e.code === "REVIEW_ALREADY_REQUESTED") void api.order(order.id).then(onChange).catch(() => undefined);
      return false;
    } finally {
      setBusy(null);
    }
  }

  /** Étape suivante et autres actions de la vente remise ; rien avant la remise. */
  function actions(disabled: boolean): { next: NextStep | null; menu: MenuAction[] } {
    if (!order || !shipped) return { next: null, menu: [] };
    const shipment = order.shipment!;
    const inPerson = shipment.mode === "HAND_DELIVERY";
    const delivered = shipment.status === "DELIVERED";
    const requested = !!shipment.reviewRequestedAt;
    const reviewDue = order.delivery?.reviewDue ?? false;
    const url = shipment.tracking ? trackingUrl(shipment.carrier, shipment.tracking, order.addressLines) : null;
    const automatic = shipment.carrier && shipment.carrier !== "OTHER" && connected?.[shipment.carrier];
    const off = disabled || busy !== null;

    const markDelivered = { key: "delivered", label: t("Marquer comme livrée"), icon: <Check />, testId: "mark-delivered", disabled: off, busy: busy === "delivered",
      onSelect: () => void run("delivered", () => api.markDelivered(order.id), t("Livraison notée")) };
    const markReview = { key: "review", label: t("Noter la demande d'avis"), icon: <MessageSquareHeart />, testId: "review-requested", disabled: off, busy: busy === "review",
      onSelect: () => void run("review", () => api.markReviewRequested(order.id, true), t("Demande d'avis notée")) };
    // Vente eBay : le message affiché part à l'acheteur par la messagerie eBay, et la demande est notée (#201).
    const sendable = canSendReview(order);
    const simulated = order.externalId.startsWith("SIM-");
    const sendReview = { key: "send-review", label: t("Envoyer la demande d'avis"), icon: <Send />, testId: "review-send", busy: busy === "review",
      disabled: off || !message?.trim() || (message?.trim().length ?? 0) > REVIEW_MAX_LENGTH,
      onSelect: () => void run("review", () => api.sendReviewRequest(order.id, message ?? "", t("Un petit avis sur votre commande ?")),
        simulated ? t("Demande d'avis notée (simulation : rien n'est envoyé)") : t("Demande d'avis envoyée sur eBay")) };
    const reviewAction = sendable ? sendReview : markReview;
    const next = !delivered ? markDelivered : !requested && reviewDue ? reviewAction : null;

    const menu: MenuAction[] = [];
    if (url && !inPerson) menu.push({ key: "track", label: delivered ? t("Voir le suivi") : t("Suivre le colis"), icon: <ExternalLink />, href: url });
    if (automatic && !delivered) menu.push({ key: "refresh", label: t("Actualiser le suivi"), icon: <RefreshCw />, disabled: off, onSelect: () => void run("refresh", () => api.refreshTracking(), t("Suivi actualisé")) });
    if (!inPerson && !editing) menu.push({ key: "tracking", label: t("Modifier le suivi"), icon: <Pencil />, movesFocus: true, onSelect: () => setEditing(true) });
    if (delivered && !requested) {
      menu.push({ key: "copy", label: t("Copier le message d'avis"), icon: <Copy />, disabled: message === null,
        onSelect: () => { void navigator.clipboard.writeText(message ?? "").then(() => toast.success(t("Message copié"))); } });
      if (!reviewDue) menu.push(reviewAction);
      // Déjà écrit à l'acheteur depuis eBay : la demande se note sans rien envoyer.
      if (sendable) menu.push(markReview);
    }
    if (requested) menu.push({ key: "unreview", label: t("Annuler la demande d'avis"), icon: <Undo2 />, disabled: off,
      onSelect: () => void run("review", () => api.markReviewRequested(order.id, false), t("Demande d'avis annulée")) });
    return { next, menu };
  }

  return { busy, editing, setEditing, message, setMessage, connected, run, actions };
}

export type Delivery = ReturnType<typeof useDelivery>;

/**
 * Après la remise : où en est le colis (transporteur, numéro, dernier événement, livraison), et la demande d'avis à
 * l'acheteur, due 24 h après la livraison, avec un message modifiable : envoyé par la messagerie eBay pour une vente
 * eBay, à copier sinon. Les actions sont en haut de la page.
 */
export function DeliveryCard({ order, delivery: d }: { order: OrderDetail; delivery: Delivery }) {
  const shipment = order.shipment!;
  const inPerson = shipment.mode === "HAND_DELIVERY";
  const automatic = shipment.carrier && shipment.carrier !== "OTHER" && d.connected?.[shipment.carrier];
  const delivered = shipment.status === "DELIVERED";
  const reviewDue = order.delivery?.reviewDue ?? false;
  const deliveredAt = shipment.deliveredAt ? new Date(shipment.deliveredAt) : null;
  const reviewFrom = deliveredAt ? new Date(deliveredAt.getTime() + 24 * 3600 * 1000) : null;

  return (
    <Card data-testid="delivery-card">
      <CardContent className="grid gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Eyebrow className="flex items-center gap-1.5"><Truck className="size-3.5" aria-hidden /> {inPerson ? t("Remise") : t("Livraison")}</Eyebrow>
          <Badge variant={DELIVERY_VARIANT[shipment.status] ?? "outline"} data-testid="delivery-status">{t(DELIVERY_LABEL[shipment.status] ?? shipment.status)}</Badge>
        </div>

        {!inPerson && (
          d.editing ? (
            <TrackingForm order={order} busy={d.busy === "tracking"} onCancel={() => d.setEditing(false)}
              onSubmit={(input) => void d.run("tracking", () => api.updateTracking(order.id, input), t("Suivi mis à jour")).then((ok) => ok && d.setEditing(false))} />
          ) : (
            <div className="grid gap-1.5 text-sm">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                {shipment.tracking ? <Code className="font-semibold" data-testid="delivery-tracking">{shipment.tracking}</Code> : <span className="text-muted-foreground">{t("Sans numéro de suivi")}</span>}
                {shipment.carrier && <span className="text-muted-foreground">· {carrierLabel(shipment.carrier)}</span>}
              </div>
              {shipment.trackingEvent && (
                <p className="text-[13px]">
                  {shipment.trackingEvent}
                  {shipment.trackingEventAt && <span className="text-muted-foreground"> · {formatDateTime(shipment.trackingEventAt)}</span>}
                </p>
              )}
              {!delivered && <p className="text-xs text-muted-foreground">
                {automatic
                  ? shipment.trackingCheckedAt ? t("Suivi automatique, vérifié le {date}.", { date: formatDateTime(shipment.trackingCheckedAt) }) : t("Suivi automatique : vérifié chaque matin.")
                  : shipment.carrier && shipment.carrier !== "OTHER" ? t("Suivi automatique non relié pour ce transporteur : note la livraison à la main.") : t("Note la livraison à la main une fois le colis reçu.")}
              </p>}
            </div>
          )
        )}

        {shipment.handoverConfirmedAt && (
          <p className="text-xs text-muted-foreground">
            {inPerson ? t("Remise le {date}", { date: formatDateTime(shipment.handoverConfirmedAt) }) : t("Déposée le {date}", { date: formatDateTime(shipment.handoverConfirmedAt) })}
            {deliveredAt && !inPerson && ` · ${t("livrée le {date}", { date: formatDateTime(deliveredAt.toISOString()) })}`}
            {shipment.channelNotifiedAt && ` · ${t("marquée expédiée sur {channel}", { channel: channelLabel(order.channel) })}`}
          </p>
        )}
        {/* Le canal n'a pas encore pris l'envoi (#311) : la synchronisation horaire retente. */}
        {!shipment.channelNotifiedAt && shipment.channelNotifyError && (
          <Alert variant="warning" data-testid="channel-notify-error">
            {t("Pas encore marquée expédiée sur {channel} : {error} Nouvel essai à chaque synchronisation.", { channel: channelLabel(order.channel), error: shipment.channelNotifyError })}
          </Alert>
        )}

        {/* Une vente remboursée n'a plus d'avis à demander (#199). */}
        {delivered && !order.refundedAt && (
          <section className="grid gap-3 border-t pt-4" aria-label={t("Demande d'avis")} data-testid="review-panel">
            <h3 className="flex items-center gap-2 text-sm font-semibold"><MessageSquareHeart className="size-4 text-brand" aria-hidden /> {t("Demande d'avis")}</h3>
            {shipment.reviewRequestedAt ? (
              <Badge variant="success" className="justify-self-start">{t("Demandé le {date}", { date: formatDateTime(shipment.reviewRequestedAt) })}</Badge>
            ) : (
              <>
                {reviewDue
                  ? <Alert variant="info">{t("Livrée depuis plus de 24 h : c'est le bon moment pour demander un avis.")}</Alert>
                  : reviewFrom && <p className="text-xs text-muted-foreground">{t("À demander à partir du {date}, 24 h après la livraison.", { date: formatDateTime(reviewFrom.toISOString()) })}</p>}
                {d.message !== null && (
                  <Field label={t("Message à envoyer")}
                    hint={canSendReview(order)
                      ? d.message.trim().length > REVIEW_MAX_LENGTH
                        ? t("{n} caractères : eBay en accepte 2 000 au plus.", { n: d.message.trim().length })
                        : t("Envoyé à l'acheteur par la messagerie eBay : texte simple, sans lien ni coordonnées.")
                      : order.channel === "direct" ? t("Par message ou e-mail à l'acheteur.") : t("Par la messagerie de {channel}.", { channel: order.channel === "cardtrader" ? "CardTrader" : order.channel })}>
                    <Textarea value={d.message} onChange={(e) => d.setMessage(e.target.value)} className="min-h-32 text-sm" data-testid="review-message" />
                  </Field>
                )}
              </>
            )}
          </section>
        )}
      </CardContent>
    </Card>
  );
}

/** Numéro de suivi et transporteur, à corriger : ouvert depuis « Modifier le suivi » du menu « Actions ». */
function TrackingForm({ order, busy, onCancel, onSubmit }: {
  order: OrderDetail;
  busy: boolean;
  onCancel: () => void;
  onSubmit: (input: { tracking: string | null; carrier: Carrier | null }) => void;
}) {
  const shipment = order.shipment!;
  const [tracking, setTracking] = useState(shipment.tracking ?? "");
  const [carrier, setCarrier] = useState<Carrier | "">(shipment.carrier ?? "");
  return (
    <form className="grid gap-3" data-testid="tracking-form" onSubmit={(e) => {
      e.preventDefault();
      onSubmit({ tracking: tracking.trim() || null, carrier: carrier || null });
    }}>
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_12rem]">
        <Field label={t("Numéro de suivi")}>
          <Input value={tracking} onChange={(e) => { setTracking(e.target.value); const d = detectCarrier(e.target.value); if (d) setCarrier(d); }} className="font-mono" autoCapitalize="characters" autoFocus />
        </Field>
        <Field label={t("Transporteur")}>
          <Select value={carrier} onChange={(e) => setCarrier(e.target.value as Carrier | "")}>
            <option value="">{t("Inconnu")}</option>
            {carrierChoices().map((c) => <option key={c} value={c}>{carrierLabel(c)}</option>)}
          </Select>
        </Field>
      </div>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={busy}>{busy ? <Spinner /> : <Check />} {t("Enregistrer")}</Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>{t("Annuler")}</Button>
      </div>
    </form>
  );
}

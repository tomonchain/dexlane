"use client";

import { Send } from "lucide-react";
import { useState } from "react";
import { publishError, publishedToast } from "@/components/schedule-panel";
import { api } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import { t, tn } from "@/lib/i18n";
import type { ChannelId, ChannelState } from "@/lib/types";
import { composeMissingVisuals } from "@/lib/visuals";
import { Button } from "./ui/button";
import { Field, Select } from "./ui/input";
import { Spinner } from "./ui/misc";
import { Modal } from "./ui/modal";

/**
 * Publie tout de suite des cartes prêtes sur un canal actif (#184), sans passer par le planning. Les visuels d'annonce
 * manquants sont composés d'abord, comme pour une mise en ligne planifiée.
 */
export function PublishNowModal({ channels, offerIds, scope, onClose, onPublished }: {
  channels: ChannelState[];
  offerIds: string[];
  /** Ce que désigne la sélection, pour le sous-titre (le nom de la carte). */
  scope?: string;
  onClose: () => void;
  onPublished: () => void;
}) {
  const [channel, setChannel] = useState<ChannelId>(channels[0]!.id);
  const [busy, setBusy] = useState(false);
  const [preparing, setPreparing] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const current = channels.find((c) => c.id === channel) ?? channels[0]!;

  async function publish() {
    setBusy(true);
    setError(null);
    try {
      await composeMissingVisuals(offerIds, (done, total) => setPreparing({ done, total })).catch(() => 0);
      setPreparing(null);
      const r = await api.publishNow({ offerIds, channel });
      publishedToast(r);
      onPublished();
    } catch (e) {
      setError(publishError(e));
      setBusy(false);
      setPreparing(null);
    }
  }

  return (
    <Modal
      title={t("Publier maintenant")}
      description={scope ?? tn(offerIds.length, "{n} carte sélectionnée", "{n} cartes sélectionnées")}
      onClose={onClose}
    >
      {channels.length > 1 && (
        <Field label={t("Canal")}>
          <Select value={channel} onChange={(e) => setChannel(e.target.value as ChannelId)}>
            {channels.map((c) => <option key={c.id} value={c.id}>{c.label}{c.mode === "SIMULATION" ? t(" (simulation)") : ""}</option>)}
          </Select>
        </Field>
      )}
      <p className="rounded-md bg-muted/50 px-3 py-2 text-sm" data-testid="publish-summary">
        {current.mode === "SIMULATION"
          ? t("Simulation sur {channel} : l'annonce est créée ici, rien n'est publié pour de vrai.", { channel: current.label })
          : tn(offerIds.length, "La carte part tout de suite sur {channel}.", "Les {n} cartes partent tout de suite sur {channel}.", { channel: current.label })}
      </p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button size="lg" onClick={publish} disabled={busy}>
        {busy ? <Spinner className="text-primary-foreground" /> : <Send />}{" "}
        {preparing
          ? t("Préparation des photos {done} / {total}…", { done: preparing.done, total: preparing.total })
          : offerIds.length > 1
            ? t("Publier les {n} cartes sur {channel}", { n: formatNumber(offerIds.length), channel: current.label })
            : t("Publier sur {channel}", { channel: current.label })}
      </Button>
    </Modal>
  );
}

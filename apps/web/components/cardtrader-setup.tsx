"use client";

import { LogOut, SearchCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { BetaBadge } from "@/components/beta";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/misc";
import { api } from "@/lib/api";
import { languageName } from "@/lib/catalog";
import { formatDateTime } from "@/lib/format";
import { t, tn } from "@/lib/i18n";
import type { CardTraderConnection, CardTraderCoverage } from "@/lib/types";

const REASONS: Record<CardTraderCoverage["unmatched"][number]["reason"], string> = {
  NO_EXPANSION: "série absente de CardTrader",
  NO_BLUEPRINT: "carte introuvable dans sa série",
  LANGUAGE: "langue non proposée pour cette carte",
};
/** Le contrôle lit quelques séries par appel : au-delà de ce nombre de relances, on s'arrête et on le dit. */
const MAX_PASSES = 60;

/**
 * Le compte CardTrader du vendeur (#258, en test) : son jeton personnel, collé ici, puis le contrôle des cartes du
 * stock face au catalogue de CardTrader. Connecté, le canal peut passer en réel.
 */
export function CardTraderSetup({ onChanged }: { onChanged: () => void }) {
  const [connection, setConnection] = useState<CardTraderConnection | null>(null);
  const [token, setToken] = useState("");
  const [coverage, setCoverage] = useState<CardTraderCoverage | null>(null);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.cardTraderConnection().then(setConnection).catch((e: Error) => setError(e.message));
  }, []);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const connect = () => run(async () => {
    const next = await api.cardTraderConnect(token.trim());
    setConnection(next);
    setToken("");
    onChanged();
    toast.success(t("Compte CardTrader connecté"));
  });
  const disconnect = () => run(async () => {
    setConnection(await api.cardTraderDisconnect());
    setCoverage(null);
    onChanged();
    toast.success(t("Compte CardTrader déconnecté"));
  });
  const check = () => run(async () => {
    setChecking(true);
    try {
      for (let pass = 0; pass < MAX_PASSES; pass++) {
        const next = await api.cardTraderCoverage();
        setCoverage(next);
        if (next.pending === 0) break;
      }
    } finally {
      setChecking(false);
    }
  });

  if (!connection) return error ? <Alert variant="destructive">{error}</Alert> : <div className="flex justify-center py-2"><Spinner /></div>;
  const account = connection.account;

  return (
    <div className="grid gap-3 rounded-lg bg-muted/40 px-3 py-3 text-sm" data-testid="cardtrader-setup">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">{t("Compte CardTrader")}</h3>
        <BetaBadge />
      </div>
      {error && <Alert variant="destructive">{error}</Alert>}
      {!account ? (
        <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); void connect(); }}>
          <p className="text-muted-foreground">{t("Colle le jeton d'accès de ton compte CardTrader : il est vérifié auprès de CardTrader, puis gardé chiffré. Il ne s'affiche plus ensuite.")}</p>
          <Field label={t("Jeton CardTrader")}>
            <Input type="password" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" spellCheck={false} data-testid="cardtrader-token" />
          </Field>
          <div><Button type="submit" disabled={busy || token.trim().length < 20}>{busy ? <Spinner /> : null} {t("Connecter le compte")}</Button></div>
        </form>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="success">{t("Connecté")}</Badge>
            <span className="font-medium">{account.username ?? "CardTrader"}</span>
            <span className="text-xs text-muted-foreground">{t("depuis le {date}", { date: formatDateTime(account.connectedAt) })}</span>
          </div>
          <p className="text-muted-foreground">{t("Passe le canal en « Réel » pour publier tes cartes sur CardTrader : prix et quantités suivent ton stock, et les commandes payées arrivent dans Ventes. L'import des commandes est en rodage : vérifie ta première vente CardTrader. Les lots et les cartes gradées n'y vont pas encore.")}</p>
          {coverage && (
            <div className="grid gap-2" data-testid="cardtrader-coverage">
              {coverage.cards === 0
                ? <p>{t("Aucune carte en stock à vérifier.")}</p>
                : <p className="font-medium">{t("Fiche CardTrader trouvée pour {matched} des {cards} cartes différentes du stock.", { matched: coverage.matched, cards: coverage.cards })}</p>}
              {checking && coverage.pending > 0 && <p className="text-muted-foreground">{tn(coverage.pending, "Lecture du catalogue de CardTrader : encore {n} série…", "Lecture du catalogue de CardTrader : encore {n} séries…")}</p>}
              {!checking && coverage.pending > 0 && <p className="text-muted-foreground">{t("Le contrôle n'est pas terminé : relance-le pour lire les séries restantes.")}</p>}
              {coverage.unmatched.length > 0 && (
                <>
                  <p className="text-muted-foreground">{tn(coverage.unmatchedCount, "{n} carte sans fiche :", "{n} cartes sans fiche :")}</p>
                  <ul className="grid gap-1">
                    {coverage.unmatched.map((card) => (
                      <li key={card.variantId} className="flex flex-wrap items-baseline justify-between gap-x-3">
                        <span>{card.name} <span className="text-muted-foreground">{[card.setName, card.number].filter(Boolean).join(" ")} · {languageName(card.language)}</span></span>
                        <span className="text-xs text-muted-foreground">{t(REASONS[card.reason])}</span>
                      </li>
                    ))}
                  </ul>
                  {coverage.unmatchedCount > coverage.unmatched.length && (
                    <p className="text-xs text-muted-foreground">{tn(coverage.unmatchedCount - coverage.unmatched.length, "et {n} autre", "et {n} autres")}</p>
                  )}
                </>
              )}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={check} disabled={busy}>{checking ? <Spinner /> : <SearchCheck />} {t("Vérifier mes cartes")}</Button>
            <Button variant="ghost" onClick={disconnect} disabled={busy}><LogOut /> {t("Déconnecter")}</Button>
          </div>
        </>
      )}
    </div>
  );
}

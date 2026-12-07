"use client";

import { ExternalLink, RefreshCw } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/misc";
import { dateFormat, formatDateTime, formatNumber } from "@/lib/format";
import { t, tn } from "@/lib/i18n";
import type { EbayProfile } from "@/lib/types";

/** Les initiales d'un nom de boutique ou d'un pseudo, à la place d'un logo. */
function initials(name: string): string {
  const words = name.split(/[\s._-]+/).filter(Boolean);
  const letters = words.length > 1 ? `${[...words[0]!][0]}${[...words[1]!][0]}` : [...(words[0] ?? "")].slice(0, 2).join("");
  return letters.toUpperCase() || "eB";
}

/** Le logo de la boutique, servi par eBay ; sans logo (ou s'il ne se charge pas), les initiales. */
function StoreLogo({ src, name }: { src: string | null; name: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  const frame = "size-12 shrink-0 rounded-lg ring-1 ring-border";
  if (!src || failed === src) {
    return <span aria-hidden className={`${frame} grid place-items-center bg-brand-soft text-sm font-semibold text-primary`} data-testid="ebay-profile-initials">{initials(name)}</span>;
  }
  return <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(src)} className={`${frame} bg-white object-contain`} data-testid="ebay-profile-logo" />;
}

/**
 * Ce qu'eBay montre du vendeur (#283) : sa boutique ou son pseudo, son statut, ses évaluations, son ancienneté, et le
 * lien vers sa page. `profile` est null tant qu'aucun relevé n'a abouti : la carte propose alors de le lancer.
 */
export function EbayProfileCard({ profile, username, busy, onRefresh }: {
  profile: EbayProfile | null;
  /** Pseudo gardé à la connexion, quand le profil n'est pas encore relevé. */
  username: string | null;
  busy: boolean;
  onRefresh: () => void;
}) {
  const pseudo = profile?.username ?? username;
  const store = profile?.store ?? null;
  const title = store?.name ?? pseudo ?? t("Compte eBay");
  // Sous le nom de la boutique : le pseudo, et la raison sociale quand elle dit autre chose.
  const subtitle = [store?.name ? pseudo : null, profile?.businessName && profile.businessName !== title ? profile.businessName : null].filter(Boolean).join(" · ");
  const facts = profile ? [
    profile.feedbackScore !== null && tn(profile.feedbackScore, "{n} évaluation", "{n} évaluations"),
    profile.positiveFeedbackPercent !== null && t("{percent} positifs", { percent: formatNumber(profile.positiveFeedbackPercent / 100, { style: "percent", maximumFractionDigits: 1 }) }),
    profile.registeredAt && t("membre depuis {year}", { year: dateFormat({ year: "numeric" }).format(new Date(profile.registeredAt)) }),
  ].filter(Boolean) : [];

  return (
    <div className="grid gap-3 rounded-lg bg-muted/40 p-3" data-testid="ebay-profile">
      <div className="flex items-start gap-3">
        <StoreLogo src={store?.logoUrl ?? null} name={title} />
        <div className="grid min-w-0 flex-1 gap-0.5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="min-w-0 truncate font-semibold" data-testid="ebay-profile-name">{title}</span>
            {profile?.accountType && <Badge variant="outline">{t(profile.accountType === "BUSINESS" ? "Professionnel" : "Particulier")}</Badge>}
          </div>
          {subtitle && <p className="truncate text-xs text-muted-foreground">{subtitle}</p>}
          {facts.length > 0 && <p className="text-muted-foreground" data-testid="ebay-profile-facts">{facts.join(" · ")}</p>}
          {store?.description && <p className="line-clamp-2 text-xs text-muted-foreground">{store.description}</p>}
          {!profile && <p className="text-muted-foreground">{t("Le profil n'a pas encore été relevé chez eBay.")}</p>}
        </div>
      </div>
      {profile?.url && (
        <a href={profile.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 justify-self-start font-medium text-primary underline-offset-2 hover:underline" data-testid="ebay-profile-link">
          {store?.url ? t("Voir la boutique") : t("Voir le profil eBay")} <ExternalLink className="size-3.5" aria-hidden />
        </a>
      )}
      {/* Le relevé : sa date, et de quoi le refaire, sans prendre le pas sur le reste. */}
      <div className="-my-1 flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span data-testid="ebay-profile-fetched">
          {profile && <>{t("Relevé le {date}", { date: formatDateTime(profile.fetchedAt) })}{profile.missing.length > 0 && ` · ${t("partiel")}`}</>}
        </span>
        <Button variant="ghost" size="sm" onClick={onRefresh} disabled={busy} aria-label={t("Actualiser le profil eBay")} className="-mr-2 h-8 px-2 text-xs text-muted-foreground [&_svg:not([class*='size-'])]:size-3.5">
          {busy ? <Spinner /> : <RefreshCw />} {t("Actualiser")}
        </Button>
      </div>
    </div>
  );
}

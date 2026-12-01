"use client";

import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";

/*
 * Photo de profil de l'utilisateur connecté (#189), partagée par la barre latérale, la feuille « Plus » et la page
 * Compte : un changement fait sur Compte s'affiche aussitôt partout.
 */

/** undefined : pas encore chargée ; null : pas de photo. */
let mine: string | null | undefined;
let loading = false;
const listeners = new Set<() => void>();

export function setMyAvatar(url: string | null) {
  mine = url;
  for (const listener of listeners) listener();
}

/** `enabled` : faux sur les écrans sans session (connexion, assistant), où il n'y a rien à lire. */
export function useMyAvatar(enabled = true): string | null {
  const value = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => mine ?? null,
    () => null,
  );
  useEffect(() => {
    if (!enabled || mine !== undefined || loading) return;
    loading = true;
    api.account()
      .then((a) => setMyAvatar(a.avatar ?? null))
      .catch(() => undefined)
      .finally(() => (loading = false));
  }, [enabled]);
  return enabled ? value : null;
}

/** La photo, ronde ; sans photo (ou si elle ne se charge pas), `fallback`. */
export function UserAvatar({ src, className, fallback = null, alt = "" }: { src: string | null; className?: string; fallback?: ReactNode; alt?: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (!src || failed === src) return <>{fallback}</>;
  return <img src={src} alt={alt} onError={() => setFailed(src)} className={cn("shrink-0 rounded-full bg-muted object-cover", className)} data-testid="user-avatar" />;
}

"use client";

import { useSyncExternalStore } from "react";

/** Un emplacement du gabarit où une page vient placer ses boutons (portail React). */
function slotStore() {
  let slot: HTMLElement | null = null;
  const listeners = new Set<() => void>();
  return {
    set(el: HTMLElement | null) {
      if (slot === el) return;
      slot = el;
      for (const listener of listeners) listener();
    },
    use(): HTMLElement | null {
      return useSyncExternalStore(
        (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        () => slot,
        () => null,
      );
    },
  };
}

/**
 * Emplacement des actions de la page, en haut à droite du contenu (dans l'en-tête de page) : les barres d'action
 * (`ActionBar`, `SaveBar`) s'y placent toutes, pour que les boutons d'une page soient toujours au même endroit.
 * L'en-tête enregistre son emplacement ; une page sans en-tête garde la barre en bas de l'écran.
 */
const pageActions = slotStore();
export const setPageActionsSlot = pageActions.set;
export const usePageActionsSlot = pageActions.use;

/**
 * Coin en haut à droite de l'écran, sur téléphone : à côté de la recherche, une page y place un bouton rond
 * (l'ajout de cartes, #183).
 */
const mobileCorner = slotStore();
export const setMobileCornerSlot = mobileCorner.set;
export const useMobileCornerSlot = mobileCorner.use;

/**
 * Bandeau en haut de l'écran, sur toute la largeur du contenu (hors barre latérale) : une page en test y place son
 * bandeau « En chantier » (#278).
 */
const topBanner = slotStore();
export const setTopBannerSlot = topBanner.set;
export const useTopBannerSlot = topBanner.use;

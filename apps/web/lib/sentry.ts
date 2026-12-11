import type { ErrorEvent } from "@sentry/nextjs";

/*
 * Envoi des erreurs à Sentry (#330), seulement si l'installation a défini SENTRY_DSN : sans la variable, ni le serveur
 * ni le navigateur ne chargent Sentry. Rien de personnel ne part : ni cookies, ni en-têtes, ni adresse IP, ni compte.
 * Pas de traces de performance ni de replay : les erreurs seules.
 */

export const SENTRY_DSN_PUBLIC = process.env.NEXT_PUBLIC_SENTRY_DSN ?? "";

/** Retire d'un événement ce qui pourrait désigner une personne, au cas où une intégration l'aurait ajouté. */
export function scrubEvent(event: ErrorEvent): ErrorEvent {
  if (event.request) {
    delete event.request.cookies;
    delete event.request.headers;
    delete event.request.data;
    if (event.request.url) event.request.url = event.request.url.split("?")[0];
    delete event.request.query_string;
  }
  delete event.user;
  return event;
}

/** Réglages communs au serveur et au navigateur. */
export function sentryOptions(dsn: string) {
  return {
    dsn,
    environment: process.env.NEXT_PUBLIC_VERCEL_ENV || process.env.VERCEL_ENV || process.env.NODE_ENV,
    release: process.env.NEXT_PUBLIC_APP_VERSION ? `dexlane@${process.env.NEXT_PUBLIC_APP_VERSION}` : undefined,
    sendDefaultPii: false,
    tracesSampleRate: 0,
    // Avertissements que Node écrit sur la sortie d'erreur au démarrage d'une instance : pas des erreurs de Dexlane.
    ignoreErrors: ["ExperimentalWarning"],
    beforeSend: scrubEvent,
  };
}

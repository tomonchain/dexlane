import { SENTRY_DSN_PUBLIC, sentryOptions } from "@/lib/sentry";

// Erreurs du navigateur vers Sentry si l'installation a défini SENTRY_DSN (#330). Chargé à la demande, après la page :
// sans la variable, aucun script Sentry n'est envoyé au navigateur.
if (SENTRY_DSN_PUBLIC) {
  void import("@sentry/nextjs").then((Sentry) => Sentry.init(sentryOptions(SENTRY_DSN_PUBLIC)));
}

import type { Instrumentation } from "next";
import { sentryOptions } from "@/lib/sentry";

/**
 * Erreurs du serveur vers Sentry si SENTRY_DSN est défini (#330). Les erreurs non rattrapées des requêtes passent par
 * onRequestError ; l'API et les tâches planifiées rattrapent les leurs et les écrivent avec console.error, que Sentry
 * relève aussi. Sans la variable, Sentry n'est pas chargé.
 */
export async function register() {
  const dsn = process.env.SENTRY_DSN;
  if (!dsn) return;
  const Sentry = await import("@sentry/nextjs");
  Sentry.init({ ...sentryOptions(dsn), integrations: [Sentry.captureConsoleIntegration({ levels: ["error"] })] });
}

export const onRequestError: Instrumentation.onRequestError = async (...args) => {
  if (!process.env.SENTRY_DSN) return;
  const { captureRequestError } = await import("@sentry/nextjs");
  captureRequestError(...args);
};

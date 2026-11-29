/**
 * Adresse publique du site : `DEXLANE_PUBLIC_URL` ou `NEXT_PUBLIC_SITE_URL`, sinon l'adresse du déploiement (preview) ou
 * de production sur Vercel, sinon l'adresse locale de développement.
 */
export function publicBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  if (env.DEXLANE_PUBLIC_URL) return env.DEXLANE_PUBLIC_URL;
  if (env.NEXT_PUBLIC_SITE_URL) return env.NEXT_PUBLIC_SITE_URL;
  if (env.VERCEL_ENV === "preview" && env.VERCEL_URL) return `https://${env.VERCEL_URL}`;
  if (env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${env.VERCEL_PROJECT_PRODUCTION_URL}`;
  return "http://localhost:3000";
}

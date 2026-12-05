import { createHash, createHmac, randomUUID } from "node:crypto";
import { betterAuth } from "better-auth";
import { admin } from "better-auth/plugins/admin";
import { Pool } from "pg";
import { OWNER_ACCOUNT_ID, withTx, type Db } from "@dexlane/db";
import { HttpError } from "./http";
import { emailConfig } from "@dexlane/email";
import { interfaceLocale } from "@dexlane/shared";
import type { Emails } from "./mailer";
import { initializeAccount } from "./new-account";
import { publicBaseUrl } from "./public-url";

/**
 * Comptes et sessions : BetterAuth (https://better-auth.com). Il tient les utilisateurs, leurs mots de passe, les
 * sessions (cookie httpOnly), la vérification de l'adresse e-mail, le mot de passe oublié et l'administration (rôles,
 * bannissement, « se connecter en tant que »). Ses routes sont servies sous /api/auth/*.
 *
 * Chaque utilisateur est rattaché à un compte (`accounts`, l'espace de données cloisonné par Postgres) : `accountId`.
 * Aujourd'hui, un utilisateur par compte ; plusieurs utilisateurs pourront partager un compte sans toucher aux données.
 */

export const MIN_PASSWORD_LENGTH = 10;

export { publicBaseUrl } from "./public-url";

/** Les autres adresses sous lesquelles ce déploiement répond (alias de branche et de production sur Vercel). */
const deploymentOrigins = (env: NodeJS.ProcessEnv = process.env) =>
  [env.VERCEL_URL, env.VERCEL_BRANCH_URL, env.VERCEL_PROJECT_PRODUCTION_URL].filter(Boolean).map((host) => `https://${host}`);

export interface AuthDeps {
  /** Base de données (hors cloisonnement) : création du compte d'un nouvel utilisateur. */
  sql: Db;
  databaseUrl: string;
  /** Adresse publique du site : liens des e-mails, origine de confiance, cookies. */
  baseUrl: string;
  /** Secret du serveur : la clé de signature des cookies en est dérivée. */
  token: string;
  /** E-mails (#156) : envoi immédiat des liens qui bloquent un parcours, file pour le reste. */
  emails: Emails;
}

/**
 * L'adresse de la base telle que `pg` la reçoit (#273). Les hébergeurs donnent `sslmode=require` ; `pg` applique déjà à
 * `prefer`, `require` et `verify-ca` la vérification complète du certificat (`verify-full`), mais prévient à chaque
 * démarrage que cela changera dans sa prochaine version majeure. Le mode appliqué est donc écrit en clair : même
 * vérification, sans l'avertissement, et sans surprise à la mise à jour. Une adresse qui demande la compatibilité
 * libpq (`uselibpqcompat`) ou qui ne dit rien du SSL reste telle quelle.
 */
export function pgConnectionString(url: string): string {
  if (/[?&]uselibpqcompat=/.test(url)) return url;
  return url.replace(/([?&]sslmode=)(?:prefer|require|verify-ca)(?=&|$)/, "$1verify-full");
}

const tokenKey = (token: string) => createHash("sha256").update(token).digest("hex").slice(0, 24);
type AuthUser = { id: string; email: string; accountId?: string | null };

export function createAuth(deps: AuthDeps) {
  const { sql } = deps;
  return betterAuth({
    appName: "Dexlane",
    baseURL: deps.baseUrl,
    basePath: "/api/auth",
    secret: process.env.BETTER_AUTH_SECRET ?? createHmac("sha256", deps.token).update("dexlane-better-auth-v1").digest("base64url"),
    trustedOrigins: [new URL(deps.baseUrl).origin, ...deploymentOrigins()],
    // prepare/transaction : compatible avec un pooler en mode transaction (Neon, PgBouncer) ; petit pool pour le serverless.
    database: new Pool({ connectionString: pgConnectionString(deps.databaseUrl), max: 3, idleTimeoutMillis: 20_000 }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      maxPasswordLength: 200,
      // Le compte ne s'ouvre qu'une fois l'adresse vérifiée ; l'inscription ne dit jamais si une adresse est déjà prise.
      requireEmailVerification: true,
      autoSignIn: false,
      revokeSessionsOnPasswordReset: true,
      // Lien valable 30 minutes, une seule fois (BetterAuth efface le jeton à l'usage).
      resetPasswordTokenExpiresIn: emailConfig.links.passwordReset * 60,
      sendResetPassword: async ({ user, url, token }) => {
        const u = user as AuthUser;
        await deps.emails.sendNow({ template: "password_reset", key: tokenKey(token), accountId: u.accountId ?? null, userId: u.id, vars: {}, secret: { url } });
      },
      // Mot de passe réinitialisé : l'utilisateur en est prévenu (le changement depuis Compte passe par app.ts).
      onPasswordReset: async ({ user }) => {
        const u = user as AuthUser;
        await deps.emails.enqueue(sql, { template: "password_changed", key: randomUUID(), accountId: u.accountId ?? null, userId: u.id, vars: { at: new Date().toISOString() } });
      },
      // Au plus un avertissement par heure : s'inscrire en boucle avec l'adresse de quelqu'un ne le noie pas sous les e-mails.
      onExistingUserSignUp: async ({ user }) => {
        const u = user as AuthUser;
        await deps.emails.sendNow({
          template: "already_registered", key: `${u.id}:${new Date().toISOString().slice(0, 13)}`, accountId: u.accountId ?? null, userId: u.id,
          vars: { loginUrl: new URL("/login", deps.baseUrl).toString() },
        });
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      // Une connexion avec le bon mot de passe sur une adresse pas encore vérifiée renvoie un lien : l'e-mail perdu ou
      // expiré ne bloque plus le compte (#149). Un mauvais mot de passe n'envoie rien.
      sendOnSignIn: true,
      autoSignInAfterVerification: true,
      expiresIn: emailConfig.links.verifyEmail * 60,
      // Clé : le compte, l'adresse et le lien émis. Chaque demande est un événement : une connexion avant vérification
      // renvoie un lien (#149), même dans la seconde où le précédent est parti (le jeton serait alors identique).
      sendVerificationEmail: async ({ user, url, token }) => {
        const u = user as AuthUser;
        await deps.emails.sendNow({
          template: "verify_email", key: `${u.accountId ?? "-"}:${u.email.toLowerCase()}:${tokenKey(token)}:${Date.now()}`, accountId: u.accountId ?? null, userId: u.id, vars: {}, secret: { url },
        });
      },
    },
    user: {
      modelName: "auth_users",
      additionalFields: {
        // Le compte (espace de données) de l'utilisateur ; posé à la création, jamais par le client.
        accountId: { type: "string", required: false, input: false },
        // Forfait choisi et code du flyer saisis à l'inscription (indicatifs : pas encore de facturation).
        plan: { type: "string", required: false, input: true },
        signupCode: { type: "string", required: false, input: true },
        // Langue de l'utilisateur (#217) : celle de l'appareil à l'inscription, puis celle choisie dans Compte. Elle
        // décide de la langue des e-mails, et suit l'utilisateur d'un appareil à l'autre.
        locale: { type: "string", required: false, input: true },
      },
    },
    session: {
      modelName: "auth_sessions",
      expiresIn: 30 * 24 * 3600,
      updateAge: 24 * 3600,
    },
    account: { modelName: "auth_credentials" },
    verification: { modelName: "auth_verifications" },
    rateLimit: { enabled: process.env.NODE_ENV === "production", storage: "database", modelName: "auth_rate_limits", window: 60, max: 100 },
    advanced: {
      cookiePrefix: "dexlane",
      // Derrière le relais du serveur web : l'adresse du visiteur est celle qu'il transmet.
      ipAddress: { ipAddressHeaders: ["x-forwarded-for"] },
    },
    databaseHooks: {
      user: {
        create: {
          // Un nouvel utilisateur reçoit son propre compte, vide.
          before: async (user) => {
            // Une langue que l'application ne parle pas n'est pas gardée.
            const data = { ...user, locale: interfaceLocale((user as { locale?: unknown }).locale) };
            const existing = (user as { accountId?: string | null }).accountId;
            if (existing) return { data };
            const [account] = await sql<{ id: string }[]>`insert into accounts default values returning id`;
            await initializeAccount(sql, account!.id, { signupCode: (user as { signupCode?: string | null }).signupCode ?? null });
            return { data: { ...data, accountId: account!.id } };
          },
        },
        update: {
          before: async (user) => ("locale" in user ? { data: { ...user, locale: interfaceLocale((user as { locale?: unknown }).locale) } } : { data: user }),
        },
      },
    },
    plugins: [admin()],
  });
}

export type Auth = ReturnType<typeof createAuth>;

/** L'installation a-t-elle déjà son propriétaire (l'utilisateur du compte d'installation) ? */
export async function ownerExists(sql: Db): Promise<boolean> {
  const [row] = await sql`select 1 from auth_users where "accountId" = ${OWNER_ACCOUNT_ID} limit 1`;
  return !!row;
}

/**
 * Crée le propriétaire de l'installation, ou remplace son adresse et son mot de passe. Réservé au porteur du jeton
 * d'installation : c'est la première connexion, et la clé de secours. Le propriétaire est administrateur, son adresse
 * est tenue pour vérifiée, et ses sessions ouvertes auparavant sont fermées.
 */
export async function setupOwner(auth: Auth, sql: Db, input: { email: string; password: string }): Promise<void> {
  if (input.password.length < MIN_PASSWORD_LENGTH || input.password.length > 200) {
    throw new HttpError(422, "WEAK_PASSWORD", `password must be ${MIN_PASSWORD_LENGTH} to 200 characters long`);
  }
  const email = input.email.trim().toLowerCase();
  const ctx = await auth.$context;
  const hash = await ctx.password.hash(input.password);
  const [owner] = await sql<{ id: string }[]>`select id from auth_users where "accountId" = ${OWNER_ACCOUNT_ID} order by "createdAt" limit 1`;
  const [taken] = await sql<{ id: string }[]>`select id from auth_users where lower(email) = ${email}`;
  if (taken && taken.id !== owner?.id) throw new HttpError(409, "EMAIL_TAKEN", "this email address belongs to another account");

  // Écrit directement dans les tables de BetterAuth (leur schéma est celui de la migration 0033) : aucun e-mail de
  // vérification ne part, et le compte n'est pas créé par le crochet d'inscription.
  await withTx(sql, async (tx) => {
    if (!owner) {
      const id = randomUUID();
      await tx`
        insert into auth_users (id, name, email, "emailVerified", role, "accountId")
        values (${id}, ${email.split("@")[0]!}, ${email}, true, 'admin', ${OWNER_ACCOUNT_ID})`;
      await tx`
        insert into auth_credentials (id, "accountId", "providerId", "userId", password, "updatedAt")
        values (${randomUUID()}, ${id}, 'credential', ${id}, ${hash}, now())`;
    } else {
      await tx`update auth_users set email = ${email}, "emailVerified" = true, role = 'admin', "updatedAt" = now() where id = ${owner.id}`;
      await tx`update auth_credentials set password = ${hash}, "updatedAt" = now() where "userId" = ${owner.id} and "providerId" = 'credential'`;
      await tx`delete from auth_sessions where "userId" = ${owner.id}`;
    }
  });
  await sql`
    insert into audit_events (account_id, actor, action, entity, entity_id)
    values (${OWNER_ACCOUNT_ID}, 'owner', 'owner_setup', 'account', ${OWNER_ACCOUNT_ID})`;
}

/** Les comptes actifs (un utilisateur à l'adresse vérifiée, non banni) : ceux pour lesquels tournent les tâches planifiées. */
export async function activeAccountIds(sql: Db): Promise<string[]> {
  const rows = await sql<{ accountId: string }[]>`
    select "accountId" from auth_users
     where "accountId" is not null and "emailVerified" and coalesce(banned, false) = false
     group by "accountId" order by min("createdAt")`;
  return rows.map((r) => r.accountId);
}

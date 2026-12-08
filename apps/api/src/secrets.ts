import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { Hono } from "hono";
import { z } from "zod";
import { OWNER_ACCOUNT_ID, type Db } from "@dexlane/db";
import { apiEdition, type SecretDefinition } from "./edition";
import type { Env } from "./env";
import { HttpError, parseJsonBody } from "./http";
import { requireInstanceAdmin } from "./instance";

/*
 * Clés d'API saisies dans l'application (#137). Chacune remplace la variable d'environnement du même nom ; retirée, la
 * variable reprend. Gardées chiffrées (AES-256-GCM) dans `instance_secrets`, jamais renvoyées en clair : l'interface
 * voit seulement si une clé est posée, d'où elle vient, et ses derniers caractères.
 *
 * Le code lit ses clés dans `process.env` : les clés saisies y sont posées (relues toutes les 30 secondes au plus par
 * chaque instance), et `secretsVersion()` change quand l'une d'elles change, pour reconstruire ce qui en dépend (client
 * eBay, lecture des cartes, suivi des colis).
 */

export type { SecretDefinition };

/** Les clés que l'application sait utiliser, par service. L'édition en ajoute (crochet `secrets`). */
export const CORE_SECRETS: SecretDefinition[] = [
  { name: "ANTHROPIC_API_KEY", group: "Lecture des cartes", label: "Clé d'API Anthropic", kind: "secret", help: "console.anthropic.com › API keys. Sans elle, le scan ne marche pas." },
  { name: "EBAY_CLIENT_ID", group: "eBay", label: "App ID (Client ID)", kind: "text", help: "Jeu de clés de developer.ebay.com, du même environnement que ci-dessous." },
  { name: "EBAY_CLIENT_SECRET", group: "eBay", label: "Cert ID (Client Secret)", kind: "secret" },
  { name: "EBAY_RU_NAME", group: "eBay", label: "RuName", kind: "text", help: "Nom de l'URL de redirection déclarée dans « User tokens »." },
  { name: "EBAY_ENV", group: "eBay", label: "Environnement", kind: "choice", choices: ["sandbox", "production"], help: "Bac à sable par défaut ; production pour vendre." },
  { name: "EBAY_DELETION_TOKEN", group: "eBay", label: "Jeton de suppression de compte", kind: "secret", help: "Jeton de vérification déclaré chez eBay (Marketplace account deletion), 32 à 80 caractères." },
  { name: "RESEND_API_KEY", group: "E-mails", label: "Clé d'API Resend", kind: "secret" },
  { name: "EMAIL_FROM", group: "E-mails", label: "Expéditeur", kind: "text", help: "Adresse d'un domaine vérifié chez Resend, par exemple « Dexlane <notifications@mail.exemple.fr> »." },
  { name: "EMAIL_REPLY_TO", group: "E-mails", label: "Adresse de réponse", kind: "text", help: "Où arrivent les réponses aux e-mails, par exemple support@exemple.fr." },
  { name: "RESEND_WEBHOOK_SECRET", group: "E-mails", label: "Secret du webhook Resend", kind: "secret", help: "« Signing secret » (whsec_…) du webhook vers <adresse du site>/email/webhook : rebonds et plaintes." },
  { name: "SMTP_URL", group: "E-mails", label: "Serveur SMTP", kind: "secret", help: "À la place de Resend : smtps://utilisateur:mot-de-passe@smtp.exemple.fr:465." },
  { name: "SUPPORT_EMAIL", group: "E-mails", label: "Adresse du support", kind: "text", help: "Reçoit les demandes de Réglages › Support." },
  { name: "LAPOSTE_OKAPI_KEY", group: "Suivi des colis", label: "Clé La Poste (Okapi)", kind: "secret", help: "API Suivi v2, clé gratuite sur developer.laposte.fr." },
  { name: "MONDIAL_RELAY_ENSEIGNE", group: "Suivi des colis", label: "Code enseigne Mondial Relay", kind: "text" },
  { name: "MONDIAL_RELAY_PRIVATE_KEY", group: "Suivi des colis", label: "Clé privée Mondial Relay", kind: "secret" },
];

export const secretDefinitions = (): SecretDefinition[] => [...CORE_SECRETS, ...apiEdition.secrets];

// ───────────────────────── Chiffrement ─────────────────────────

/** Le jeton d'installation que l'API a reçu (createApp) : il sert de clé de chiffrement à défaut de DEXLANE_SECRETS_KEY. */
let installationToken: string | null = null;
export function useInstallationToken(token: string): void {
  installationToken = token;
}

/** Clé de chiffrement : `DEXLANE_SECRETS_KEY`, à défaut dérivée du jeton d'installation. */
function encryptionKey(env: Record<string, string | undefined> = BOOT_ENV): Buffer {
  const material = env.DEXLANE_SECRETS_KEY?.trim() || installationToken || env.DEXLANE_API_TOKEN?.trim();
  if (!material) throw new HttpError(503, "SECRETS_KEY_MISSING", "set DEXLANE_SECRETS_KEY (or DEXLANE_API_TOKEN) to store keys");
  return createHash("sha256").update(`dexlane-secrets:${material}`).digest();
}

export function encryptSecret(value: string, key = encryptionKey()): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString("base64url")).join(":");
}

/** null : illisible (clé de chiffrement changée, donnée abîmée). */
export function decryptSecret(ciphertext: string, key = encryptionKey()): string | null {
  try {
    const [iv, tag, data] = ciphertext.split(":").map((p) => Buffer.from(p, "base64url"));
    const decipher = createDecipheriv("aes-256-gcm", key, iv!);
    decipher.setAuthTag(tag!);
    return Buffer.concat([decipher.update(data!), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

// ───────────────────────── Surcouche de l'environnement ─────────────────────────

/** L'environnement du démarrage : ce que reprend une clé retirée de l'application. */
const BOOT_ENV: Record<string, string | undefined> = { ...process.env };
const REFRESH_MS = 30_000;
let loadedAt = 0;
let version = 0;
let applied = new Map<string, string>();
let unreadable: string[] = [];
let pending: Promise<void> | null = null;

/**
 * Les clés saisies dans l'application qui ne se déchiffrent plus (clé de chiffrement changée, #275) : le service qui en
 * dépend s'arrête comme s'il n'était pas configuré. Noms seulement, jamais de valeur. À jour après `refreshSecrets`.
 */
export const unreadableSecrets = (): string[] => unreadable;

/** Change chaque fois qu'une clé saisie dans l'application change : ce qui en dépend se reconstruit. */
export const secretsVersion = (): number => version;

/** Pose dans `process.env` les clés saisies dans l'application (déchiffrées), et rend les autres à l'environnement. */
async function load(root: Db): Promise<void> {
  const rows = await root<{ name: string; ciphertext: string }[]>`select name, ciphertext from instance_secrets`;
  let key: Buffer | null = null;
  try {
    key = encryptionKey();
  } catch {
    key = null;
  }
  const next = new Map<string, string>();
  const lost: string[] = [];
  for (const row of rows) {
    const value = key ? decryptSecret(row.ciphertext, key) : null;
    if (value !== null) next.set(row.name, value);
    else lost.push(row.name);
  }
  lost.sort();
  // Dit dans les journaux, à chaque instance qui démarre et quand la liste change, quelles clés ressaisir (#275).
  if (lost.join() !== unreadable.join() && lost.length > 0) {
    console.error(`[secrets] clés d'API illisibles, à ressaisir dans Réglages › Clés d'API (clé de chiffrement changée ?) : ${lost.join(", ")}`);
  }
  unreadable = lost;
  // Seules les clés saisies dans l'application sont posées ; une clé retirée rend la valeur du démarrage. Les autres
  // variables ne sont pas touchées.
  const known = new Set(secretDefinitions().map((d) => d.name));
  let changed = false;
  for (const name of new Set([...applied.keys(), ...next.keys()])) {
    if (!known.has(name)) continue;
    const value = next.has(name) ? next.get(name) : BOOT_ENV[name];
    if (process.env[name] !== value) {
      changed = true;
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
  applied = next;
  if (changed) version++;
  loadedAt = Date.now();
}

/** Relit les clés si la dernière lecture date de plus de 30 secondes (ou tout de suite avec `force`). */
export async function refreshSecrets(root: Db, force = false): Promise<void> {
  if (!force && Date.now() - loadedAt < REFRESH_MS) return;
  pending ??= load(root).finally(() => {
    pending = null;
  });
  await pending;
}

// ───────────────────────── Lecture et écriture ─────────────────────────

export interface SecretState {
  name: string;
  group: string;
  label: string;
  kind: SecretDefinition["kind"];
  help: string | null;
  choices: string[] | null;
  /** D'où vient la valeur en usage : saisie dans l'application, variable d'environnement, ou rien. */
  source: "app" | "environment" | null;
  /** Pour reconnaître la valeur sans la montrer : derniers caractères d'une clé, valeur entière d'un réglage non secret. */
  preview: string | null;
  /** Saisie dans l'application mais illisible (clé de chiffrement changée) : à ressaisir. */
  unreadable: boolean;
  updatedAt: Date | null;
  updatedBy: string | null;
}

const previewOf = (def: SecretDefinition, value: string) =>
  def.kind === "secret" ? (value.length >= 12 ? `…${value.slice(-4)}` : "") : value;

export async function listSecrets(root: Db): Promise<{ encryption: "dedicated" | "installation-token"; secrets: SecretState[] }> {
  const rows = await root<{ name: string; ciphertext: string; preview: string; updatedAt: Date; updatedBy: string | null }[]>`
    select name, ciphertext, preview, updated_at, updated_by from instance_secrets`;
  let key: Buffer | null = null;
  try {
    key = encryptionKey();
  } catch {
    key = null;
  }
  const secrets = secretDefinitions().map((def): SecretState => {
    const row = rows.find((r) => r.name === def.name);
    const readable = !!row && !!key && decryptSecret(row.ciphertext, key) !== null;
    const fromEnv = BOOT_ENV[def.name]?.trim() ? BOOT_ENV[def.name]! : null;
    return {
      name: def.name, group: def.group, label: def.label, kind: def.kind, help: def.help ?? null, choices: def.choices ?? null,
      source: readable ? "app" : fromEnv ? "environment" : null,
      preview: readable ? row!.preview : fromEnv ? previewOf(def, fromEnv) : null,
      unreadable: !!row && !readable,
      updatedAt: row?.updatedAt ?? null,
      updatedBy: row?.updatedBy ?? null,
    };
  });
  return { encryption: BOOT_ENV.DEXLANE_SECRETS_KEY?.trim() ? "dedicated" : "installation-token", secrets };
}

const valueBody = z.strictObject({ value: z.string().trim().min(1).max(2000).refine((v) => !/[\r\n]/.test(v), "one line") });

function definition(name: string): SecretDefinition {
  const def = secretDefinitions().find((d) => d.name === name);
  if (!def) throw new HttpError(404, "SECRET_NOT_FOUND", "unknown key");
  return def;
}

export async function setSecret(root: Db, name: string, value: string, actor: string): Promise<void> {
  const def = definition(name);
  if (def.choices && !def.choices.includes(value)) throw new HttpError(400, "INVALID_VALUE", `expected one of: ${def.choices.join(", ")}`);
  await root`
    insert into instance_secrets (name, ciphertext, preview, updated_by) values (${name}, ${encryptSecret(value)}, ${previewOf(def, value)}, ${actor})
    on conflict (name) do update set ciphertext = excluded.ciphertext, preview = excluded.preview, updated_at = now(), updated_by = excluded.updated_by`;
  // La trace dit qui a changé quelle clé, jamais sa valeur.
  await root`
    insert into audit_events (account_id, actor, action, entity, entity_id)
    values (${OWNER_ACCOUNT_ID}, ${actor}, 'secret_set', 'instance_secret', ${name})`;
  await refreshSecrets(root, true);
}

export async function removeSecret(root: Db, name: string, actor: string): Promise<void> {
  definition(name);
  const [row] = await root`delete from instance_secrets where name = ${name} returning name`;
  if (row) {
    await root`
      insert into audit_events (account_id, actor, action, entity, entity_id)
      values (${OWNER_ACCOUNT_ID}, ${actor}, 'secret_removed', 'instance_secret', ${name})`;
  }
  await refreshSecrets(root, true);
}

export function registerSecretRoutes(app: Hono<Env>, deps: { root: Db }): void {
  const actor = (c: { var: Env["Variables"] }) => (c.var.user ? `admin:${c.var.user.email}` : c.var.actor);
  app.get("/api/instance/secrets", async (c) => {
    requireInstanceAdmin(c.var.user);
    return c.json(await listSecrets(deps.root));
  });
  app.put("/api/instance/secrets/:name", async (c) => {
    requireInstanceAdmin(c.var.user);
    const { value } = await parseJsonBody(c, valueBody);
    await setSecret(deps.root, c.req.param("name"), value, actor(c));
    return c.json(await listSecrets(deps.root));
  });
  app.delete("/api/instance/secrets/:name", async (c) => {
    requireInstanceAdmin(c.var.user);
    await removeSecret(deps.root, c.req.param("name"), actor(c));
    return c.json(await listSecrets(deps.root));
  });
}

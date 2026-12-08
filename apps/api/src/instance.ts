import type { Hono } from "hono";
import { z } from "zod";
import type { Db } from "@dexlane/db";
import type { Env } from "./env";
import { HttpError, parseJsonBody } from "./http";
import { refreshSecrets, unreadableSecrets } from "./secrets";

/*
 * Réglages de l'installation (#132), communs à tous les comptes et modifiables par l'administrateur sans redéployer :
 * le bandeau d'annonce affiché en haut de l'application, et l'accès anticipé ouvert à tous ou aux nouveaux comptes.
 */

export interface Notice {
  message: string;
  level: "info" | "warning";
  /** Fin d'affichage ; null : jusqu'à ce qu'on le retire. */
  until: string | null;
}

export interface InstanceSettings {
  notice: Notice | null;
  earlyAccess: {
    /** Tous les comptes voient les fonctionnalités en test. */
    all: boolean;
    /** Chaque nouveau compte reçoit l'accès anticipé à sa création. */
    newAccounts: boolean;
  };
}

export const DEFAULT_INSTANCE_SETTINGS: InstanceSettings = { notice: null, earlyAccess: { all: false, newAccounts: false } };

export const instanceSettingsBody = z.strictObject({
  notice: z.strictObject({
    message: z.string().trim().min(1).max(280),
    level: z.enum(["info", "warning"]),
    until: z.iso.datetime({ offset: true }).nullable(),
  }).nullable().optional(),
  earlyAccess: z.strictObject({ all: z.boolean(), newAccounts: z.boolean() }).optional(),
});

export async function getInstanceSettings(db: Db): Promise<InstanceSettings & { updatedAt: Date | null; updatedBy: string | null }> {
  const [row] = await db<{ settings: Partial<InstanceSettings>; updatedAt: Date; updatedBy: string | null }[]>`
    select settings, updated_at, updated_by from instance_settings`;
  return {
    notice: row?.settings.notice ?? null,
    earlyAccess: { ...DEFAULT_INSTANCE_SETTINGS.earlyAccess, ...row?.settings.earlyAccess },
    updatedAt: row?.updatedAt ?? null,
    updatedBy: row?.updatedBy ?? null,
  };
}

export async function saveInstanceSettings(root: Db, change: z.infer<typeof instanceSettingsBody>, actor: string) {
  const current = await getInstanceSettings(root);
  const next: InstanceSettings = {
    notice: change.notice === undefined ? current.notice : change.notice,
    earlyAccess: change.earlyAccess ?? current.earlyAccess,
  };
  await root`
    insert into instance_settings (settings, updated_by) values (${root.json(next as never)}, ${actor})
    on conflict (singleton) do update set settings = excluded.settings, updated_at = now(), updated_by = excluded.updated_by`;
  return getInstanceSettings(root);
}

/** Le bandeau à montrer maintenant, avec un identifiant qui change avec son contenu (pour qu'un nouveau message réapparaisse). */
export function activeNotice(settings: InstanceSettings, now = new Date()): (Notice & { id: string }) | null {
  const n = settings.notice;
  if (!n || (n.until && new Date(n.until).getTime() <= now.getTime())) return null;
  let hash = 0;
  for (const ch of `${n.level}|${n.message}|${n.until ?? ""}`) hash = (Math.imul(hash, 31) + ch.charCodeAt(0)) | 0;
  return { ...n, id: (hash >>> 0).toString(36) };
}

/** Réservé à l'administrateur de l'installation (ou au serveur, sans session). */
export function requireInstanceAdmin(user: Env["Variables"]["user"]): void {
  if (user && user.role !== "admin") throw new HttpError(403, "FORBIDDEN", "administrators only");
}

export function registerInstanceRoutes(app: Hono<Env>, deps: { root: Db; sql: Db }): void {
  /** Le bandeau en cours, pour tout utilisateur connecté. */
  // L'administrateur voit aussi les clés d'API saisies qui ne se lisent plus (#275), sans ouvrir Réglages › Clés d'API.
  app.get("/api/instance/notice", async (c) => {
    const notice = activeNotice(await getInstanceSettings(deps.sql));
    if (c.var.user?.role !== "admin") return c.json({ notice });
    await refreshSecrets(deps.root);
    return c.json({ notice, unreadableSecrets: unreadableSecrets() });
  });

  // Sous /api/instance (et non /api/system, que le relais du serveur web réserve au serveur) : l'administrateur y
  // accède depuis son navigateur (#135).
  app.get("/api/instance/settings", async (c) => {
    requireInstanceAdmin(c.var.user);
    return c.json(await getInstanceSettings(deps.root));
  });
  app.put("/api/instance/settings", async (c) => {
    requireInstanceAdmin(c.var.user);
    const body = await parseJsonBody(c, instanceSettingsBody);
    return c.json(await saveInstanceSettings(deps.root, body, c.var.user ? `admin:${c.var.user.email}` : c.var.actor));
  });
}

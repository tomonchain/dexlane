import type { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { withTx, type Db } from "@dexlane/db";
import type { Env } from "./env";
import { HttpError, parse } from "./http";
import { readPhoto, type PhotoStore } from "./photos";
import * as s from "./schemas";

/*
 * Photo de profil (#189) : propre à chaque utilisateur, pas à la boutique. Seul l'utilisateur de la session change la
 * sienne ; les membres de son équipe la voient. Le navigateur l'envoie déjà recadrée et réduite (256 px) : l'API n'accepte
 * qu'une petite image JPEG, PNG ou WebP, dont elle vérifie le contenu, pas seulement le type annoncé.
 */

export const MAX_AVATAR_BYTES = 512 * 1024;
type AvatarType = "image/jpeg" | "image/png" | "image/webp";

/** Le type réel de l'image, lu dans ses premiers octets ; null si ce n'est ni un JPEG, ni un PNG, ni un WebP. */
export function sniffAvatarType(data: Uint8Array): AvatarType | null {
  const starts = (bytes: number[], offset = 0) => bytes.every((b, i) => data[offset + i] === b);
  if (starts([0xff, 0xd8, 0xff])) return "image/jpeg";
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  return null;
}

/** Adresse de la photo, servie par l'API ; la version change à chaque nouvelle photo (le navigateur ne garde pas l'ancienne). */
const avatarPath = (userId: string, updatedAt: Date) => `/api/users/${encodeURIComponent(userId)}/avatar?v=${updatedAt.getTime()}`;

/** La photo de chacun de ces utilisateurs, pour ceux qui en ont une. */
export async function avatarsOf(root: Db, userIds: string[]): Promise<Map<string, string>> {
  if (userIds.length === 0) return new Map();
  const rows = await root<{ userId: string; updatedAt: Date }[]>`select user_id, updated_at from user_avatars where user_id in ${root(userIds)}`;
  return new Map(rows.map((r) => [r.userId, avatarPath(r.userId, r.updatedAt)]));
}

export interface AvatarRoutesDeps {
  /** Base sans cloisonnement : les utilisateurs et leurs photos ne sont pas des données d'un compte. */
  root: Db;
  photos: PhotoStore | null;
  onError: (err: unknown) => void;
}

export function registerAvatarRoutes(app: Hono<Env>, deps: AvatarRoutesDeps): void {
  const { root } = deps;
  const sessionUser = (c: { var: Env["Variables"] }) => {
    if (!c.var.user) throw new HttpError(403, "FORBIDDEN", "this action needs a signed-in user");
    return c.var.user;
  };
  const removeFile = async (url: string | undefined) => {
    if (url && deps.photos) await deps.photos.remove(url).catch(deps.onError);
  };

  /** Envoie (ou remplace) la photo de l'utilisateur de la session. */
  app.put(
    "/api/account/avatar",
    bodyLimit({
      maxSize: MAX_AVATAR_BYTES,
      onError: () => {
        throw new HttpError(413, "AVATAR_TOO_LARGE", "the profile photo must be under 512 KB");
      },
    }),
    async (c) => {
      const user = sessionUser(c);
      if (!deps.photos) throw new HttpError(503, "PHOTO_STORAGE_UNAVAILABLE", "no photo storage is configured");
      const data = Buffer.from(await c.req.arrayBuffer());
      if (data.byteLength === 0) throw new HttpError(400, "IMAGE_REQUIRED", "request body is empty");
      if (data.byteLength > MAX_AVATAR_BYTES) throw new HttpError(413, "AVATAR_TOO_LARGE", "the profile photo must be under 512 KB");
      const contentType = sniffAvatarType(data);
      if (!contentType) throw new HttpError(415, "UNSUPPORTED_MEDIA_TYPE", "the profile photo must be a JPEG, PNG or WebP image");

      let stored: { key: string; url: string };
      try {
        stored = await deps.photos.put({ folder: "avatars", data, contentType });
      } catch (e) {
        deps.onError(e);
        throw new HttpError(502, "PHOTO_STORAGE_FAILED", "the photo could not be stored");
      }
      const { replaced, updatedAt } = await withTx(root, async (tx) => {
        const [old] = await tx<{ url: string }[]>`select url from user_avatars where user_id = ${user.id} for update`;
        const [row] = await tx<{ updatedAt: Date }[]>`
          insert into user_avatars (user_id, storage_key, url, content_type, byte_size)
          values (${user.id}, ${stored.key}, ${stored.url}, ${contentType}, ${data.byteLength})
          on conflict (user_id) do update set storage_key = excluded.storage_key, url = excluded.url,
            content_type = excluded.content_type, byte_size = excluded.byte_size, updated_at = clock_timestamp()
          returning updated_at`;
        return { replaced: old?.url, updatedAt: row!.updatedAt };
      });
      await removeFile(replaced);
      return c.json({ avatar: avatarPath(user.id, updatedAt) });
    },
  );

  /** Retire la photo de l'utilisateur de la session. */
  app.delete("/api/account/avatar", async (c) => {
    const user = sessionUser(c);
    const [removed] = await root<{ url: string }[]>`delete from user_avatars where user_id = ${user.id} returning url`;
    await removeFile(removed?.url);
    return c.json({ avatar: null });
  });

  /** La photo d'un utilisateur : la sienne, ou celle d'un membre du même compte. */
  app.get("/api/users/:id/avatar", async (c) => {
    const userId = parse(s.memberId, c.req.param("id"));
    const [avatar] = await root<{ url: string; contentType: string }[]>`
      select a.url, a.content_type from user_avatars a join auth_users u on u.id = a.user_id
       where a.user_id = ${userId} and (u."accountId" = ${c.var.accountId} or u.id = ${c.var.user?.id ?? null})`;
    if (!avatar) throw new HttpError(404, "AVATAR_NOT_FOUND", "no profile photo");
    let file: Awaited<ReturnType<typeof readPhoto>>;
    try {
      file = await readPhoto(avatar.url);
    } catch (e) {
      deps.onError(e);
      throw new HttpError(502, "PHOTO_STORAGE_FAILED", "the photo could not be read from storage");
    }
    return c.body(new Uint8Array(file.data), 200, {
      "Content-Type": avatar.contentType,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, max-age=86400",
    });
  });
}

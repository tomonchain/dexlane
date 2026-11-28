import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { basename, join } from "node:path";
import type { Db } from "./index";

export const MIGRATIONS_DIR = fileURLToPath(new URL("../../../infra/migrations", import.meta.url));
/**
 * Migrations propres à l'édition hébergée (#118) : absentes ici. Leurs noms commencent par « e » (e001_…) ; elles
 * s'appliquent après celles du cœur, dans la même table schema_migrations.
 */
export const EDITION_MIGRATIONS_DIR = fileURLToPath(new URL("../../../infra/edition-migrations", import.meta.url));

const LOCK_KEY = 7_420_011; // verrou consultatif : une seule migration à la fois

/** Les fichiers .sql d'un dossier, dans l'ordre ; aucun si le dossier n'existe pas. */
async function sqlFiles(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort().map((f) => join(dir, f));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
}

/**
 * Applique dans l'ordre les fichiers .sql non encore appliqués, chacun dans sa transaction : ceux du cœur, puis ceux de
 * l'édition s'il y en a.
 */
export async function migrate(sql: Db, dirs: string | string[] = [MIGRATIONS_DIR, EDITION_MIGRATIONS_DIR]): Promise<string[]> {
  const applied: string[] = [];
  await sql.reserve().then(async (conn) => {
    try {
      await conn`select pg_advisory_lock(${LOCK_KEY})`;
      await conn`
        create table if not exists schema_migrations (
          name text primary key,
          applied_at timestamptz not null default now()
        )`;
      const done = new Set((await conn<{ name: string }[]>`select name from schema_migrations`).map((r) => r.name));
      const paths = (await Promise.all((Array.isArray(dirs) ? dirs : [dirs]).map(sqlFiles))).flat();
      for (const path of paths) {
        const file = basename(path);
        if (done.has(file)) continue;
        const body = await readFile(path, "utf8");
        await conn`begin`;
        try {
          await conn.unsafe(body);
          await conn`insert into schema_migrations (name) values (${file})`;
          await conn`commit`;
        } catch (e) {
          await conn`rollback`;
          throw new Error(`migration ${file} failed: ${(e as Error).message}`, { cause: e });
        }
        applied.push(file);
      }
    } finally {
      await conn`select pg_advisory_unlock(${LOCK_KEY})`;
      conn.release();
    }
  });
  return applied;
}

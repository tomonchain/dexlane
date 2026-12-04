import { afterAll, beforeEach } from "vitest";
import { createDb, type Db } from "./index";
import { migrate } from "./migrate";

/**
 * URL de la base de test d'un package. Chaque package a sa propre base pour que
 * `pnpm -r test` puisse exécuter les packages en parallèle.
 * Base : TEST_DATABASE_URL (défaut postgres://localhost:5432/dexlane_test) → dexlane_<scope>_test.
 */
export function testDatabaseUrl(scope: string): string {
  const base = new URL(process.env.TEST_DATABASE_URL ?? "postgres://localhost:5432/dexlane_test");
  const name = base.pathname.slice(1);
  // Garde-fou : les tests vident la base. Refuser toute base qui n'est pas explicitement une base de test.
  if (!name.endsWith("_test")) throw new Error(`refusing to run tests against non-test database "${name}"`);
  base.pathname = `/${name.slice(0, -"_test".length)}_${scope}_test`;
  return base.toString();
}

/** À appeler depuis le globalSetup Vitest : crée la base si besoin, repart d'un schéma vierge, migre. */
export async function prepareTestDatabase(scope: string): Promise<void> {
  const url = new URL(testDatabaseUrl(scope));
  const dbName = url.pathname.slice(1);

  const adminUrl = new URL(url);
  adminUrl.pathname = "/postgres";
  const admin = createDb(adminUrl.toString(), { max: 1 });
  const [exists] = await admin`select 1 from pg_database where datname = ${dbName}`;
  if (!exists) await admin.unsafe(`create database "${dbName}"`);
  await admin.end();

  const sql = createDb(url.toString(), { max: 1 });
  await sql.unsafe("drop schema public cascade; create schema public;");
  await migrate(sql);
  await sql.end();
}

/** Connexion partagée par fichier de test ; toutes les tables vidées avant chaque test. */
export function useTestDb(scope: string): Db {
  const sql = createDb(testDatabaseUrl(scope), { max: 10 });
  beforeEach(async () => {
    const tables = await sql<{ tablename: string }[]>`
      select tablename from pg_tables where schemaname = 'public' and tablename <> 'schema_migrations'`;
    await sql.unsafe(`truncate ${tables.map((t) => `"${t.tablename}"`).join(", ")} restart identity cascade`);
    // Le compte d'installation existe toujours (migration 0033) : c'est le compte par défaut hors de toute portée.
    await sql`insert into accounts (id) values (owner_account_id())`;
  });
  afterAll(() => sql.end());
  return sql;
}

/**
 * Règle le fuseau horaire du compte d'installation (#218) : celui de son propriétaire, le premier utilisateur inscrit,
 * créé au besoin.
 */
export async function setTestTimezone(sql: Db, timezone: string): Promise<void> {
  await sql`
    insert into auth_users (id, name, email, "emailVerified", "accountId", "createdAt")
    values ('tz-owner', 'Sam', 'tz-owner@example.test', true, owner_account_id()::text, 'epoch') on conflict (id) do nothing`;
  await sql`
    insert into user_preferences (user_id, timezone) values ('tz-owner', ${timezone})
    on conflict (account_id, user_id) do update set timezone = excluded.timezone`;
}

/** Règle le pays et la devise du compte d'installation (#219). */
export async function setTestMarket(sql: Db, country: string, currency: string): Promise<void> {
  await sql`update accounts set country = ${country}, currency = ${currency} where id = owner_account_id()`;
}

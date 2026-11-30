/**
 * Commande d'administration (#156) : sur une installation sans service d'e-mail, le lien « Mot de passe oublié » n'arrive
 * nulle part (il est écrit dans les journaux du serveur). L'administrateur donne alors un mot de passe provisoire :
 *
 *   pnpm reset-password vendeur@exemple.fr             # mot de passe provisoire tiré au hasard, sessions fermées
 *   pnpm reset-password vendeur@exemple.fr --verify    # et l'adresse tenue pour vérifiée (inscription sans e-mail)
 *
 * Le mot de passe provisoire s'affiche une fois ; l'utilisateur le change ensuite dans Compte.
 */
import { randomBytes } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { createDb } from "@dexlane/db";

const [email, ...flags] = process.argv.slice(2);
if (!email || !email.includes("@")) {
  console.error("Usage : pnpm reset-password <adresse> [--verify]");
  process.exit(1);
}
const sql = createDb(process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL, { max: 1 });
try {
  const [user] = await sql<{ id: string; accountId: string | null }[]>`
    select id, "accountId" as account_id from auth_users where lower(email) = ${email.trim().toLowerCase()}`;
  if (!user) {
    console.error(`Aucun utilisateur avec l'adresse ${email}.`);
    process.exitCode = 1;
  } else {
    const temporary = randomBytes(12).toString("base64url");
    const hash = await hashPassword(temporary);
    await sql.begin(async (tx) => {
      const updated = await tx`update auth_credentials set password = ${hash}, "updatedAt" = now() where "userId" = ${user.id} and "providerId" = 'credential'`;
      if (updated.count === 0) {
        await tx`insert into auth_credentials (id, "accountId", "providerId", "userId", password, "updatedAt") values (${randomBytes(16).toString("hex")}, ${user.id}, 'credential', ${user.id}, ${hash}, now())`;
      }
      await tx`delete from auth_sessions where "userId" = ${user.id}`;
      if (flags.includes("--verify")) await tx`update auth_users set "emailVerified" = true, "updatedAt" = now() where id = ${user.id}`;
      await tx`
        insert into audit_events (account_id, actor, action, entity, entity_id)
        values (${user.accountId ?? "00000000-0000-0000-0000-000000000001"}, 'admin:cli', 'password_reset_by_admin', 'user', ${user.id})`;
    });
    console.log(`Mot de passe provisoire de ${email} : ${temporary}`);
    console.log("Ses sessions sont fermées. À changer dans Compte dès la première connexion.");
  }
} finally {
  await sql.end();
}

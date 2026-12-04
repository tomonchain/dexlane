import { createHash, randomBytes } from "node:crypto";
import type { Hono } from "hono";
import { OWNER_ACCOUNT_ID, accountMarket, accountTimezone, withTx, type Db } from "@dexlane/db";
import { DEFAULT_CURRENCY, FEATURES, type Feature, type PlanRef } from "@dexlane/shared";
import { detectTimezone, hasBetaAccess, requireBeta } from "@dexlane/insights";
import { priceReference, refreshPricing, setPriceSource } from "@dexlane/pricing";
import { entitlements, planWith, quotaState, requireFeature, scanQuotaState } from "@dexlane/listings";
import { apiEdition, type EditionAccountContext } from "./edition";
import type { Env } from "./env";
import { eraseAccount, eraseUser, exportAccount } from "./erasure";
import { HttpError, parse, parseJsonBody } from "./http";
import { addressStatus, emailConfig } from "@dexlane/email";
import type { Emails } from "./mailer";
import * as s from "./schemas";
import { initializeAccount } from "./new-account";
import { avatarsOf } from "./avatars";

/*
 * Le compte : son forfait (quota du mois, packs, changement de forfait), son équipe (invitations, membres) et le support.
 *
 * La facturation n'est pas encore branchée : un changement de forfait ou un pack prend effet tout de suite et reste dans
 * le journal (audit_events), d'où il sera facturé.
 */

export interface AccountRoutesDeps {
  /** Base sans cloisonnement : les utilisateurs (tables de BetterAuth) et les invitations reçues. */
  root: Db;
  /** Base du compte en cours. */
  sql: Db;
  emails: Emails;
  baseUrl: () => string;
  /** Adresse qui reçoit les demandes de support (`SUPPORT_EMAIL`) ; null : elles restent en base. */
  /** Adresse qui reçoit les demandes du support ; lue à chaque demande (elle peut changer sans redémarrage, #137). */
  supportEmail: () => string | null;
  onError: (err: unknown) => void;
  /** Le mot de passe est-il celui de cet utilisateur ? (BetterAuth) */
  verifyPassword: (userId: string, password: string) => Promise<boolean>;
  /** Suppression d'une photo du stockage, après l'effacement d'un compte ; null sans stockage. */
  removePhoto: ((url: string) => Promise<void>) | null;
  /** Relève les taux de change du jour (#220) : appelé quand un compte a besoin d'un taux qui n'est pas encore connu. */
  refreshRates: () => Promise<unknown>;
}

/** Efface un compte : ses données en une transaction, puis ses photos du stockage. */
export async function eraseAccountWithPhotos(deps: Pick<AccountRoutesDeps, "root" | "removePhoto" | "onError">, accountId: string): Promise<void> {
  const { photoUrls } = await eraseAccount(deps.root, accountId);
  // Photos : après la transaction, sans bloquer sur une photo déjà absente du stockage.
  if (deps.removePhoto) for (const url of photoUrls) await deps.removePhoto(url).catch(deps.onError);
}

/** Efface le cookie de session dans le navigateur (le relais du serveur web transmet Set-Cookie). */
const CLEAR_SESSION = [
  "dexlane.session_token=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax",
  "__Secure-dexlane.session_token=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure",
];

const INVITATION_DAYS = 7;
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

interface Member { id: string; email: string; name: string; createdAt: Date }

/** Les utilisateurs du compte, le premier inscrit (le propriétaire) en tête. */
/** Une autre devise que l'euro, une autre source de cotes que Cardmarket : en test (accès anticipé, #97) jusqu'à #236. */
export const CURRENCIES_FEATURE = "currencies";

const membersOf = (root: Db, accountId: string) =>
  root<Member[]>`select id, email, name, "createdAt" as created_at from auth_users where "accountId" = ${accountId} order by "createdAt", id`;

export function registerAccountRoutes(app: Hono<Env>, deps: AccountRoutesDeps): void {
  const { root, sql } = deps;

  const sessionUser = (c: { var: Env["Variables"] }) => {
    if (!c.var.user) throw new HttpError(403, "FORBIDDEN", "this action needs a signed-in user");
    return c.var.user;
  };
  /**
   * Le propriétaire du compte : le premier utilisateur inscrit. Lui seul gère le forfait et l'équipe. Un appel du serveur
   * lui-même (script, tâche planifiée, désigné par X-Dexlane-Account) agit pour le propriétaire.
   */
  const requireOwner = async (c: { var: Env["Variables"] }): Promise<{ id: string | null; email: string }> => {
    const user = c.var.user;
    if (!user) return { id: null, email: c.var.actor };
    const [owner] = await membersOf(root, c.var.accountId);
    if (owner && owner.id !== user.id) throw new HttpError(403, "OWNER_ONLY", "seul le propriétaire du compte peut faire ça");
    return user;
  };

  /** Le compte de la requête, pour l'édition (facturation, #118). */
  const editionContext = (c: { var: Env["Variables"] }): EditionAccountContext => ({
    root, sql, accountId: c.var.accountId, actor: c.var.user?.email ?? c.var.actor, baseUrl: deps.baseUrl, emails: deps.emails,
  });

  async function summary(c: { var: Env["Variables"] }) {
    const [limits, quota, scans, members, avatars] = await Promise.all([
      entitlements(sql), quotaState(sql), scanQuotaState(sql), membersOf(root, c.var.accountId), avatarsOf(root, c.var.user ? [c.var.user.id] : []),
    ]);
    // Pour chaque fonctionnalité fermée, le forfait de l'édition qui l'ouvre (pour le dire à l'écran).
    const closed = FEATURES.filter((f) => !limits.features.includes(f));
    const upgrades = Object.fromEntries(await Promise.all(closed.map(async (f) => [f, await planWith(sql, f)] as const))) as Partial<Record<Feature, PlanRef | null>>;
    const user = c.var.user;
    return {
      accountId: c.var.accountId,
      email: user?.email ?? null,
      /** Photo de profil de l'utilisateur (#189) : son adresse dans l'API, ou null. */
      avatar: user ? (avatars.get(user.id) ?? null) : null,
      role: user?.role ?? "user",
      /** Langue de l'utilisateur (#217) ; null tant qu'aucun appareil ne l'a renseignée. */
      locale: user?.locale ?? null,
      /** Fuseau horaire du compte (#218) : celui de son propriétaire. Les journées de la boutique s'y comptent. */
      timezone: await accountTimezone(sql),
      /** Pays et devise du compte (#219) : ses montants sont dans cette devise. */
      ...(await accountMarket(sql)),
      /** Source des cotes du compte (#220) : Cardmarket ou TCGplayer. */
      priceSource: (await priceReference(sql)).source,
      /** Forfait choisi sur le site avant l'inscription (proposé au changement de forfait). */
      requestedPlan: user?.plan ?? null,
      isOwner: !user || members[0]?.id === user.id || members.length === 0,
      installation: c.var.accountId === OWNER_ACCOUNT_ID,
      /** Les limites du compte, données par l'édition (#140) ; sans édition, aucune. */
      limits,
      upgrades,
      quota: { month: quota.month, used: quota.used, included: quota.included, packCards: quota.packCards, limit: quota.limit, remaining: quota.remaining, packs: quota.packs },
      /** Photos lues par Claude ce mois-ci, et le plafond du forfait. */
      scans: { used: scans.used, limit: scans.limit, remaining: scans.remaining },
      members: members.length,
      /** Accès anticipé aux fonctionnalités en test (#97). */
      beta: await hasBetaAccess(sql),
      /** L'abonnement payant, quand l'édition en gère un (#118). */
      billing: await apiEdition.billing(editionContext(c)),
      /** L'adresse ne reçoit plus nos e-mails (rebond définitif, #156) : un bandeau demande de la corriger. */
      emailInvalid: user ? (await addressStatus(root, user.email)).invalid : false,
      /** Suppression du compte demandée : la date prévue, annulable d'ici là. */
      deletionScheduledFor: (await sql<{ scheduledFor: Date }[]>`select scheduled_for from account_deletions`)[0]?.scheduledFor ?? null,
    };
  }

  /** L'utilisateur de la session, son compte, son forfait et le quota du mois. */
  app.get("/api/account", async (c) => c.json(await summary(c)));

  /**
   * Langue de l'utilisateur (#217). `locale` la choisit (Compte, écran de connexion). `device` est la langue de
   * l'appareil qui ouvre l'application : elle n'est gardée que si l'utilisateur n'en a pas encore, et la réponse donne
   * celle qui vaut, pour que l'appareil s'y range (la langue suit la personne d'un appareil à l'autre).
   *
   * De même pour le fuseau horaire (#218) : `deviceTimezone`, celui de l'appareil, devient celui de l'utilisateur s'il
   * n'en a pas encore (compte tout juste créé). La réponse donne le fuseau du compte, dans lequel l'application
   * affiche ses dates.
   */
  app.put("/api/account/locale", async (c) => {
    const user = c.var.user;
    if (!user) throw new HttpError(403, "FORBIDDEN", "this action needs a signed-in user");
    const body = await parseJsonBody(c, s.localeBody);
    const locale = body.locale ?? user.locale ?? body.device ?? null;
    if (locale && locale !== user.locale) await root`update auth_users set locale = ${locale}, "updatedAt" = now() where id = ${user.id}`;
    await detectTimezone(sql, user.id, body.deviceTimezone);
    return c.json({ locale, timezone: await accountTimezone(sql), ...(await accountMarket(sql)) });
  });

  /**
   * Pays et devise du compte (#219), par son propriétaire. La devise est celle de tous ses montants (prix, coûts,
   * ventes directes) : elle ne change plus dès qu'il y en a, faute de quoi 12 € deviendraient 12 $. La source des cotes
   * (#220) est Cardmarket ou TCGplayer — celle du pays tant que rien n'est choisi (`priceSource: null`) — et se lit dans
   * la devise du compte au dernier taux connu. Une autre devise que l'euro et le choix de TCGplayer sont en test
   * (`currencies`). Tout changement recalcule les prix suggérés.
   */
  const currencyLocked = async (): Promise<boolean> => {
    const [amounts] = await sql<{ any: boolean }[]>`
      select exists (select 1 from orders) or exists (select 1 from offers where target_price_cents is not null)
          or exists (select 1 from stock_items where unit_cost_cents > 0) as any`;
    return amounts!.any;
  };
  const market = async () => {
    const reference = await priceReference(sql);
    return {
      ...(await accountMarket(sql)), currencyLocked: await currencyLocked(),
      priceSource: reference.source, priceSourceByDefault: reference.byDefault, priceSourceCurrency: reference.sourceCurrency,
      rate: reference.rate, rateDay: reference.rateDay,
    };
  };

  app.get("/api/account/market", async (c) => c.json(await market()));

  app.put("/api/account/market", async (c) => {
    await requireOwner(c);
    const { priceSource, ...body } = await parseJsonBody(c, s.marketBody);
    const current = await accountMarket(sql);
    const next = { ...current, ...body };
    if (priceSource === "tcgplayer") await requireBeta(sql, CURRENCIES_FEATURE);
    if (next.currency !== current.currency) {
      if (next.currency !== DEFAULT_CURRENCY) await requireBeta(sql, CURRENCIES_FEATURE);
      if (await currencyLocked()) throw new HttpError(409, "CURRENCY_LOCKED", "the currency of an account cannot change once it has prices, costs or sales");
    }
    await sql`update accounts set country = ${next.country}, currency = ${next.currency} where id = current_account_id()`;
    if (priceSource !== undefined) await setPriceSource(sql, priceSource);
    // Un taux encore inconnu (première devise hors euro de l'installation) est relevé tout de suite ; sans lui, les
    // prix attendent le relevé du lendemain. Celui de la source de relais compte aussi.
    const reference = await priceReference(sql);
    if (reference.rate === null || reference.fallback?.rate === null) await deps.refreshRates().catch(deps.onError);
    await refreshPricing(sql);
    return c.json(await market());
  });

  /** Le lien de gestion de l'abonnement (factures, moyen de paiement, résiliation), quand l'édition en gère un. */
  app.post("/api/account/billing/portal", async (c) => {
    await requireOwner(c);
    const portal = await apiEdition.billingPortal(editionContext(c));
    if (!portal) throw new HttpError(404, "NO_BILLING", "no subscription to manage");
    return c.json(portal);
  });

  // ───────────────────────── Équipe ─────────────────────────

  app.get("/api/team", async (c) => {
    const user = c.var.user;
    const [members, invitations] = await Promise.all([
      membersOf(root, c.var.accountId),
      sql<{ id: string; email: string; invitedBy: string; createdAt: Date; expiresAt: Date }[]>`
        select id, email, invited_by, created_at, expires_at from account_invitations
         where accepted_at is null and revoked_at is null and expires_at > now() order by created_at desc`,
    ]);
    const avatars = await avatarsOf(root, members.map((m) => m.id));
    return c.json({
      members: members.map((m, i) => ({ ...m, avatar: avatars.get(m.id) ?? null, isOwner: i === 0, isYou: m.id === user?.id })),
      invitations,
      canManage: !user || members[0]?.id === user.id,
    });
  });

  /** Invite quelqu'un à rejoindre le compte : un lien valable 7 jours, envoyé par e-mail. */
  app.post("/api/team/invitations", async (c) => {
    const user = await requireOwner(c);
    await requireFeature(sql, "team", "plusieurs utilisateurs");
    const email = (await parseJsonBody(c, s.invitationBody)).email.trim().toLowerCase();
    if ((await membersOf(root, c.var.accountId)).some((m) => m.email.toLowerCase() === email)) {
      throw new HttpError(409, "ALREADY_MEMBER", "cette personne fait déjà partie de l'équipe");
    }
    const token = randomBytes(24).toString("base64url");
    // Un nouveau lien remplace le précédent pour la même adresse.
    await sql`update account_invitations set revoked_at = now() where lower(email) = ${email} and accepted_at is null and revoked_at is null`;
    const [invitation] = await sql<{ id: string }[]>`
      insert into account_invitations (email, token_hash, invited_by, expires_at)
      values (${email}, ${hashToken(token)}, ${user.email}, now() + make_interval(days => ${INVITATION_DAYS}))
      returning id`;
    const url = new URL(`/join?token=${token}`, deps.baseUrl()).toString();
    await deps.emails.sendNow({ template: "team_invitation", key: invitation!.id, accountId: c.var.accountId, to: email, locale: c.var.user?.locale, vars: { inviter: user.email }, secret: { url } });
    await sql`insert into audit_events (actor, action, entity, entity_id, after) values (${user.email}, 'member_invited', 'account', current_account_id()::text, ${sql.json({ email })})`;
    return c.json({ id: invitation!.id, email }, 201);
  });

  app.delete("/api/team/invitations/:id", async (c) => {
    await requireOwner(c);
    await sql`update account_invitations set revoked_at = now() where id = ${parse(s.invitationId, c.req.param("id"))} and accepted_at is null`;
    return c.json({ ok: true });
  });

  /** Ce que propose un lien d'invitation (avant de l'accepter). */
  app.post("/api/team/invitations/preview", async (c) => {
    const { token } = await parseJsonBody(c, s.acceptInvitationBody);
    const invitation = await findInvitation(token);
    return c.json({ email: invitation.email, invitedBy: invitation.invitedBy, matches: invitation.email === c.var.user?.email.toLowerCase() });
  });

  async function findInvitation(token: string) {
    const [invitation] = await root<{ id: string; accountId: string; email: string; invitedBy: string }[]>`
      select id, account_id, lower(email) as email, invited_by from account_invitations
       where token_hash = ${hashToken(token)} and accepted_at is null and revoked_at is null and expires_at > now()`;
    if (!invitation) throw new HttpError(404, "INVITATION_NOT_FOUND", "cette invitation n'est plus valable : demande un nouveau lien");
    return invitation;
  }

  /**
   * Rejoint le compte qui invite. L'adresse de la session doit être celle de l'invitation. Le compte qu'on quitte doit être
   * celui d'une personne seule : un propriétaire avec une équipe ne peut pas partir sans elle.
   */
  app.post("/api/team/invitations/accept", async (c) => {
    const user = sessionUser(c);
    const { token } = await parseJsonBody(c, s.acceptInvitationBody);
    const invitation = await findInvitation(token);
    if (invitation.email !== user.email.toLowerCase()) {
      throw new HttpError(403, "INVITATION_OTHER_EMAIL", `cette invitation est pour ${invitation.email} : connecte-toi avec cette adresse`, { email: invitation.email });
    }
    if (invitation.accountId === c.var.accountId) throw new HttpError(409, "ALREADY_MEMBER", "tu fais déjà partie de ce compte", { reason: "SELF" });
    if ((await membersOf(root, c.var.accountId)).length > 1) {
      throw new HttpError(409, "TEAM_HAS_MEMBERS", "ton compte actuel a une équipe : retire ses membres avant d'en rejoindre un autre");
    }
    await withTx(root, async (tx) => {
      await tx`update auth_users set "accountId" = ${invitation.accountId}, "updatedAt" = now() where id = ${user.id}`;
      await tx`update account_invitations set accepted_at = now() where id = ${invitation.id}`;
      await tx`
        insert into audit_events (account_id, actor, action, entity, entity_id, after)
        values (${invitation.accountId}, ${user.email}, 'member_joined', 'account', ${invitation.accountId}, ${tx.json({ email: user.email })})`;
    });
    return c.json({ ok: true, accountId: invitation.accountId });
  });

  /** Retire un membre : il garde son identifiant, mais repart sur un compte vide à lui ; ses sessions sont fermées. */
  app.delete("/api/team/members/:id", async (c) => {
    const owner = await requireOwner(c);
    const memberId = parse(s.memberId, c.req.param("id"));
    if (memberId === owner.id) throw new HttpError(409, "CANNOT_REMOVE_OWNER", "le propriétaire ne peut pas se retirer de son compte");
    const member = (await membersOf(root, c.var.accountId)).find((m) => m.id === memberId);
    if (!member) throw new HttpError(404, "MEMBER_NOT_FOUND", "ce membre ne fait pas partie de l'équipe");
    const freshId = await withTx(root, async (tx) => {
      const [fresh] = await tx<{ id: string }[]>`insert into accounts default values returning id`;
      await tx`update auth_users set "accountId" = ${fresh!.id}, "updatedAt" = now() where id = ${member.id}`;
      await tx`delete from auth_sessions where "userId" = ${member.id}`;
      await tx`
        insert into audit_events (account_id, actor, action, entity, entity_id, after)
        values (${c.var.accountId}, ${owner.email}, 'member_removed', 'account', ${c.var.accountId}, ${tx.json({ email: member.email })})`;
      return fresh!.id;
    });
    // Hors de la transaction : un échec de préparation ne l'annule pas.
    await initializeAccount(root, freshId);
    return c.json({ ok: true });
  });

  // ───────────────────────── Données personnelles (RGPD) ─────────────────────────

  /** Toutes les données du compte en JSON (portabilité) : stock, ventes, réglages… sans les jetons ni les secrets. */
  app.get("/api/account/export", async (c) => {
    const data = await exportAccount(root, sql, c.var.accountId);
    const day = new Date().toISOString().slice(0, 10);
    return new Response(JSON.stringify(data, null, 2), {
      headers: { "Content-Type": "application/json; charset=utf-8", "Content-Disposition": `attachment; filename="dexlane-donnees-${day}.json"` },
    });
  });

  /**
   * Supprime le compte (effacement). Le propriétaire efface tout le compte : données, photos, membres. Un membre
   * d'équipe ne supprime que son utilisateur : le compte reste à son propriétaire. Le compte d'installation ne se
   * supprime pas : c'est celui du serveur.
   */
  app.post("/api/account/delete", async (c) => {
    const user = sessionUser(c);
    const body = await parseJsonBody(c, s.deleteAccountBody);
    if (c.var.accountId === OWNER_ACCOUNT_ID) {
      throw new HttpError(409, "INSTALLATION_ACCOUNT", "le compte d'installation ne peut pas être supprimé");
    }
    if (!(await deps.verifyPassword(user.id, body.password))) throw new HttpError(403, "WRONG_PASSWORD", "mot de passe incorrect");
    const [owner] = await membersOf(root, c.var.accountId);
    if (owner?.id === user.id) {
      // Le compte est supprimé après un délai de grâce (#156), annulable d'ici là ; un e-mail le confirme.
      const scheduledFor = new Date(Date.now() + emailConfig.accountDeletionGraceDays * 86_400_000);
      await root`
        insert into account_deletions (account_id, requested_by, scheduled_for) values (${c.var.accountId}, ${user.id}, ${scheduledFor})
        on conflict (account_id) do nothing`;
      const [scheduled] = await root<{ scheduledFor: Date; requestedAt: Date }[]>`select scheduled_for, requested_at from account_deletions where account_id = ${c.var.accountId}`;
      await deps.emails.enqueue(root, {
        template: "account_deletion_requested", key: `${c.var.accountId}:${scheduled!.requestedAt.toISOString()}`, accountId: c.var.accountId, userId: user.id,
        vars: { deletionDate: scheduled!.scheduledFor.toISOString() },
      });
      await root`
        insert into audit_events (account_id, actor, action, entity, entity_id, after)
        values (${c.var.accountId}, ${user.email}, 'account_deletion_requested', 'account', ${c.var.accountId}, ${root.json({ scheduledFor: scheduled!.scheduledFor.toISOString() })})`;
      return c.json({ ok: true, deleted: "scheduled", scheduledFor: scheduled!.scheduledFor });
    }
    const { avatarUrls } = await eraseUser(root, user.id);
    // Sa photo de profil quitte aussi le stockage.
    if (deps.removePhoto) for (const url of avatarUrls) await deps.removePhoto(url).catch(deps.onError);
    const res = c.json({ ok: true, deleted: "user" });
    for (const cookie of CLEAR_SESSION) res.headers.append("Set-Cookie", cookie);
    return res;
  });

  /** Annule la suppression demandée du compte, tant qu'elle n'a pas eu lieu. */
  app.post("/api/account/delete/cancel", async (c) => {
    const user = sessionUser(c);
    const [owner] = await membersOf(root, c.var.accountId);
    if (owner?.id !== user.id) throw new HttpError(403, "OWNER_ONLY", "seul le propriétaire du compte peut faire ça");
    const cancelled = await root`delete from account_deletions where account_id = ${c.var.accountId}`;
    if (cancelled.count > 0) {
      await root`insert into audit_events (account_id, actor, action, entity, entity_id) values (${c.var.accountId}, ${user.email}, 'account_deletion_cancelled', 'account', ${c.var.accountId})`;
    }
    return c.json({ ok: true, cancelled: cancelled.count > 0 });
  });

  // ───────────────────────── Support ─────────────────────────

  app.get("/api/support", async (c) => c.json({
    requests: await sql`select id, subject, message, priority, status, created_at from support_requests order by created_at desc limit 50`,
    priority: (await entitlements(sql)).features.includes("support"),
  }));

  /** Une question au support. Avec le support prioritaire dans ses limites (#140), elle arrive marquée prioritaire. */
  app.post("/api/support", async (c) => {
    const body = await parseJsonBody(c, s.supportBody);
    const limits = await entitlements(sql);
    const priority = limits.features.includes("support");
    const email = c.var.user?.email ?? c.var.actor;
    const [request] = await sql<{ id: string }[]>`
      insert into support_requests (email, subject, message, plan, priority) values (${email}, ${body.subject}, ${body.message}, ${limits.plan?.id ?? "none"}, ${priority})
      returning id`;
    const supportEmail = deps.supportEmail();
    if (supportEmail) {
      await deps.emails.enqueue(root, {
        template: "support_request", key: request!.id, accountId: c.var.accountId, to: supportEmail,
        vars: { from: email, subject: body.subject, message: body.message, plan: limits.plan?.name ?? null, priority },
      }).catch(deps.onError);
    }
    return c.json({ id: request!.id, priority }, 201);
  });
}

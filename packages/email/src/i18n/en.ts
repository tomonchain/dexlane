import type { Messages } from "./fr";

/**
 * Textes des e-mails, en anglais (#217) : même forme que `fr.ts`, mêmes `{variables}` (vérifié par les tests). Choisi
 * d'après la langue de l'utilisateur.
 */
export const en: Messages = {
  common: {
    brand: "Dexlane",
    signatureTeam: "The Dexlane team",
    buttonFallback: "Button not working? Copy this link into your browser:",
    footerMandatory: "Service email about your Dexlane account. You receive it even if you unsubscribed from other emails.",
    footerService: "Service email sent by Dexlane.",
    unsubscribe: "Unsubscribe from this type of email",
    manage: "Manage my notifications",
    and: "and",
    more: "and {n} more",
  },

  categories: {
    security: { label: "Account and security", explanation: "Address confirmation, password, unusual sign-ins: to protect your account." },
    billing: { label: "Billing", explanation: "Payments, plan, cancellation and renewal: the law and your plan depend on them." },
    legal: { label: "Terms and data", explanation: "Changes to the terms or prices, deletion and export of your data." },
    ebay: { label: "eBay connection", explanation: "When Dexlane loses access to your eBay account, your listings are no longer synchronised." },
    operations: { label: "Operations", explanation: "Monthly quota, failed listings, finished import." },
    product: { label: "Getting started and recaps", explanation: "The two getting-started reminders, the monthly and yearly recap." },
    digest: { label: "Orders to prepare", explanation: "Every morning at 8 am, the list of orders to prepare, if there are any." },
    marketing: { label: "Dexlane news", explanation: "One email a month at most, only if you asked for it." },
    service: { label: "Service", explanation: "" },
  },

  marketingConsent: "I want to receive Dexlane news (one email a month at most).",

  // ───────────────────────── Sécurité ─────────────────────────

  verify_email: {
    subject: "Confirm your email address",
    text: "Welcome to Dexlane! Confirm your address to activate your account. This link is valid for 24 hours. If you did not create an account, ignore this message.",
    button: "Confirm my address",
  },
  password_reset: {
    subject: "Reset your password",
    text: "You asked to reset your password. This link is valid for 30 minutes and works only once. Not you? Ignore this message: your password stays the same.",
    button: "Choose a new password",
  },
  password_changed: {
    subject: "Your password was changed",
    text: "The password of your Dexlane account was changed on {date} at {heure}. If it was not you, reset it right away and write to us by replying to this email.",
    button: "Reset my password",
  },
  email_change_old: {
    subject: "The email address of your account was changed",
    text: "The address of your Dexlane account is about to change to {nouvelle_adresse_masquee}. If it was not you, block this change with the button below. It is valid for 7 days.",
    button: "It was not me",
  },
  email_change_new: {
    subject: "Confirm your new email address",
    text: "Confirm this address to use it with your Dexlane account. This link is valid for 24 hours.",
    button: "Confirm this address",
  },
  two_factor_changed: {
    subjectOn: "Two-factor authentication turned on",
    subjectOff: "Two-factor authentication turned off",
    textOn: "Two-factor authentication was turned on for your account on {date} at {heure}. If it was not you, reset your password and write to us.",
    textOff: "Two-factor authentication was turned off for your account on {date} at {heure}. If it was not you, reset your password and write to us.",
  },
  new_device_login: {
    subject: "New sign-in to your account",
    text: "Sign-in on {date} at {heure} from {navigateur} on {systeme}, {pays}. If it was you, there is nothing to do. Otherwise, change your password right away.",
    button: "Change my password",
    unknownBrowser: "an unknown browser",
    unknownSystem: "an unknown system",
    unknownCountry: "unknown country",
  },
  support_access: {
    subject: "Support viewed your account",
    text: "On {date} at {heure}, {prenom} from the Dexlane team viewed your account in read-only mode to handle your request {reference}. Nothing was changed. A question? Reply to this email.",
  },
  already_registered: {
    subject: "You already have a Dexlane account",
    text: "Someone just signed up with this address, but it already has a Dexlane account. If it was you, sign in. Forgot your password? You can reset it from the sign-in page. If it was not you, ignore this message: your account has not changed.",
    button: "Sign in",
  },

  // ───────────────────────── Conditions et données ─────────────────────────

  terms_or_price_change: {
    subjectTerms: "Changes to our terms of use",
    subjectPrices: "Changes to our prices",
    changes: "What changes",
    effective: "Effective date",
    rightToCancel: "If you do not agree, you can cancel free of charge before that date.",
  },
  account_deletion_requested: {
    subject: "Request to delete your account",
    text: "Your Dexlane account will be deleted on {date_suppression}. Until then, you can cancel. Deletion removes Dexlane's access to your eBay account and erases your data. Your live listings stay on eBay. Invoices are kept for the legal period.",
    button: "Cancel the deletion",
  },
  account_deleted: {
    subject: "Your Dexlane account was deleted",
    text: "Your account and your data were deleted on {date}. Thank you for using Dexlane.",
  },
  data_export_ready: {
    subject: "Your data export is ready",
    text: "Your export is available for 7 days. You need to be signed in to download it.",
    button: "Download my export",
  },

  // ───────────────────────── eBay ─────────────────────────

  ebay_token_expiring: {
    subject: "Your eBay connection expires on {date}",
    text: "So that Dexlane keeps listing your cards and synchronising your stock, reconnect your eBay account. It takes a minute.",
    button: "Reconnect eBay",
  },
  ebay_disconnected: {
    subject: "Dexlane no longer has access to your eBay account",
    text: "Since {date}, Dexlane can no longer list or synchronise your stock ({cause}). Your live listings stay online, but their prices and quantities are no longer updated.",
    warning: "Warning: a card sold elsewhere will no longer be removed from eBay automatically.",
    button: "Reconnect eBay",
    causes: {
      expired: "the connection expired",
      revoked: "access was removed from eBay",
      refused: "eBay refused the connection",
    },
  },
  ebay_account_closed: {
    subject: "Your eBay account was closed",
    text: "eBay informed us that the account {pseudo_ebay} was closed. We deleted the eBay data linked to your Dexlane account. To keep listing, connect another eBay account.",
  },

  // ───────────────────────── Fonctionnement ─────────────────────────

  quota_80: {
    subject: "You have used 80% of your cards for the month",
    text: "{utilisees} cards listed out of {quota} this month, and {reserve} cards in your reserve. Your quota resets on {date_renouvellement}.",
    button: "See the options",
  },
  quota_reached: {
    subject: "Your monthly quota is reached",
    pause: "Your listings are paused until {date_renouvellement}.",
    continuePackAndPlan: "To continue right now: a pack of {pack_cartes} cards for {pack_prix}, or the {forfait_superieur} plan.",
    continuePack: "To continue right now: a pack of {pack_cartes} cards for {pack_prix}.",
    continuePlan: "To continue right now: the {forfait_superieur} plan.",
    online: "Your live listings are not affected.",
    button: "Keep listing",
  },
  publish_failures_digest: {
    subjectOne: "1 listing could not be published",
    subject: "{n} listings could not be published",
    intro: "These cards could not be listed:",
    button: "Fix the listings",
    reasons: {
      EBAY_NOT_CONNECTED: "the eBay connection is lost",
      QUOTA_EXCEEDED: "the monthly quota is reached",
      MISSING_PHOTO: "a photo is missing",
      MISSING_PRICE: "the price is not set",
      EBAY_SETTINGS_MISSING: "the eBay selling settings are incomplete",
      EBAY_REJECTED: "eBay refused the listing",
      EBAY_UNAVAILABLE: "eBay was not responding",
      OUT_OF_STOCK: "the card is no longer in stock",
      other: "unexpected error",
    },
  },
  batch_scan_ready: {
    subject: "Your import of {n} cards is ready",
    text: "{reconnues} cards recognised, {a_verifier} to check before listing.",
    button: "See the import",
  },

  // ───────────────────────── Produit ─────────────────────────

  onboarding_connect_ebay: {
    subject: "One step is missing",
    text: "To list your cards, Dexlane needs access to your eBay account. It takes a minute, through eBay's official sign-in, and you can remove this access at any time from eBay.",
    button: "Connect eBay",
  },
  onboarding_first_listing: {
    subject: "Your {quota_disponible} cards for the month are waiting",
    subjectUnlimited: "Your cards are waiting",
    text: "Add a card, check its details, list it. The first one takes two minutes, the next ones far less. A question? Reply to this email, I read them myself.",
    button: "List my first card",
  },
  monthly_recap: {
    subject: "Your {mois} on Dexlane",
    intro: "Here is your {mois}. The details, the revenue and an image to share are waiting in the app.",
    published: "cards listed",
    sold: "cards sold",
    saved: "of time saved",
    button: "See my recap",
  },
  annual_recap: {
    subject: "Your year {annee} on Dexlane",
    intro: "Here is your year {annee}. The details, the revenue and an image to share are waiting in the app.",
    button: "See my year",
  },

  // ───────────────────────── Commandes à préparer ─────────────────────────

  orders_digest: {
    subjectOne: "1 order to prepare",
    subject: "{n} orders to prepare",
    intro: "The orders waiting to be prepared:",
    order: "Order {numero}",
    cardsOne: "1 card",
    cards: "{n} cards",
    button: "Prepare the orders",
  },

  // ───────────────────────── Service (hors catalogue) ─────────────────────────

  team_invitation: {
    subject: "You are invited to Dexlane",
    text: "{invitant} invites you to join their Dexlane account: its stock, its listings and its sales. The link is valid for 7 days. If you do not know this person, ignore this message.",
    button: "Join the account",
  },
  support_request: {
    subject: "Dexlane support: {objet}",
    subjectPriority: "[PRIORITY] Dexlane support: {objet}",
    from: "From",
    plan: "Plan",
    priority: "Priority",
    priorityValue: "Priority support",
  },
};

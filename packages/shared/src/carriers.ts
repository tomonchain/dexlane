import { DEFAULT_COUNTRY } from "./money";

/*
 * Transporteurs (#222). Une seule table pour le serveur et l'interface : qui est proposé d'abord dans un pays, comment
 * un numéro de suivi désigne son transporteur, et l'adresse de sa page de suivi publique. Les numéros de plusieurs
 * transporteurs se ressemblent (douze chiffres : Mondial Relay, FedEx ou DHL Paket) : le pays du compte les départage,
 * et le vendeur garde la main sur le choix.
 */

export const CARRIERS = [
  "LA_POSTE", "MONDIAL_RELAY", "USPS", "UPS", "FEDEX", "ROYAL_MAIL", "EVRI", "DEUTSCHE_POST", "DHL", "CANADA_POST", "AUSTRALIA_POST", "OTHER",
] as const;
export type Carrier = (typeof CARRIERS)[number];

/** Nom affiché ; « OTHER » n'en a pas, l'interface écrit « Autre ». */
export const CARRIER_NAMES: Record<Exclude<Carrier, "OTHER">, string> = {
  LA_POSTE: "La Poste / Colissimo",
  MONDIAL_RELAY: "Mondial Relay",
  USPS: "USPS",
  UPS: "UPS",
  FEDEX: "FedEx",
  ROYAL_MAIL: "Royal Mail",
  EVRI: "Evri",
  DEUTSCHE_POST: "Deutsche Post / DHL Paket",
  DHL: "DHL Express",
  CANADA_POST: "Canada Post",
  AUSTRALIA_POST: "Australia Post",
};

/** Transporteurs courants d'un pays, la poste d'abord. */
const COUNTRY_CARRIERS: Record<string, Carrier[]> = {
  FR: ["LA_POSTE", "MONDIAL_RELAY"],
  US: ["USPS", "UPS", "FEDEX"],
  GB: ["ROYAL_MAIL", "EVRI"],
  DE: ["DEUTSCHE_POST", "DHL"],
  CA: ["CANADA_POST", "UPS", "FEDEX"],
  AU: ["AUSTRALIA_POST"],
};

/** Tous les transporteurs, ceux du pays en tête et « Autre » en dernier. */
export function carriersFor(country: string): Carrier[] {
  const local = COUNTRY_CARRIERS[country] ?? [];
  return [...local, ...CARRIERS.filter((c) => c !== "OTHER" && !local.includes(c)), "OTHER"];
}

/** Poste du pays d'origine d'un numéro international (norme S10 : « LA123456789FR », le pays en dernier). */
const S10_POST: Record<string, Carrier> = {
  FR: "LA_POSTE", US: "USPS", GB: "ROYAL_MAIL", DE: "DEUTSCHE_POST", CA: "CANADA_POST", AU: "AUSTRALIA_POST",
};

/** Un numéro de suivi tel qu'il se compare et s'enregistre : sans espaces, en majuscules. */
export const normalizeTracking = (tracking: string | null | undefined): string => tracking?.replace(/\s+/g, "").toUpperCase() ?? "";

/**
 * Transporteur d'après le numéro de suivi et le pays du compte ; null s'il n'est pas reconnu, le vendeur le choisit.
 * D'abord les formats propres à un transporteur partout (UPS « 1Z… », numéro postal international, USPS à 20–22
 * chiffres, DHL « JJD… »), puis ceux que seul le pays départage.
 */
export function detectCarrier(tracking: string | null | undefined, country: string = DEFAULT_COUNTRY): Carrier | null {
  const code = normalizeTracking(tracking);
  if (!code) return null;
  if (/^1Z[0-9A-Z]{16}$/.test(code)) return "UPS";
  const s10 = /^[A-Z]{2}\d{9}([A-Z]{2})$/.exec(code);
  if (s10) return S10_POST[s10[1]!] ?? S10_POST[country] ?? null;
  if (/^(JJD|JVGL)\d{10,}$/.test(code)) return "DHL";
  if (/^(420\d{5}(\d{4})?)?9[1-5]\d{18,20}$/.test(code)) return "USPS";

  const digits = /^\d+$/.test(code) ? code.length : 0;
  switch (country) {
    case "FR":
      // Lettre suivie « 1K… », Colissimo « 6A… » : 13 caractères ; Mondial Relay : 8 à 12 chiffres.
      if (/^[0-9A-Z]{13}$/.test(code) && /[A-Z]/.test(code) && /\d{8,}/.test(code)) return "LA_POSTE";
      if (digits >= 8 && digits <= 12) return "MONDIAL_RELAY";
      return null;
    case "US":
      if (digits === 12 || digits === 15 || (/^96/.test(code) && (digits === 20 || digits === 22))) return "FEDEX";
      return digits === 10 ? "DHL" : null;
    case "CA":
      if (digits === 16) return "CANADA_POST";
      if (digits === 12 || digits === 15) return "FEDEX";
      return digits === 10 ? "DHL" : null;
    case "GB":
      if (digits === 16 || /^[A-Z]\d{2}[A-Z]{3}\d{10}$/.test(code)) return "EVRI";
      return digits === 10 ? "DHL" : null;
    case "DE":
      if (digits === 12 || digits === 14 || digits === 20) return "DEUTSCHE_POST";
      return digits === 10 ? "DHL" : null;
    default:
      return digits === 10 ? "DHL" : null;
  }
}

/**
 * Page de suivi publique du transporteur pour ce numéro ; null s'il n'en a pas (« Autre »). Evri n'a pas d'adresse
 * directe documentée : le lien ouvre sa page de suivi, où le numéro se colle. Mondial Relay demande le code postal de
 * livraison.
 */
export function trackingUrl(carrier: Carrier | null, tracking: string, opts: { postcode?: string | null } = {}): string | null {
  const n = encodeURIComponent(normalizeTracking(tracking));
  switch (carrier) {
    case "LA_POSTE": return `https://www.laposte.fr/outils/suivre-vos-envois?code=${n}`;
    case "MONDIAL_RELAY": return `https://www.mondialrelay.fr/suivi-de-colis/?numeroExpedition=${n}${opts.postcode ? `&codePostal=${encodeURIComponent(opts.postcode)}` : ""}`;
    case "USPS": return `https://tools.usps.com/go/TrackConfirmAction?tLabels=${n}`;
    case "UPS": return `https://www.ups.com/track?tracknum=${n}`;
    case "FEDEX": return `https://www.fedex.com/fedextrack/?trknbr=${n}`;
    case "ROYAL_MAIL": return `https://www.royalmail.com/track-your-item#/tracking-results/${n}`;
    case "EVRI": return "https://www.evri.com/track-a-parcel";
    case "DEUTSCHE_POST": return `https://www.dhl.de/de/privatkunden/pakete-empfangen/verfolgen.html?piececode=${n}`;
    case "DHL": return `https://www.dhl.com/global-en/home/tracking.html?tracking-id=${n}&submit=1`;
    case "CANADA_POST": return `https://www.canadapost-postescanada.ca/track-reperage/en#/search?searchFor=${n}`;
    case "AUSTRALIA_POST": return `https://auspost.com.au/mypost/track/#/details/${n}`;
    default: return null;
  }
}

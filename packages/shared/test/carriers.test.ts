import { describe, expect, it } from "vitest";
import { CARRIERS, CARRIER_NAMES, carriersFor, detectCarrier, normalizeTracking, trackingUrl } from "../src";

describe("carriers (#222)", () => {
  it("keeps recognising La Poste and Mondial Relay for a French account, the default", () => {
    expect(detectCarrier("6a 1234 5678 901")).toBe("LA_POSTE");
    expect(detectCarrier("1K12345678901")).toBe("LA_POSTE");
    expect(detectCarrier("LA123456789FR")).toBe("LA_POSTE");
    expect(detectCarrier("12345678")).toBe("MONDIAL_RELAY");
    expect(detectCarrier("123456789012", "FR")).toBe("MONDIAL_RELAY");
    expect(detectCarrier("")).toBeNull();
    expect(detectCarrier(null)).toBeNull();
    expect(detectCarrier("ABC")).toBeNull();
  });

  it("recognises the formats that belong to one carrier everywhere", () => {
    for (const country of ["FR", "US", "GB", "DE", "JP"]) {
      expect(detectCarrier("1z 999 aa1 01 2345 6784", country)).toBe("UPS");
      expect(detectCarrier("9400 1118 9922 3344 5566 77", country)).toBe("USPS");
      expect(detectCarrier("420902109400111899223344556677", country)).toBe("USPS");
      expect(detectCarrier("JJD000390007812345678", country)).toBe("DHL");
    }
  });

  it("reads the post of the country of origin in an international postal number", () => {
    expect(detectCarrier("RR123456785GB", "GB")).toBe("ROYAL_MAIL");
    expect(detectCarrier("LZ123456785US", "US")).toBe("USPS");
    expect(detectCarrier("RR123456785DE", "DE")).toBe("DEUTSCHE_POST");
    expect(detectCarrier("LM123456785CA", "CA")).toBe("CANADA_POST");
    expect(detectCarrier("RR123456785AU", "AU")).toBe("AUSTRALIA_POST");
    // Le pays d'origine du numéro l'emporte sur celui du compte ; inconnu, la poste du pays du compte.
    expect(detectCarrier("RR123456785GB", "FR")).toBe("ROYAL_MAIL");
    expect(detectCarrier("RR123456785IT", "FR")).toBe("LA_POSTE");
    expect(detectCarrier("RR123456785IT", "JP")).toBeNull();
  });

  it("lets the country of the account settle numbers that several carriers share", () => {
    expect(detectCarrier("123456789012", "US")).toBe("FEDEX");
    expect(detectCarrier("123456789012345", "US")).toBe("FEDEX");
    expect(detectCarrier("9612345678901234567890", "US")).toBe("FEDEX");
    expect(detectCarrier("1234567890", "US")).toBe("DHL");
    expect(detectCarrier("123456789012", "DE")).toBe("DEUTSCHE_POST");
    expect(detectCarrier("00340434161094042557", "DE")).toBe("DEUTSCHE_POST");
    expect(detectCarrier("1234567890123456", "GB")).toBe("EVRI");
    expect(detectCarrier("H01QTA0012345678", "GB")).toBe("EVRI");
    expect(detectCarrier("1234567890123456", "CA")).toBe("CANADA_POST");
    expect(detectCarrier("123456789012", "CA")).toBe("FEDEX");
    // Ce que rien ne désigne reste au choix du vendeur.
    expect(detectCarrier("123456789012", "GB")).toBeNull();
    expect(detectCarrier("1234567890123456", "US")).toBeNull();
    expect(detectCarrier("ABC123", "AU")).toBeNull();
  });

  it("gives the public tracking page of each carrier", () => {
    expect(trackingUrl("LA_POSTE", "6a 1234 5678 901")).toBe("https://www.laposte.fr/outils/suivre-vos-envois?code=6A12345678901");
    expect(trackingUrl("MONDIAL_RELAY", "12345678", { postcode: "75011" })).toBe("https://www.mondialrelay.fr/suivi-de-colis/?numeroExpedition=12345678&codePostal=75011");
    expect(trackingUrl("MONDIAL_RELAY", "12345678")).toBe("https://www.mondialrelay.fr/suivi-de-colis/?numeroExpedition=12345678");
    expect(trackingUrl("USPS", "9400111899223344556677")).toBe("https://tools.usps.com/go/TrackConfirmAction?tLabels=9400111899223344556677");
    expect(trackingUrl("UPS", "1Z999AA10123456784")).toBe("https://www.ups.com/track?tracknum=1Z999AA10123456784");
    expect(trackingUrl("FEDEX", "123456789012")).toBe("https://www.fedex.com/fedextrack/?trknbr=123456789012");
    expect(trackingUrl("ROYAL_MAIL", "RR123456785GB")).toBe("https://www.royalmail.com/track-your-item#/tracking-results/RR123456785GB");
    expect(trackingUrl("DEUTSCHE_POST", "00340434161094042557")).toBe("https://www.dhl.de/de/privatkunden/pakete-empfangen/verfolgen.html?piececode=00340434161094042557");
    expect(trackingUrl("DHL", "1234567890")).toBe("https://www.dhl.com/global-en/home/tracking.html?tracking-id=1234567890&submit=1");
    expect(trackingUrl("CANADA_POST", "1234567890123456")).toBe("https://www.canadapost-postescanada.ca/track-reperage/en#/search?searchFor=1234567890123456");
    expect(trackingUrl("AUSTRALIA_POST", "RR123456785AU")).toBe("https://auspost.com.au/mypost/track/#/details/RR123456785AU");
    // Evri : sa page de suivi, où coller le numéro. « Autre » ou aucun transporteur : pas de lien.
    expect(trackingUrl("EVRI", "1234567890123456")).toBe("https://www.evri.com/track-a-parcel");
    expect(trackingUrl("OTHER", "X")).toBeNull();
    expect(trackingUrl(null, "X")).toBeNull();
    // Chaque transporteur nommé a une page de suivi.
    for (const carrier of CARRIERS.filter((c) => c !== "OTHER")) expect(trackingUrl(carrier, "1")).toMatch(/^https:\/\//);
  });

  it("offers the carriers of the country first, then the others, and has a name for each", () => {
    expect(carriersFor("FR").slice(0, 2)).toEqual(["LA_POSTE", "MONDIAL_RELAY"]);
    expect(carriersFor("US").slice(0, 3)).toEqual(["USPS", "UPS", "FEDEX"]);
    expect(carriersFor("GB").slice(0, 2)).toEqual(["ROYAL_MAIL", "EVRI"]);
    for (const country of ["FR", "US", "GB", "DE", "CA", "AU", "JP"]) {
      expect([...carriersFor(country)].sort()).toEqual([...CARRIERS].sort());
      expect(carriersFor(country).at(-1)).toBe("OTHER");
    }
    expect(Object.keys(CARRIER_NAMES).sort()).toEqual(CARRIERS.filter((c) => c !== "OTHER").sort());
    expect(normalizeTracking(" 1z 99 ")).toBe("1Z99");
  });
});

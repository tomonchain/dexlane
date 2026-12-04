import { country, currency, intlLocale } from "./i18n";

/** Sites eBay par pays (#221) : la recherche d'une carte s'ouvre sur celui du pays du compte. */
const EBAY_WEB: Record<string, string> = {
  FR: "www.ebay.fr", DE: "www.ebay.de", IT: "www.ebay.it", ES: "www.ebay.es", US: "www.ebay.com", GB: "www.ebay.co.uk", CA: "www.ebay.ca",
  AU: "www.ebay.com.au", AT: "www.ebay.at", BE: "www.ebay.be", NL: "www.ebay.nl", IE: "www.ebay.ie", CH: "www.ebay.ch", PL: "www.ebay.pl",
};

/** Recherche sur l'eBay du pays du compte ; sans site pour ce pays, eBay.fr en euros et eBay.com ailleurs. */
export function ebaySearchUrl(query: string): string {
  const host = EBAY_WEB[country()] ?? (currency() === "EUR" ? EBAY_WEB.FR! : EBAY_WEB.US!);
  return `https://${host}/sch/i.html?_nkw=${encodeURIComponent(query.trim())}`;
}

/** Recherche d'une carte sur Cardmarket, dans la langue de l'interface. */
export function cardmarketSearchUrl(name: string): string {
  const lang = intlLocale().startsWith("fr") ? "fr" : "en";
  return `https://www.cardmarket.com/${lang}/Pokemon/Products/Search?searchString=${encodeURIComponent(name)}`;
}

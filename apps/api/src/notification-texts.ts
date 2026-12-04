import type { InterfaceLocale } from "@dexlane/shared";

/**
 * Textes des notifications, par langue (#225). Une langue de l'interface qui n'a pas encore les siens reçoit l'anglais
 * (`pushTexts`). `intl` : la région des nombres et des montants.
 */
export interface PushTexts {
  intl: string;
  newOrders: (n: number) => string;
  targetOne: (name: string, price: string) => string;
  targetsMany: (n: number) => string;
  failed: (n: number) => string;
  published: (n: number) => string;
  suppliesToReorder: (n: number) => string;
  toPrepare: (n: number) => string;
  suppliesTitle: string;
  supplyOut: (name: string) => string;
  supplyLow: (name: string, onHand: number) => string;
  suppliesMany: (n: number, names: string) => string;
  reviewTitle: string;
  review: (who: string) => string;
  reviewsTitle: string;
  reviews: (n: number) => string;
  test: string;
  quotaReachedTitle: string;
  quotaReached: (limit: number) => string;
  quotaNearTitle: string;
  quotaNear: (used: number, limit: number) => string;
  dealTitle: string;
  deal: (card: string, total: string, percent: number) => string;
  dealsTitle: string;
  deals: (n: number, names: string) => string;
}

/** Singulier pour 1 seulement (anglais, allemand, espagnol, italien) ; le français l'emploie aussi pour 0. */
const one = (n: number, singular: string, plural: string) => (n === 1 ? singular : plural);

const fr: PushTexts = {
  intl: "fr-FR",
  newOrders: (n) => `${n} ${n <= 1 ? "nouvelle vente" : "nouvelles ventes"} à préparer`,
  targetOne: (name, price) => `${name} est sous votre prix cible (${price})`,
  targetsMany: (n) => `${n} cartes suivies sous votre prix cible`,
  failed: (n) => `${n} ${n <= 1 ? "mise en ligne en échec" : "mises en ligne en échec"}`,
  published: (n) => `${n} ${n <= 1 ? "carte mise en ligne" : "cartes mises en ligne"}`,
  suppliesToReorder: (n) => `${n} ${n <= 1 ? "fourniture à commander" : "fournitures à commander"}`,
  toPrepare: (n) => `${n} ${n <= 1 ? "vente attend" : "ventes attendent"} d'être préparée${n > 1 ? "s" : ""}`,
  suppliesTitle: "Fournitures à commander",
  supplyOut: (name) => `${name} : épuisé. Pensez à recommander.`,
  supplyLow: (name, onHand) => `${name} : plus que ${onHand}. Pensez à recommander.`,
  suppliesMany: (n, names) => `${n} fournitures arrivent à leur seuil : ${names}.`,
  reviewTitle: "Demander un avis",
  review: (who) => `${who} a reçu sa commande hier : c'est le moment de demander un avis.`,
  reviewsTitle: "Demander des avis",
  reviews: (n) => `${n} commandes livrées hier : c'est le moment de demander des avis.`,
  test: "Les notifications sont activées sur cet appareil.",
  quotaReachedTitle: "Quota du mois atteint",
  quotaReached: (limit) => `Tu as publié tes ${limit} cartes du mois. Ajoute un pack ou change de forfait pour continuer ; tes annonces en ligne ne bougent pas.`,
  quotaNearTitle: "80 % de ton quota",
  quotaNear: (used, limit) => `${used} cartes publiées sur ${limit} ce mois-ci.`,
  dealTitle: "Bonne affaire eBay",
  deal: (card, total, percent) => `${card} : ${total} port compris, ${percent} % sous son prix de vente.`,
  dealsTitle: "Bonnes affaires eBay",
  deals: (n, names) => `${n} annonces sous leur prix de vente : ${names}.`,
};

const en: PushTexts = {
  intl: "en-GB",
  newOrders: (n) => `${n} new ${one(n, "sale", "sales")} to prepare`,
  targetOne: (name, price) => `${name} is below your target price (${price})`,
  targetsMany: (n) => `${n} watched cards below your target price`,
  failed: (n) => `${n} ${one(n, "listing", "listings")} could not be published`,
  published: (n) => `${n} ${one(n, "card", "cards")} listed`,
  suppliesToReorder: (n) => `${n} ${one(n, "supply", "supplies")} to reorder`,
  toPrepare: (n) => `${n} ${one(n, "sale", "sales")} waiting to be prepared`,
  suppliesTitle: "Supplies to reorder",
  supplyOut: (name) => `${name}: out of stock. Time to reorder.`,
  supplyLow: (name, onHand) => `${name}: only ${onHand} left. Time to reorder.`,
  suppliesMany: (n, names) => `${n} supplies are running low: ${names}.`,
  reviewTitle: "Ask for a review",
  review: (who) => `${who} received their order yesterday: time to ask for a review.`,
  reviewsTitle: "Ask for reviews",
  reviews: (n) => `${n} orders were delivered yesterday: time to ask for reviews.`,
  test: "Notifications are on for this device.",
  quotaReachedTitle: "Monthly quota reached",
  quotaReached: (limit) => `You have published your ${limit} cards this month. Add a pack or upgrade to keep publishing; listings already online are not affected.`,
  quotaNearTitle: "80% of your quota used",
  quotaNear: (used, limit) => `${used} of ${limit} cards published this month.`,
  dealTitle: "eBay deal",
  deal: (card, total, percent) => `${card}: ${total} with shipping, ${percent}% below its sale price.`,
  dealsTitle: "eBay deals",
  deals: (n, names) => `${n} listings below their sale price: ${names}.`,
};

const de: PushTexts = {
  intl: "de-DE",
  newOrders: (n) => one(n, `${n} neuer Verkauf vorzubereiten`, `${n} neue Verkäufe vorzubereiten`),
  targetOne: (name, price) => `${name} liegt unter deinem Zielpreis (${price})`,
  targetsMany: (n) => `${n} beobachtete Karten unter deinem Zielpreis`,
  failed: (n) => one(n, `${n} Angebot konnte nicht veröffentlicht werden`, `${n} Angebote konnten nicht veröffentlicht werden`),
  published: (n) => one(n, `${n} Karte eingestellt`, `${n} Karten eingestellt`),
  suppliesToReorder: (n) => `${n}× Versandmaterial nachzubestellen`,
  toPrepare: (n) => one(n, `${n} Verkauf wartet auf die Vorbereitung`, `${n} Verkäufe warten auf die Vorbereitung`),
  suppliesTitle: "Versandmaterial nachbestellen",
  supplyOut: (name) => `${name}: aufgebraucht. Zeit zum Nachbestellen.`,
  supplyLow: (name, onHand) => `${name}: nur noch ${onHand}. Zeit zum Nachbestellen.`,
  suppliesMany: (n, names) => `${n} Versandmaterialien gehen zur Neige: ${names}.`,
  reviewTitle: "Um eine Bewertung bitten",
  review: (who) => `${who} hat die Bestellung gestern erhalten: Zeit, um eine Bewertung zu bitten.`,
  reviewsTitle: "Um Bewertungen bitten",
  reviews: (n) => `${n} Bestellungen wurden gestern zugestellt: Zeit, um Bewertungen zu bitten.`,
  test: "Benachrichtigungen sind auf diesem Gerät aktiviert.",
  quotaReachedTitle: "Monatskontingent erreicht",
  quotaReached: (limit) => `Du hast deine ${limit} Karten für diesen Monat veröffentlicht. Füge ein Paket hinzu oder wechsle den Tarif, um weiterzumachen; deine Online-Angebote bleiben unverändert.`,
  quotaNearTitle: "80 % deines Kontingents verbraucht",
  quotaNear: (used, limit) => `${used} von ${limit} Karten in diesem Monat veröffentlicht.`,
  dealTitle: "eBay-Schnäppchen",
  deal: (card, total, percent) => `${card}: ${total} inkl. Versand, ${percent} % unter dem Verkaufspreis.`,
  dealsTitle: "eBay-Schnäppchen",
  deals: (n, names) => `${n} Angebote unter ihrem Verkaufspreis: ${names}.`,
};

const es: PushTexts = {
  intl: "es-ES",
  newOrders: (n) => one(n, `${n} venta nueva por preparar`, `${n} ventas nuevas por preparar`),
  targetOne: (name, price) => `${name} está por debajo de tu precio objetivo (${price})`,
  targetsMany: (n) => `${n} cartas seguidas por debajo de tu precio objetivo`,
  failed: (n) => one(n, `${n} anuncio no se ha podido publicar`, `${n} anuncios no se han podido publicar`),
  published: (n) => one(n, `${n} carta publicada`, `${n} cartas publicadas`),
  suppliesToReorder: (n) => one(n, `${n} suministro por pedir`, `${n} suministros por pedir`),
  toPrepare: (n) => one(n, `${n} venta espera a ser preparada`, `${n} ventas esperan a ser preparadas`),
  suppliesTitle: "Suministros por pedir",
  supplyOut: (name) => `${name}: agotado. Toca volver a pedir.`,
  supplyLow: (name, onHand) => `${name}: solo ${one(onHand, "queda", "quedan")} ${onHand}. Toca volver a pedir.`,
  suppliesMany: (n, names) => `${n} suministros están llegando a su mínimo: ${names}.`,
  reviewTitle: "Pedir una valoración",
  review: (who) => `${who} recibió su pedido ayer: es el momento de pedir una valoración.`,
  reviewsTitle: "Pedir valoraciones",
  reviews: (n) => `${n} pedidos entregados ayer: es el momento de pedir valoraciones.`,
  test: "Las notificaciones están activadas en este dispositivo.",
  quotaReachedTitle: "Cuota del mes alcanzada",
  quotaReached: (limit) => `Has publicado tus ${limit} cartas del mes. Añade un pack o cambia de plan para seguir; tus anuncios en línea no cambian.`,
  quotaNearTitle: "80 % de tu cuota",
  quotaNear: (used, limit) => `${used} de ${limit} cartas publicadas este mes.`,
  dealTitle: "Chollo de eBay",
  deal: (card, total, percent) => `${card}: ${total} con envío incluido, un ${percent} % por debajo de su precio de venta.`,
  dealsTitle: "Chollos de eBay",
  deals: (n, names) => `${n} anuncios por debajo de su precio de venta: ${names}.`,
};

const it: PushTexts = {
  intl: "it-IT",
  newOrders: (n) => one(n, `${n} nuova vendita da preparare`, `${n} nuove vendite da preparare`),
  targetOne: (name, price) => `${name} è sotto il tuo prezzo obiettivo (${price})`,
  targetsMany: (n) => `${n} carte seguite sotto il tuo prezzo obiettivo`,
  failed: (n) => one(n, `${n} inserzione non pubblicata`, `${n} inserzioni non pubblicate`),
  published: (n) => one(n, `${n} carta pubblicata`, `${n} carte pubblicate`),
  suppliesToReorder: (n) => one(n, `${n} materiale da ordinare`, `${n} materiali da ordinare`),
  toPrepare: (n) => one(n, `${n} vendita in attesa di preparazione`, `${n} vendite in attesa di preparazione`),
  suppliesTitle: "Materiali da ordinare",
  supplyOut: (name) => `${name}: esaurito. È ora di riordinare.`,
  supplyLow: (name, onHand) => `${name}: ne ${one(onHand, "resta", "restano")} solo ${onHand}. È ora di riordinare.`,
  suppliesMany: (n, names) => `${n} materiali stanno per finire: ${names}.`,
  reviewTitle: "Chiedi una recensione",
  review: (who) => `${who} ha ricevuto l'ordine ieri: è il momento di chiedere una recensione.`,
  reviewsTitle: "Chiedi le recensioni",
  reviews: (n) => `${n} ordini consegnati ieri: è il momento di chiedere le recensioni.`,
  test: "Le notifiche sono attive su questo dispositivo.",
  quotaReachedTitle: "Quota del mese raggiunta",
  quotaReached: (limit) => `Hai pubblicato le tue ${limit} carte del mese. Aggiungi un pacchetto o cambia piano per continuare; le tue inserzioni online non cambiano.`,
  quotaNearTitle: "80% della tua quota",
  quotaNear: (used, limit) => `${used} carte pubblicate su ${limit} questo mese.`,
  dealTitle: "Occasione eBay",
  deal: (card, total, percent) => `${card}: ${total} spedizione inclusa, ${percent}% sotto il suo prezzo di vendita.`,
  dealsTitle: "Occasioni eBay",
  deals: (n, names) => `${n} inserzioni sotto il loro prezzo di vendita: ${names}.`,
};

const ja: PushTexts = {
  intl: "ja-JP",
  newOrders: (n) => `新しい注文 ${n} 件の準備が必要です`,
  targetOne: (name, price) => `${name} が目標価格を下回りました（${price}）`,
  targetsMany: (n) => `ウォッチ中のカード ${n} 枚が目標価格を下回りました`,
  failed: (n) => `${n} 件を出品できませんでした`,
  published: (n) => `${n} 枚を出品しました`,
  suppliesToReorder: (n) => `梱包資材 ${n} 種類の補充が必要です`,
  toPrepare: (n) => `${n} 件の注文が準備待ちです`,
  suppliesTitle: "梱包資材の補充",
  supplyOut: (name) => `${name}：在庫切れです。補充しましょう。`,
  supplyLow: (name, onHand) => `${name}：残り ${onHand} 個です。補充しましょう。`,
  suppliesMany: (n, names) => `梱包資材 ${n} 種類が残りわずかです：${names}。`,
  reviewTitle: "評価を依頼",
  review: (who) => `${who} さんに昨日注文が届きました。評価を依頼しましょう。`,
  reviewsTitle: "評価を依頼",
  reviews: (n) => `昨日 ${n} 件の注文が配達されました。評価を依頼しましょう。`,
  test: "この端末で通知が有効になりました。",
  quotaReachedTitle: "今月の上限に達しました",
  quotaReached: (limit) => `今月の ${limit} 枚をすべて出品しました。続けるにはパックを追加するか、プランを変更してください。出品中のカードに影響はありません。`,
  quotaNearTitle: "上限の 80% を使用しました",
  quotaNear: (used, limit) => `今月は ${limit} 枚中 ${used} 枚を出品しました。`,
  dealTitle: "eBay のお買い得品",
  deal: (card, total, percent) => `${card}：送料込み ${total}、販売価格より ${percent}% 安くなっています。`,
  dealsTitle: "eBay のお買い得品",
  deals: (n, names) => `${n} 件の出品が販売価格を下回っています：${names}。`,
};
const pt: PushTexts = {
  intl: "pt-BR",
  newOrders: (n) => one(n, `${n} nova venda para preparar`, `${n} novas vendas para preparar`),
  targetOne: (name, price) => `${name} está abaixo do seu preço-alvo (${price})`,
  targetsMany: (n) => `${n} cartas acompanhadas abaixo do seu preço-alvo`,
  failed: (n) => one(n, `${n} anúncio não pôde ser publicado`, `${n} anúncios não puderam ser publicados`),
  published: (n) => one(n, `${n} carta anunciada`, `${n} cartas anunciadas`),
  suppliesToReorder: (n) => one(n, `${n} material de envio para repor`, `${n} materiais de envio para repor`),
  toPrepare: (n) => one(n, `${n} venda aguardando preparação`, `${n} vendas aguardando preparação`),
  suppliesTitle: "Materiais de envio para repor",
  supplyOut: (name) => `${name}: acabou. Hora de repor.`,
  supplyLow: (name, onHand) => one(onHand, `${name}: só resta ${onHand}. Hora de repor.`, `${name}: só restam ${onHand}. Hora de repor.`),
  suppliesMany: (n, names) => `${n} materiais de envio estão acabando: ${names}.`,
  reviewTitle: "Pedir uma avaliação",
  review: (who) => `${who} recebeu o pedido ontem: hora de pedir uma avaliação.`,
  reviewsTitle: "Pedir avaliações",
  reviews: (n) => `${n} pedidos foram entregues ontem: hora de pedir avaliações.`,
  test: "As notificações estão ativadas neste dispositivo.",
  quotaReachedTitle: "Cota do mês atingida",
  quotaReached: (limit) => `Você publicou suas ${limit} cartas deste mês. Adicione um pacote ou mude de plano para continuar; seus anúncios já publicados não são afetados.`,
  quotaNearTitle: "80% da sua cota usada",
  quotaNear: (used, limit) => `${used} de ${limit} cartas publicadas neste mês.`,
  dealTitle: "Oferta no eBay",
  deal: (card, total, percent) => `${card}: ${total} com frete, ${percent}% abaixo do preço de venda.`,
  dealsTitle: "Ofertas no eBay",
  deals: (n, names) => `${n} anúncios abaixo do preço de venda: ${names}.`,
};
const TEXTS: Partial<Record<InterfaceLocale, PushTexts>> & { fr: PushTexts; en: PushTexts } = { fr, en, de, es, it, pt, ja };

/** Les textes d'une langue de l'interface : les siens s'ils existent, sinon l'anglais. */
export const pushTexts = (locale: InterfaceLocale): PushTexts => TEXTS[locale] ?? TEXTS.en;

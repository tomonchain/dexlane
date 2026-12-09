import { readFileSync } from "node:fs";
import { deflateSync, crc32 } from "node:zlib";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { EDITION } from "../config/edition";
import { E2E_API_PORT, E2E_CRON_SECRET, E2E_EMAIL, E2E_PASSWORD, E2E_TOKEN } from "./constants";

/** Version de l'application : celle du package.json racine (#293). */
const rootPackage = JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8")) as { version: string };

/** PNG valide de la largeur voulue : la largeur choisit le scénario du lecteur factice (e2e/harness.ts). */
function png(width: number, height = 14): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const checksum = Buffer.alloc(4);
    checksum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, checksum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // 8 bits par canal
  header[9] = 2; // RVB
  const rowLength = width * 3 + 1;
  const pixels = Buffer.alloc(rowLength * height, 0x80);
  for (let y = 0; y < height; y++) pixels[y * rowLength] = 0; // filtre « aucun »
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header), chunk("IDAT", deflateSync(pixels)), chunk("IEND", Buffer.alloc(0)),
  ]);
}

const CLEAR = 10;
const PARTIAL_NAME = 11;
const OUTAGE = 12;

const takePhoto = (page: Page, scenario: number) =>
  page.getByTestId("photo-input").setInputFiles({ name: "carte.png", mimeType: "image/png", buffer: png(scenario) });

/** Ouvre une session ; définit le mot de passe au passage si le parcours est lancé seul sur une base neuve. */
async function login(page: Page) {
  // Le propriétaire de l'installation : créé avec le jeton d'installation s'il n'existe pas encore, puis connecté.
  const { passwordSet } = (await (await page.request.get("/auth")).json()) as { passwordSet: boolean };
  if (!passwordSet) expect((await page.request.post("/auth", { data: { setupToken: E2E_TOKEN, email: E2E_EMAIL, newPassword: E2E_PASSWORD } })).ok()).toBe(true);
  expect((await page.request.post("/api/auth/sign-in/email", { data: { email: E2E_EMAIL, password: E2E_PASSWORD } })).ok()).toBe(true);
  // L'assistant de démarrage a son propre parcours : ailleurs, il est considéré comme terminé.
  expect((await page.request.put("/api/app-settings", { data: { onboardingDone: true } })).ok()).toBe(true);
}

/**
 * Ouvre ou ferme l'accès anticipé du compte (fonctionnalités en test, #97 : Achats…), par l'API de test (e2e/harness.ts).
 * À appeler avant de charger une page : l'interface le lit une fois par chargement.
 */
async function earlyAccess(page: Page, beta: boolean, accountId?: string) {
  expect((await page.request.post(`http://127.0.0.1:${E2E_API_PORT}/__test/beta`, { data: { beta, accountId } })).ok()).toBe(true);
}
// Chaque parcours part sans accès anticipé, même si le précédent l'a ouvert puis s'est arrêté en route.
test.afterEach(async ({ page }) => earlyAccess(page, false));

/** Choisit l'emplacement dans la feuille, en le créant s'il n'existe pas encore. */
async function chooseLocation(page: Page, code: string) {
  const field = page.getByRole("button", { name: "Emplacement", exact: true });
  await field.click();
  await page.getByLabel("Filtrer les emplacements").fill(code.toLowerCase());
  await page.getByRole("button", { name: /Créer l'emplacement/ }).or(page.getByRole("radio", { name: code, exact: true })).first().click();
  await expect(field).toContainText(code);
}

/** Ouvre la fiche d'une carte du stock (sur téléphone, dans une feuille) à partir de sa référence d'offre. */
async function openStockCard(page: Page, offerSku: string) {
  await page.goto("/stock");
  await page.getByLabel("Rechercher dans le stock").fill(offerSku);
  await page.getByTestId(`stock-${offerSku}`).click();
  const panel = page.getByTestId("stock-inspector");
  await expect(panel).toBeVisible();
  await unfold(panel);
  return panel;
}

/**
 * Déplie les blocs repliés de la fiche d'une carte (#284) : les parcours en lisent tout le contenu. Le choix est gardé
 * sur l'appareil : dans un même parcours, les fiches suivantes s'ouvrent dépliées.
 */
async function unfold(card: Locator) {
  await expect(card.getByTestId("stock-fold-listing")).toBeVisible();
  for (const id of ["listing", "history", "positions", "grading", "movements"]) {
    const toggle = card.getByTestId(`stock-fold-${id}`).getByRole("button").first();
    if ((await toggle.getAttribute("aria-expanded")) === "false") await toggle.click();
  }
}

const confirm = (page: Page) => page.getByTestId("confirm");
const onHand = (page: Page) => page.getByTestId("on-hand");
/** Où mène « / » sans session : la page d'accueil publique, ou la connexion pour une instance qui n'en a pas. */
const signedOutHome = (url: URL) => url.pathname === (EDITION.landing ? "/" : "/login");

/**
 * Ferme la session par requête. La page quitte d'abord l'application : sinon une de ses requêtes encore en route reçoit
 * 401 et l'envoie vers /login?next=…, en concurrence avec la navigation suivante du parcours (#299).
 */
async function signOut(page: Page) {
  await page.goto("about:blank");
  await page.request.post("/api/auth/sign-out", { data: {} });
}
/** Bandeau d'erreur de l'application (Next ajoute son propre role="alert" pour l'annonce des pages). */
const errorBanner = (page: Page) => page.locator('[data-slot="alert"][data-variant="destructive"]');

test("première utilisation : l'assistant crée le compte, la boutique, règle le scan, importe une série, crée les emplacements, les envois et la stratégie de prix", async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto("/stock?section=positions");
  await page.waitForURL(/\/welcome$/);
  await expect(page.getByRole("heading", { name: "Crée ton compte" })).toBeVisible();

  // 1. Compte : un mauvais jeton est refusé, le bon crée le compte.
  await page.getByLabel("Jeton d'installation").fill("pas-le-bon-jeton-pas-le-bon-jeton");
  await page.getByLabel("Adresse e-mail").fill(E2E_EMAIL);
  await page.getByLabel(/^Mot de passe/).fill(E2E_PASSWORD);
  await page.getByLabel("Confirmer le mot de passe").fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Créer mon compte" }).click();
  await expect(errorBanner(page)).toHaveText("Jeton d'installation refusé.");
  await page.getByLabel("Jeton d'installation").fill(E2E_TOKEN);
  await page.getByRole("button", { name: "Créer mon compte" }).click();

  // 2. Boutique : le nom et l'adresse imprimés sur les bons et les reçus.
  await expect(page.getByRole("heading", { name: "Ta boutique" })).toBeVisible();
  await page.getByLabel("Nom de la boutique").fill("Cartes du Lac");
  await page.getByLabel("Adresse").fill("3 rue du Lac\n74000 Annecy");
  await page.getByRole("button", { name: "Continuer" }).click();

  // 3. Mode de scan.
  await expect(page.getByRole("heading", { name: "Comment scannes-tu tes cartes ?" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Continuer" })).toBeDisabled();
  await page.getByRole("radio", { name: /Appareil photo du téléphone/ }).click();
  await page.getByRole("button", { name: "Continuer" }).click();

  // 4. Séries (propriétaire de l'installation) : les séries déjà présentes sont cochées d'office, « 151 » s'importe avec une barre d'avancement.
  await expect(page.getByRole("heading", { name: "Quelles séries as-tu ?" })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: /Ténèbres Embrasées/ })).toBeDisabled();
  // Les cartes anglaises ont leur propre catalogue : rien n'y est encore importé.
  await page.getByLabel("Langue des cartes").selectOption("en");
  await expect(page.getByRole("checkbox", { name: /Ténèbres Embrasées/ })).toBeEnabled();
  await page.getByLabel("Rechercher une série").fill("151");
  await page.getByRole("checkbox", { name: /^151/ }).check();
  await page.getByRole("button", { name: "Importer 1 série" }).click();
  await expect(page.getByTestId("import-progress")).toContainText("Import terminé");
  await expect(page.getByTestId("import-progress")).toContainText("1 / 1");
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "1");
  await page.getByRole("button", { name: "Continuer" }).click();

  // 5. Emplacements : deux boîtes et un classeur, nommés d'office.
  await page.getByLabel("Nombre de boîtes").fill("2");
  await page.getByLabel("Nombre de classeurs").fill("1");
  await expect(page.getByTestId("location-preview")).toHaveText("BOITE-01  BOITE-02  CLASSEUR-01");
  await page.getByRole("button", { name: "Créer 3 emplacements" }).click();

  // 6. Envois et prix : l'affranchissement et la stratégie choisie sont enregistrés ; un montant illisible est refusé.
  await expect(page.getByRole("heading", { name: "Tes envois et tes prix" })).toBeVisible();
  await expect(page.getByRole("radio", { name: /Équilibré/ })).toBeChecked();
  await page.getByRole("radio", { name: /Vendre vite/ }).click();
  await page.getByLabel("Lettre suivie").fill("abc");
  await page.getByRole("button", { name: "Terminer" }).click();
  await expect(page.getByText("Lettre suivie : montant invalide.")).toBeVisible();
  await page.getByLabel("Lettre suivie").fill("2,90");
  await page.getByRole("button", { name: "Terminer" }).click();
  await expect(page.getByRole("heading", { name: "Tout est prêt" })).toBeVisible();
  await page.getByRole("button", { name: "Aller au stock" }).click();
  await page.waitForURL(/\/stock$/);
  await expect(page.getByRole("heading", { name: "Stock" })).toBeVisible();

  // Tout a été enregistré, et l'assistant ne se rouvre plus.
  const json = async (path: string) => (await page.request.get(path)).json();
  expect(await json("/api/app-settings")).toMatchObject({ onboardingDone: true, intakeMode: "CAMERA" });
  expect((await json("/api/pricing/settings")).strategy).toBe("FAST");
  expect(((await json("/api/locations")).locations as { code: string }[]).map((l) => l.code)).toEqual(expect.arrayContaining(["BOITE-01", "BOITE-02", "CLASSEUR-01"]));
  expect((await json("/api/app-settings")).seller).toMatchObject({ name: "Cartes du Lac", address: "3 rue du Lac\n74000 Annecy" });
  expect((await json("/api/shipping-costs")).postage).toEqual({ LETTER_UNTRACKED: null, LETTER_TRACKED: 290, PARCEL_TRACKED: null });
  await page.request.put("/api/shipping-costs", { data: { postage: { LETTER_UNTRACKED: null, LETTER_TRACKED: null, PARCEL_TRACKED: null }, supplies: (await json("/api/shipping-costs")).supplies } });
  await page.request.put("/api/app-settings", { data: { seller: { name: "", address: "", legal: "" } } });
  await page.request.put("/api/pricing/settings", { data: { ...(await json("/api/pricing/settings")), strategy: "BALANCED" } });
  await page.goto("/stock?section=positions");
  await expect(page.getByRole("heading", { name: "Stock" })).toBeVisible();
  await expect(page.getByTestId("stock-tabs").getByRole("link", { name: "Positions" })).toHaveAttribute("aria-current", "page");

  // Déconnexion depuis le compte, puis retour par l'adresse e-mail et le mot de passe.
  await page.getByTestId("more-button").click();
  await page.getByTestId("more-sheet").getByRole("link", { name: "Réglages" }).click();
  await page.getByRole("link", { name: /^Compte/ }).click();
  await page.getByRole("button", { name: "Se déconnecter" }).click();
  await page.waitForURL(/\/login$/);
  await expect(page.getByRole("heading", { name: "Connexion" })).toBeVisible();
  await expect(page.getByLabel("Jeton d'installation")).toHaveCount(0);

  await page.getByLabel("Adresse e-mail").fill(E2E_EMAIL);
  await page.getByLabel("Mot de passe", { exact: true }).fill("ce-n-est-pas-ca");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(errorBanner(page)).toHaveText("Adresse e-mail ou mot de passe incorrect.");
  await page.getByLabel("Mot de passe", { exact: true }).fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByRole("heading", { name: "Aujourd'hui" })).toBeVisible();

  // Sans session, l'API relayée reste fermée.
  await page.context().clearCookies();
  expect((await page.request.get("/api/inventory")).status()).toBe(401);
});

test("photo lisible : la carte entre en stock et se retrouve dans l'inventaire", async ({ page }) => {
  await login(page);
  await page.goto("/add");
  await chooseLocation(page, "BOX-A/ROW-01");

  await takePhoto(page, CLEAR);
  await expect(page.getByText("Identification sûre.")).toBeVisible();
  await expect(page.getByRole("radio", { name: /Fouinar/ })).toBeChecked();
  await expect(page.getByRole("radio", { name: "Reverse" })).toBeChecked();
  await expect(confirm(page)).toHaveText("Reste : l'état");
  // Valider avec une étape manquante y mène : l'étape « État » défile à l'écran et se signale, rien n'est enregistré.
  await confirm(page).click();
  const conditionStep = page.locator("#etape-etat");
  await expect(conditionStep).toHaveAttribute("data-attention", "true");
  await expect(conditionStep).toBeInViewport();
  await expect(onHand(page)).toHaveCount(0);

  await page.getByRole("radio", { name: "Near Mint" }).click();
  await page.getByRole("button", { name: "Quantité : plus" }).click();
  await page.getByLabel("Coût unitaire (€)").fill("1,50");
  // Enregistrement en arrière-plan : même lent, il ne bloque pas la carte suivante.
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/inventory/receive", async (route) => { await held; await route.continue(); });
  await confirm(page).dblclick(); // un double appui ne doit créer qu'une position
  await expect(page.getByTestId("entry-saving")).toContainText("Fouinar");
  await expect(page.getByRole("button", { name: "Photographier la suivante" })).toBeEnabled();
  await expect(page.getByTestId("session-entry-pending")).toHaveCount(1);
  release();

  await expect(page.getByText("Entrée en stock enregistrée.")).toBeVisible();
  await expect(page.getByTestId("session-entry-pending")).toHaveCount(0);
  const sku = await page.getByTestId("unit-sku").innerText();
  expect(sku).toMatch(/^SI-\d{6}$/);
  await expect(page.getByText("OF-SWSH3-136-FR-R-NM")).toBeVisible();

  // L'ancienne adresse des positions mène à la rubrique du stock, filtre d'emplacement compris (#188).
  await page.goto("/inventory?location=BOX-A");
  await page.waitForURL(/\/stock\?section=positions&location=BOX-A$/);
  await expect(page.getByLabel("Emplacement", { exact: true })).toHaveValue("BOX-A");
  await expect(page.getByRole("status").filter({ hasText: "position" })).toHaveText("1 position");
  await page.getByRole("link", { name: /Fouinar/ }).click();
  await expect(onHand(page)).toHaveText("2");
  // Achetée 1,50 € alors que le marché est plus bas : le coût s'affiche, et le prix est tenu à ce coût.
  await expect(page.getByText("1,50 €").first()).toBeVisible();
  await expect(page.getByTestId("offer-pricing")).toContainText("prix tenu au coût");
  await expect(page.getByText(sku)).toBeVisible();
});

test("verso : photographié après le recto, il suit la carte en stock ; la session peut le demander pour chaque carte", async ({ page }) => {
  await login(page);
  await page.goto("/add");
  await chooseLocation(page, "BOX-VERSO");
  await page.getByRole("switch", { name: "Demander le verso" }).click();

  const uploads: string[] = [];
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (url.pathname === "/api/photos" && response.request().method() === "POST") uploads.push(url.searchParams.get("kind") ?? "");
  });
  await takePhoto(page, CLEAR);
  await expect(page.getByText("Identification sûre.")).toBeVisible();
  await page.getByRole("radio", { name: "Near Mint" }).click();
  // La session demande le verso : tant qu'il manque, la validation y ramène.
  await expect(confirm(page)).toHaveText("Reste : le verso");

  const back = page.getByTestId("back-photo");
  await page.getByTestId("back-input").setInputFiles({ name: "verso.png", mimeType: "image/png", buffer: png(30) });
  await expect(back.getByText("Verso enregistré : il suivra la carte en stock.")).toBeVisible();
  await expect(back.getByRole("img", { name: "Photo du verso" })).toBeVisible();
  expect(uploads).toContain("SCAN_BACK");
  await expect(confirm(page)).toHaveText("Entrer en stock");

  // Verso retiré : la photo déposée est supprimée et la validation l'attend de nouveau ; repris, il compte.
  const removed = page.waitForResponse((r) => r.request().method() === "DELETE" && new URL(r.url()).pathname.startsWith("/api/photos/"));
  await back.getByRole("button", { name: "Retirer la photo du verso" }).click();
  expect((await removed).ok()).toBe(true);
  await expect(confirm(page)).toHaveText("Reste : le verso");
  await page.getByTestId("back-input").setInputFiles({ name: "verso.png", mimeType: "image/png", buffer: png(31) });
  await expect(back.getByText("Verso enregistré : il suivra la carte en stock.")).toBeVisible();

  await confirm(page).click();
  await expect(page.getByText("Entrée en stock enregistrée.")).toBeVisible();
  const sku = await page.getByTestId("unit-sku").innerText();

  // Carte suivante, sans verso cette fois : « Sans verso » lève le rappel pour cette carte seulement.
  await page.getByRole("button", { name: "Photographier la suivante" }).click();
  await takePhoto(page, CLEAR);
  await expect(page.getByText("Identification sûre.")).toBeVisible();
  await expect(page.getByTestId("back-photo").getByRole("img")).toHaveCount(0);
  await page.getByRole("radio", { name: "Near Mint" }).click();
  await expect(confirm(page)).toHaveText("Reste : le verso");
  await page.getByTestId("back-photo").getByRole("button", { name: "Sans verso" }).click();
  await expect(confirm(page)).toHaveText("Entrer en stock");
  await confirm(page).click();
  await expect(page.getByText("Entrée en stock enregistrée.")).toBeVisible();

  // La première position porte ses deux faces, la seconde le recto seul.
  await page.goto(`/inventory/${sku}`);
  const photos = page.getByTestId("position-photos");
  await expect(photos.getByRole("img", { name: "Recto" })).toHaveCount(1);
  await expect(photos.getByRole("img", { name: "Verso" })).toHaveCount(1);
});

test("lecture incertaine : rien n'est présélectionné, le brouillon se valide depuis la fiche", async ({ page }) => {
  await login(page);
  await page.goto("/add");
  await chooseLocation(page, "BOX-B");

  await takePhoto(page, PARTIAL_NAME);
  await expect(page.getByText("À vérifier : choisis la bonne carte.")).toBeVisible();
  await expect(page.getByText("nom partiellement lisible")).toBeVisible();
  await expect(page.getByRole("radio", { name: /Fouinar/ })).not.toBeChecked();
  await expect(confirm(page)).toHaveText("Reste : la carte, l'état");

  await page.getByRole("radio", { name: /Fouinar/ }).click();
  await expect(confirm(page)).toHaveText("Reste : la variante, l'état"); // finition non lue : pas de variante suggérée
  await page.getByRole("radio", { name: "Normale" }).click();
  await page.getByRole("radio", { name: "Excellent" }).click();
  await page.getByRole("switch", { name: "Brouillon" }).click();
  await confirm(page).click();

  await expect(page.getByText("Brouillon : non vendable")).toBeVisible();
  await page.getByRole("link", { name: "Voir la fiche" }).click();
  await expect(page.getByTestId("sellable")).toHaveText("0");
  await page.getByRole("button", { name: "Valider (rendre vendable)" }).click();
  await expect(page.getByText("Active", { exact: true })).toBeVisible();
  await expect(page.getByTestId("sellable")).toHaveText("1");
});

test("panne de lecture : recherche manuelle et exemplaire unique", async ({ page }) => {
  await login(page);
  await page.goto("/add");
  await chooseLocation(page, "BOX-C");

  await takePhoto(page, OUTAGE);
  await expect(errorBanner(page)).toContainText("lecture automatique est indisponible");

  await page.getByLabel("Nom").fill("dracaufeu");
  await page.getByRole("button", { name: "Rechercher dans le catalogue" }).click();
  await page.getByRole("radio", { name: /Dracaufeu/ }).click();
  await page.getByRole("radiogroup", { name: "Variante" }).getByRole("radio").first().click();
  await page.getByRole("radio", { name: "Mint", exact: true }).click();
  await page.getByRole("switch", { name: "Exemplaire unique" }).click();
  await expect(page.getByRole("spinbutton", { name: "Quantité" })).toHaveValue("1");
  await confirm(page).click();

  await expect(page.getByText("Entrée en stock enregistrée.")).toBeVisible();
  const sku = await page.getByTestId("unit-sku").innerText();
  await expect(page.getByText(new RegExp(`OF-BASE1-004-FR-.*-MT-U${sku.slice(3)}`))).toBeVisible();
});

test("vrac : entrée du lot, correction après comptage, extraction d'une carte", async ({ page }) => {
  await login(page);
  await page.goto("/bulk");
  await page.getByRole("radio", { name: "peu communes" }).click();
  await page.getByLabel("Nombre de cartes").fill("1000");
  await page.getByLabel("Coût total du lot (€)").fill("20");
  await chooseLocation(page, "BOX-VRAC");
  await page.getByRole("button", { name: "Enregistrer le lot" }).click();
  await expect(page.getByText("Lot enregistré.")).toBeVisible();
  await expect(page.getByText("Coût unitaire retenu : 0,02 €")).toBeVisible();

  await page.getByRole("link", { name: "Voir la fiche" }).click();
  await expect(onHand(page)).toHaveText("1000");
  await page.getByRole("button", { name: "Corriger le stock" }).click();
  await page.getByRole("button", { name: "Quantité comptée : moins" }).click();
  await page.getByLabel("Motif (obligatoire)").fill("recomptage");
  await page.getByRole("button", { name: "Enregistrer l'écart (−1)" }).click();
  await expect(onHand(page)).toHaveText("999");
  await expect(page.getByRole("listitem").filter({ hasText: "Correction" })).toContainText("recomptage");

  await page.getByRole("link", { name: "Extraire une carte" }).click();
  await expect(page.getByText("Extraction du vrac")).toBeVisible();
  await expect(page.getByLabel("Coût unitaire (€)")).toHaveCount(0); // le coût vient du lot
  await chooseLocation(page, "BOX-A/ROW-02");
  await takePhoto(page, CLEAR);
  await page.getByRole("radio", { name: "Near Mint" }).click();
  await expect(confirm(page)).toHaveText("Extraire et ranger");
  await confirm(page).click();
  await expect(page.getByText("Entrée en stock enregistrée.")).toBeVisible();
  await expect(page.getByText("(998 cartes disponibles)")).toBeVisible();

  await page.getByRole("link", { name: "Retour au lot" }).click();
  await expect(onHand(page)).toHaveText("998");
  await expect(page.getByText("Extraction du vrac")).toBeVisible();
});

test("catalogue : onglets, import d'une série, détail, puis recherche par autocomplétion de série", async ({ page }) => {
  await login(page);
  await page.goto("/catalog");
  // Catalogue en français : la liste des séries n'a pas encore été lue, il n'est donc pas « complet ».
  await expect(page.getByTestId("catalog-import")).toContainText(/Catalogue en français : \d+ séries sur \d+/);
  await expect(page.getByTestId("catalog-import").getByRole("button", { name: "Tout importer maintenant" })).toBeVisible();
  await expect(page.getByRole("tab", { name: /^Importées/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tab", { name: /^Importées/ })).toContainText("2");
  await page.getByRole("button", { name: "Actualiser la liste" }).click();

  // Les séries se regroupent par bloc, et le bloc sert de filtre.
  await expect(page.getByRole("heading", { name: "Épée et Bouclier" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Wizards" })).toBeVisible();
  await page.getByLabel("Bloc").selectOption({ label: "Wizards (1)" });
  await expect(page.getByTestId("set-base1")).toBeVisible();
  await expect(page.getByTestId("set-swsh3")).toHaveCount(0);
  await page.getByLabel("Bloc").selectOption("");

  const pending = page.getByRole("tab", { name: /^Non importées/ });
  await expect(pending).toContainText("1");
  await pending.click();
  const set = page.getByTestId("set-sv03.5");
  await expect(set).toContainText("207 cartes");
  await expect(page.getByTestId("set-swsh3")).toHaveCount(0);
  await set.getByRole("button", { name: "Importer" }).click();

  // La série passe dans l'onglet « Importées », que l'écran suit.
  await expect(page.getByRole("tab", { name: /^Importées/ })).toHaveAttribute("aria-selected", "true");
  await expect(set).toContainText("1 carte importée");
  await expect(pending).toContainText("0");

  await set.getByRole("link", { name: "Voir la série 151" }).click();
  await expect(page.getByRole("heading", { name: "151" })).toBeVisible();
  const mew = page.getByTestId("card-151");
  await expect(mew).toContainText("Mew-ex");
  await expect(mew).toContainText("€");
  await page.getByLabel("Filtrer les cartes").fill("pikachu");
  await expect(page.getByText("Aucune carte ne correspond")).toBeVisible();

  // Dans le scanner, la série se choisit par son nom et suffit à retrouver ses cartes.
  await page.goto("/add");
  await page.getByRole("button", { name: "Rechercher sans photo" }).click();
  const serie = page.getByRole("combobox", { name: "Série" });
  await serie.fill("15");
  await page.getByRole("option", { name: /151/ }).click();
  await expect(serie).toHaveValue("151 · sv03.5");
  await page.getByRole("button", { name: "Rechercher dans le catalogue" }).click();
  await expect(page.getByRole("radio", { name: /Mew-ex/ })).toBeVisible();
});

test("emplacements : création en série, description, suppression d'un emplacement inutilisé", async ({ page }) => {
  await login(page);
  await page.goto("/locations");
  await expect(page.getByRole("heading", { name: "Bien organiser ses emplacements" })).toBeVisible();

  await page.getByRole("button", { name: "Nouvel emplacement" }).click();
  await page.getByRole("tab", { name: "Créer une série" }).click();
  await page.getByLabel("Dans (facultatif)").fill("box-z");
  await page.getByLabel("Préfixe").fill("row");
  await page.getByLabel("À", { exact: true }).fill("3");
  await expect(page.getByText("3 à créer")).toBeVisible();
  await page.getByRole("button", { name: "Créer 3 emplacements" }).click();

  const row3 = page.getByTestId("location-BOX-Z/ROW-03");
  await expect(row3).toBeVisible();
  await expect(page.getByTestId("location-BOX-Z")).toBeVisible();

  await page.getByRole("button", { name: "Actions pour BOX-Z", exact: true }).click();
  await page.getByRole("menuitem", { name: "Modifier la description" }).click();
  await page.getByLabel("Description").fill("Boîte de test");
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByTestId("location-BOX-Z")).toContainText("Boîte de test");

  // Une boîte qui contient des rangées ne se supprime pas ; une rangée vide, si.
  await page.getByRole("button", { name: "Actions pour BOX-Z", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Supprimer" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Actions pour BOX-Z/ROW-03" }).click();
  await page.getByRole("menuitem", { name: "Supprimer" }).click();
  await expect(row3).toHaveCount(0);
  await expect(page.getByTestId("location-BOX-Z/ROW-02")).toBeVisible();
});

test("prix : estimation à la saisie, prix posé à l'entrée, décision manuelle et règles", async ({ page }) => {
  await login(page);
  await page.goto("/add");
  await chooseLocation(page, "BOX-P");
  await takePhoto(page, CLEAR);
  const estimate = page.getByTestId("price-estimate");
  await expect(estimate).toContainText("Choisis la variante et l'état");
  await page.getByRole("radio", { name: "Good", exact: true }).click();
  await expect(estimate).toContainText("Prix estimé pour cet état");
  // Le Fouinar reverse se vend 0,43 € sur la semaine et 0,29 € sur le mois : l'estimation part de ces ventes réussies,
  // sans s'écarter de plus de 20 % du mois, et signale que le prix bouge.
  const basis = estimate.getByTestId("sales-basis");
  await expect(basis).toContainText("Ventes réussies 0,35 €");
  await expect(basis).toContainText("prix en mouvement");
  await expect(basis).toContainText("7 j 0,43 € · 30 j 0,29 € · veille 0,29 €");
  await expect(basis).toContainText("Cardmarket, relevées hier");
  await confirm(page).click();
  await expect(page.getByTestId("entry-pricing")).toContainText("Prix cible");

  // Décision manuelle : le prix et la catégorie choisis s'affichent partout, et l'offre sort de la revue.
  await page.goto("/pricing");
  await page.getByRole("tab", { name: /^Toutes/ }).click();
  const offer = page.getByTestId("offer-OF-SWSH3-136-FR-R-GD");
  await offer.getByRole("button", { name: /Fixer le prix/ }).click();
  await page.getByLabel("Prix cible (€)").fill("2,50");
  await page.getByLabel("Catégorie de vente").selectOption("LOT");
  await page.getByRole("button", { name: "Enregistrer le prix" }).click();
  await expect(offer).toContainText("2,50 €");
  await expect(offer).toContainText("Lot");

  await page.goto("/stock?section=positions&location=BOX-P");
  await page.getByRole("link", { name: /Fouinar/ }).click();
  const pricing = page.getByTestId("offer-pricing");
  await expect(pricing).toContainText("2,50 €");
  await expect(pricing).toContainText("2,00 €"); // plancher automatique : 80 % du prix cible
  await expect(pricing).toContainText("Lot");

  // Règles : un seuil incohérent est refusé, un seuil valide recalcule les offres.
  await page.goto("/pricing");
  await page.getByRole("tab", { name: "Règles" }).click();
  await page.getByLabel("Lot en dessous de (€)").fill("0,10");
  await page.getByRole("button", { name: "Enregistrer les règles" }).click();
  await expect(errorBanner(page)).toContainText("seuils doivent être croissants");
  await page.getByLabel("Lot en dessous de (€)").fill("4,00");
  await page.getByRole("button", { name: "Enregistrer les règles" }).click();
  await expect(page.getByText(/Règles enregistrées/)).toBeVisible();
  await page.getByRole("tab", { name: /^Toutes/ }).click();
  await expect(page.getByTestId("offer-OF-SWSH3-136-FR-R-GD")).toContainText("2,50 €"); // la décision manuelle tient
});

test("ventes : vente directe réservée, prélevée par code, emballée, déposée avec suivi, marge calculée", async ({ page }) => {
  await login(page);
  // Stock de départ posé par l'API : 3 Fouinar reverse « Played » à 0,20 € pièce.
  const { candidates } = (await (await page.request.get("/api/catalog/cards?name=fouinar")).json()) as { candidates: { variants: { id: string; finish: string }[] }[] };
  const variantId = candidates[0]!.variants.find((v) => v.finish === "reverse")!.id;
  await page.request.post("/api/locations", { data: { code: "BOX-V" } });
  const received = (await (await page.request.post("/api/inventory/receive", {
    data: { variantId, condition: "PL", quantity: 3, locationCode: "BOX-V", unitCostCents: 20 },
    headers: { "Idempotency-Key": `e2e-vente-${Date.now()}` },
  })).json()) as { stockItem: { unitSku: string } };
  const sku = received.stockItem.unitSku;

  // Frais d'envoi réglés une fois : affranchissement habituel de la lettre suivie, sleeve, top-loader, enveloppe.
  await page.goto("/settings");
  await page.getByRole("link", { name: /Frais d'envoi/ }).click();
  await page.getByLabel("Lettre suivie (€)").fill("1,29");
  await page.getByLabel("Sleeve (€)").fill("0,02");
  await page.getByLabel("Top-loader (€)").fill("0,08");
  await page.getByLabel("Enveloppe (€)").fill("0,25");
  await expect(page.getByTestId("supplies-per-card")).toContainText("0,10 €");
  await page.getByRole("button", { name: "Enregistrer les frais" }).click();
  await expect(page.getByText("Frais d'envoi enregistrés")).toBeVisible();

  await page.goto("/sales");
  await page.getByRole("link", { name: "Nouvelle vente" }).click();
  await page.getByLabel("Rechercher une carte en stock").fill("OF-SWSH3-136-FR-R-PL");
  await page.getByRole("button", { name: "Ajouter Fouinar PL" }).click();
  const line = page.getByTestId("line-OF-SWSH3-136-FR-R-PL");
  await line.getByRole("button", { name: /plus$/ }).click();
  await line.getByLabel("Prix unitaire (€)").fill("1,50");
  await page.getByRole("radio", { name: "Lettre suivie" }).click();
  await page.getByLabel("Frais de port facturés (€)").fill("2,00");
  await page.getByLabel("Acheteur (facultatif)").fill("Camille");
  await expect(page.getByTestId("sale-total")).toHaveText("5,00 €");
  await page.getByRole("button", { name: "Enregistrer la vente" }).click();

  // Avant la remise, la marge est estimée avec ces frais : 5,00 − 2 × 0,20 de cartes − 1,29 − (2 × 0,10 + 0,25).
  await expect(page.getByTestId("order-stage")).toHaveText("À préparer");
  await expect(page.getByTestId("order-supplies")).toHaveText("− 0,45 €");
  await expect(page.getByTestId("order-margin")).toHaveText("2,86 €");
  await expect(page.getByText("Marge estimée")).toBeVisible();

  // Préparation : l'emplacement est indiqué, un mauvais code est refusé, le bon valide le prélèvement.
  const pick = page.getByTestId(`pick-${sku}`);
  await expect(pick).toContainText("BOX-V");
  // L'action de l'étape reste en bas de l'écran, avec ce qui manque pour la lancer.
  const bar = page.getByTestId("action-bar");
  await expect(bar).toContainText("Prélève 1 carte pour pouvoir emballer.");
  await expect(bar.getByRole("button", { name: "Marquer comme emballée" })).toBeDisabled();
  await pick.getByLabel("Code lu sur la pochette").fill("999999");
  await pick.getByRole("button", { name: `Prélever ${sku}` }).click();
  await expect(errorBanner(page)).toHaveText("Aucune position ne porte ce code.");
  await pick.getByLabel("Code lu sur la pochette").fill(String(Number(sku.slice(3))));
  await pick.getByRole("button", { name: `Prélever ${sku}` }).click();
  await expect(pick).toContainText("Prélevée");

  await page.getByRole("button", { name: "Marquer comme emballée" }).click();
  await expect(page.getByTestId("order-stage")).toHaveText("Emballée");
  // En haut à droite : l'étape suivante en bouton principal, l'annulation dans le menu « Actions » (une icône sur téléphone).
  await page.getByTestId("sale-actions").click();
  await expect(page.getByRole("menuitem", { name: "Annuler la vente" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Confirmer le dépôt" }).click();
  await page.getByLabel("Numéro de suivi").fill("1A23456789");
  // L'affranchissement habituel est prérempli ; celui réellement payé le remplace.
  await expect(page.getByLabel("Affranchissement payé (€)")).toHaveValue("1,29");
  await page.getByLabel("Affranchissement payé (€)").fill("1,49");
  await page.getByRole("button", { name: "Confirmer le dépôt" }).last().click();
  await expect(page.getByTestId("order-stage")).toHaveText("Remise");
  await expect(page.getByTestId("order-margin")).toHaveText("2,66 €"); // 5,00 − 0,40 − 1,49 − 0,45
  await expect(page.getByText("Marge estimée")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Annuler la vente" })).toHaveCount(0);
  // Remise : plus d'annulation, le remboursement à la place.
  await page.getByTestId("sale-actions").click();
  await expect(page.getByRole("menuitem", { name: "Rembourser" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Annuler la vente" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // Le stock physique a baissé, la vente figure dans les ventes remises.
  await page.goto("/stock?section=positions&location=BOX-V");
  await page.getByRole("link", { name: /Fouinar/ }).click();
  await expect(onHand(page)).toHaveText("1");
  await page.goto("/sales");
  await page.getByRole("tab", { name: /^Remises/ }).click();
  await expect(page.getByRole("link", { name: /Camille/ })).toContainText("5,00 €");
});

test("lot scanné : cartes reçues dans l'ordre du scanner, revue conservée après rechargement, entrée en stock d'un bloc", async ({ page }) => {
  await login(page);
  await page.request.post("/api/locations", { data: { code: "BOITE-07" } });
  await page.goto("/scanner/batch");
  const box = page.getByRole("button", { name: "Boîte de destination", exact: true });
  await box.click();
  await page.getByLabel("Filtrer les emplacements").fill("boite-07");
  await page.getByRole("radio", { name: "BOITE-07", exact: true }).click();
  await page.getByRole("button", { name: "Créer le lot" }).click();
  await expect(page.getByRole("heading", { name: /^Lot du / })).toBeVisible();

  const file = (name: string, width: number) => ({ name, mimeType: "image/png", buffer: png(width) });
  const input = page.getByTestId("batch-input");
  const save = page.getByTestId("batch-save");
  const rows = page.getByTestId("batch-row");

  // Recto et verso : un nombre impair d'images trahit une image manquante.
  await input.setInputFiles([file("scan_001.png", CLEAR), file("scan_002.png", 30), file("scan_003.png", PARTIAL_NAME)]);
  await expect(errorBanner(page)).toContainText("3 images ont été choisies");
  await expect(rows).toHaveCount(0);

  // Déposées dans le désordre, les images retrouvent l'ordre du scanner (nom de fichier), recto puis verso.
  await input.setInputFiles([
    file("scan_010.png", 30), file("scan_003.png", PARTIAL_NAME), file("scan_001.png", CLEAR),
    file("scan_002.png", 30), file("scan_009.png", OUTAGE), file("scan_004.png", 30),
  ]);
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText("Fouinar");
  await expect(rows.nth(1)).toContainText("Carte à choisir");
  await expect(rows.nth(2)).toContainText("Lecture impossible");
  await expect(rows.nth(0).getByRole("img", { name: /Recto|Verso/ })).toHaveCount(2);
  await expect(save).toBeDisabled();

  // L'état du lot rend prête la carte reconnue sans doute possible.
  await page.getByLabel("État du lot").selectOption("NM");
  await expect(rows.nth(0)).toHaveAttribute("data-status", "ready");
  await expect(page.getByTestId("batch-counts")).toContainText("2 à corriger");

  // Lecture incertaine : la carte et la variante sont choisies à la main, avec un état à elle.
  await rows.nth(1).getByRole("button", { name: "Choisir la carte 2" }).click();
  const dialog = page.getByRole("dialog", { name: "Carte n° 2" });
  await dialog.getByRole("radio", { name: /Fouinar/ }).click();
  await dialog.getByRole("radio", { name: "Normale" }).click();
  await dialog.getByLabel("État de cette carte").selectOption("EX");
  await dialog.getByRole("button", { name: "Utiliser cette carte" }).click();
  // Lecture en panne : la carte est écartée du lot.
  await page.getByRole("button", { name: "Écarter la carte 3" }).click();
  await expect(rows.nth(2)).toHaveAttribute("data-status", "skipped");

  // Tout est enregistré côté serveur : recharger la page ne perd ni les lectures ni les corrections.
  await page.reload();
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(1)).toHaveAttribute("data-status", "ready");
  await expect(save).toHaveText("Entrer 2 cartes en stock");
  await save.click();

  await expect(page.getByTestId("batch-done")).toContainText("2 cartes en stock");
  const skus = page.getByTestId("batch-sku");
  await expect(skus).toHaveCount(2);
  const [first, second] = await skus.allInnerTexts();
  expect(Number(second!.slice(3))).toBe(Number(first!.slice(3)) + 1); // les codes suivent l'ordre de la pile

  // La fiche de la position porte le recto et le verso, dans la boîte du lot.
  await skus.first().click();
  await expect(page.getByRole("heading", { name: "Fouinar" })).toBeVisible();
  await expect(page.getByTestId("position-photos").getByRole("img")).toHaveCount(2);
  await expect(page.getByText("BOITE-07").first()).toBeVisible();
});

test("annonces : modèle de titre, fond des photos, composition du visuel à partir du scan, depuis la fiche du stock", async ({ page }) => {
  await login(page);
  // Une carte scannée puis entrée en stock par l'API : l'offre a son scan.
  const scanned = (await (await page.request.post("/api/scans?language=fr", { data: png(CLEAR), headers: { "Content-Type": "image/png" } })).json()) as {
    suggestedVariantId: string; photo: { id: string };
  };
  await page.request.post("/api/locations", { data: { code: "BOX-AN" } });
  const received = (await (await page.request.post("/api/inventory/receive", {
    data: { variantId: scanned.suggestedVariantId, condition: "MT", quantity: 1, locationCode: "BOX-AN", unitCostCents: 0, photoIds: [scanned.photo.id] },
    headers: { "Idempotency-Key": `e2e-annonce-${Date.now()}` },
  })).json()) as { offer: { id: string } };
  const listingPhotos = async () => {
    const { photos } = (await (await page.request.get(`/api/stock/${received.offer.id}`)).json()) as { photos: { id: string; kind: string; url: string }[] };
    return photos.filter((p) => p.kind === "LISTING");
  };

  // L'ancienne page Annonces mène au planning des mises en ligne ; l'annonce se règle depuis la fiche d'une carte.
  await page.goto("/listings");
  await page.waitForURL(/\/listings$/);
  let panel = await openStockCard(page, "OF-SWSH3-136-FR-R-MT");
  await expect(panel.getByTestId("stock-listing-title")).toHaveText("Fouinar 136/189 Ténèbres Embrasées Reverse FR MT Carte Pokémon");
  await expect(panel.getByRole("button", { name: "Composer les photos d'annonce" })).toBeVisible();

  // Modèle : l'aperçu suit la saisie, une variable s'insère d'un clic, le titre des offres change après enregistrement.
  await page.goto("/settings/listing");
  const title = page.getByLabel("Modèle de titre");
  await title.fill("Pokémon {nom} {numero} - ");
  await page.getByRole("button", { name: "{etat_nom}" }).click();
  await expect(title).toHaveValue("Pokémon {nom} {numero} - {etat_nom}");
  await expect(page.getByTestId("template-preview-title")).toHaveText("Pokémon Dracaufeu 4/102 - Near Mint");
  await page.getByRole("button", { name: "Enregistrer le modèle" }).click();
  await expect(page.getByText("Modèle enregistré")).toBeVisible();

  // Photos : un fond prédéfini, un texte, puis enregistrement.
  await page.getByRole("tab", { name: "Photos" }).click();
  await page.getByRole("radio", { name: "Sable" }).click();
  await page.getByLabel("Texte en bas de l'image").fill("dexlane-cards");
  await page.getByRole("button", { name: "Enregistrer le style" }).click();
  await expect(page.getByText("Style des photos enregistré")).toBeVisible();

  // Fiche : le nouveau titre s'applique, le visuel est composé à partir du scan au format carré choisi.
  panel = await openStockCard(page, "OF-SWSH3-136-FR-R-MT");
  await expect(panel.getByTestId("stock-listing-title")).toHaveText("Pokémon Fouinar 136/189 - Mint");
  await panel.getByRole("button", { name: "Composer les photos d'annonce" }).click();
  await expect(page.getByText("1 photo d'annonce composée")).toBeVisible();
  await expect.poll(async () => (await listingPhotos()).length).toBe(1);
  const size = await page.evaluate(async (url) => {
    const img = new Image();
    img.src = url;
    await img.decode();
    return [img.naturalWidth, img.naturalHeight];
  }, (await listingPhotos())[0]!.url);
  expect(size).toEqual([1600, 1600]);

  // Recomposer remplace le visuel au lieu d'en ajouter un ; le style peut aussi s'appliquer à tout le stock d'un coup.
  const [before] = (await listingPhotos()).map((p) => p.id);
  await panel.getByRole("button", { name: "Recomposer les photos d'annonce" }).click();
  await expect.poll(async () => (await listingPhotos()).map((p) => p.id)).not.toContain(before);
  expect(await listingPhotos()).toHaveLength(1);
  await page.goto("/settings/listing");
  await page.getByRole("tab", { name: "Photos" }).click();
  const [second] = (await listingPhotos()).map((p) => p.id);
  await page.getByRole("button", { name: "Tout recomposer" }).click();
  await expect(page.getByText(/photos? d'annonce recomposées?/)).toBeVisible();
  await expect.poll(async () => (await listingPhotos()).map((p) => p.id)).not.toContain(second);
});

test("canaux : simulation eBay — publication, achat simulé qui arrive dans les ventes, quantité annoncée à jour, retrait", async ({ page }) => {
  await login(page);
  // Offre prête : 2 exemplaires scannés (photo), prix posé automatiquement.
  const scanned = (await (await page.request.post("/api/scans?language=fr", { data: png(CLEAR), headers: { "Content-Type": "image/png" } })).json()) as {
    suggestedVariantId: string; photo: { id: string };
  };
  await page.request.post("/api/locations", { data: { code: "BOX-EB" } });
  await page.request.post("/api/inventory/receive", {
    data: { variantId: scanned.suggestedVariantId, condition: "LP", quantity: 2, locationCode: "BOX-EB", unitCostCents: 0, photoIds: [scanned.photo.id] },
    headers: { "Idempotency-Key": `e2e-canal-${Date.now()}` },
  });

  // Aucun canal actif : la fiche n'en propose aucun.
  let panel = await openStockCard(page, "OF-SWSH3-136-FR-R-LP");
  await expect(panel.getByTestId("stock-channel-ebay")).toHaveCount(0);

  // Canaux : le mode réel est indisponible sans connecteur, la simulation s'active d'un clic.
  await page.goto("/settings/channels");
  const ebay = page.getByTestId("channel-card-ebay");
  await expect(ebay.getByRole("radio", { name: "Réel" })).toBeDisabled();
  await expect(ebay.getByText("Passer en réel : obtenir l'accès")).toBeVisible();

  // CardTrader (#258, en test) : le compte se connecte par son jeton, avec l'accès anticipé seulement.
  const cardtrader = page.getByTestId("channel-card-cardtrader");
  await expect(cardtrader.getByText("Passer en réel : obtenir l'accès")).toBeVisible();
  await expect(cardtrader.getByTestId("cardtrader-setup")).toHaveCount(0);
  await earlyAccess(page, true);
  await page.reload();
  const setup = cardtrader.getByTestId("cardtrader-setup");
  await expect(setup).toContainText("Compte CardTrader");
  await expect(setup).toContainText("En test");
  await expect(setup).toContainText("il est vérifié auprès de CardTrader, puis gardé chiffré");
  await expect(setup.getByRole("button", { name: "Connecter le compte" })).toBeDisabled();
  // Sans compte connecté, le mode réel reste fermé et le mode d'emploi du jeton reste affiché.
  await expect(cardtrader.getByRole("radio", { name: "Réel" })).toBeDisabled();
  await expect(cardtrader.getByText("Passer en réel : obtenir l'accès")).toBeVisible();
  await earlyAccess(page, false);
  await page.reload();

  await ebay.getByRole("radio", { name: "Simulation" }).click();
  await expect(page.getByText("eBay : simulation")).toBeVisible();

  panel = await openStockCard(page, "OF-SWSH3-136-FR-R-LP");
  const channel = panel.getByTestId("stock-channel-ebay");
  await channel.getByRole("button", { name: "Publier" }).click();
  await expect(channel).toContainText("en ligne · 2 ×");

  // Un acheteur fictif commande : la commande arrive dans Ventes, la quantité annoncée baisse.
  await channel.getByRole("button", { name: "Simuler un achat" }).click();
  await expect(page.getByText(/Commande SIM-\d{6} reçue/)).toBeVisible();
  await expect(channel).toContainText("en ligne · 1 ×");

  await page.goto("/sales");
  const order = page.getByRole("link", { name: /SIM-\d{6}/ });
  await expect(order).toContainText("eBay");
  await expect(order).toContainText("Acheteur de test");
  await order.click();
  await expect(page.getByTestId("order-stage")).toHaveText("À préparer");

  // Retrait de l'annonce.
  panel = await openStockCard(page, "OF-SWSH3-136-FR-R-LP");
  await panel.getByTestId("stock-channel-ebay").getByRole("button", { name: "Retirer l'annonce eBay" }).click();
  await expect(panel.getByTestId("stock-channel-ebay").getByRole("button", { name: "Publier" })).toBeVisible();
});

test("statistiques : chiffres clés, variation de cote d'une carte en stock, seuil d'alerte réglable, relevé des cotes", async ({ page }) => {
  await login(page);
  const { candidates } = (await (await page.request.get("/api/catalog/cards?name=fouinar")).json()) as { candidates: { variants: { id: string; finish: string }[] }[] };
  await page.request.post("/api/locations", { data: { code: "BOX-ST" } });
  const received = (await (await page.request.post("/api/inventory/receive", {
    data: { variantId: candidates[0]!.variants.find((v) => v.finish === "reverse")!.id, condition: "NM", quantity: 2, locationCode: "BOX-ST", unitCostCents: 5 },
    headers: { "Idempotency-Key": `e2e-stats-${Date.now()}` },
  })).json()) as { offer: { id: string } };
  // Une vente, pour que l'onglet des ventes ait de quoi montrer même si ce parcours est lancé seul.
  await page.request.post("/api/orders", {
    data: { lines: [{ offerId: received.offer.id, qty: 1, unitPriceCents: 150 }], shippingMode: "HAND_DELIVERY" },
    headers: { "Idempotency-Key": `e2e-stats-sale-${Date.now()}` },
  });

  await page.goto("/stats");
  await expect(page.getByRole("heading", { name: "Statistiques", level: 1 })).toBeVisible();
  // Par défaut : le résumé du mois, avec la vente qui vient d'être enregistrée, et les cartes dormantes.
  const summary = page.getByTestId("stats-summary");
  await expect(summary.getByTestId("kpi-cards")).not.toHaveText("—");
  await expect(summary.getByTestId("kpi-revenue")).toContainText("€");
  await expect(summary.getByTestId("top-sales")).toContainText("Fouinar");
  await expect(summary.getByTestId("dormant-cards")).toBeVisible();
  await summary.getByRole("tab", { name: "90 derniers jours" }).click();
  await expect(summary.getByTestId("kpi-cards")).not.toHaveText("—");

  // Ce qui se vend. Les parcours précédents ont enregistré des ventes.
  await page.getByRole("tab", { name: "Ce qui se vend" }).click();
  await expect(page.getByTestId("sales-insights")).toBeVisible();
  await expect(page.getByTestId("sales-cards")).not.toHaveText("0");
  await expect(page.getByTestId("sales-by-set")).toContainText("Ténèbres Embrasées");
  await expect(page.getByTestId("sales-top-cards")).toContainText("Fouinar");
  // Mises en vente et ventes : les deux comptes, leur rapport et un verdict.
  const balance = page.getByTestId("sales-balance");
  await expect(balance.getByTestId("balance-listed")).not.toHaveText("0");
  await expect(balance.getByTestId("balance-ratio")).toContainText("%");
  await expect(balance.getByTestId("balance-verdict")).toHaveText(/Équilibré|Le stock s'accumule|Le stock se vide/);
  await page.getByRole("tab", { name: "Stock et cotes" }).click();
  await expect(page.getByTestId("stat-value")).toContainText("€");
  await expect(page.getByRole("heading", { name: "Valeur du stock par catégorie" })).toBeVisible();

  // La cote du Fouinar reverse a doublé en dix jours (0,14 € → 0,28 €) : visible dans « Toutes », trop faible pour une alerte par défaut.
  await page.getByRole("tab", { name: "Toutes" }).click();
  const move = page.getByTestId("move-swsh3-136-reverse");
  await expect(move).toContainText("+100 %");
  await expect(move).toContainText("0,14 €");
  await expect(move).toContainText("0,28 €");
  await expect(move).not.toContainText("Alerte");

  // Seuil minimal abaissé : la même variation devient une alerte.
  await page.getByLabel("Variation minimale (€)").fill("0,05");
  await page.getByRole("button", { name: "Enregistrer les seuils" }).click();
  await expect(page.getByText("Seuils d'alerte enregistrés")).toBeVisible();
  await page.getByRole("tab", { name: /^Alertes/ }).click();
  await expect(move).toContainText("Alerte");

  await page.getByRole("button", { name: "Relever les cotes" }).click();
  // Le catalogue de test rend ses cotations d'origine : selon l'ordre des parcours, elles sont nouvelles ou déjà connues.
  await expect(page.getByText(/nouvelles? cotes? sur \d+ cartes?|Cotes déjà à jour/)).toBeVisible();
});

test("stock : une ligne par carte, prix accepté d'un clic ou saisi sur place, fiche latérale, publication", async ({ page }) => {
  await login(page);
  // Deux cartes entrées par l'API : un Fouinar normal et un scan avec photo (prêt à publier).
  const { candidates } = (await (await page.request.get("/api/catalog/cards?name=fouinar")).json()) as { candidates: { variants: { id: string; finish: string }[] }[] };
  await page.request.post("/api/locations", { data: { code: "BOX-SK" } });
  const receive = (data: Record<string, unknown>) => page.request.post("/api/inventory/receive", {
    data: { quantity: 1, locationCode: "BOX-SK", unitCostCents: 5, ...data }, headers: { "Idempotency-Key": `e2e-stock-${Math.random()}` },
  });
  await receive({ variantId: candidates[0]!.variants.find((v) => v.finish === "normal")!.id, condition: "PO", quantity: 3 });
  const scanned = (await (await page.request.post("/api/scans?language=fr", { data: png(CLEAR), headers: { "Content-Type": "image/png" } })).json()) as {
    suggestedVariantId: string; photo: { id: string };
  };
  await receive({ variantId: scanned.suggestedVariantId, condition: "PO", photoIds: [scanned.photo.id] });
  await page.request.put("/api/channels/ebay", { data: { mode: "SIMULATION" } });

  await page.goto("/stock");
  await expect(page.getByRole("heading", { name: "Stock" })).toBeVisible();
  await expect(page.getByTestId("stock-totals")).toContainText("carte");
  await page.getByLabel("Rechercher dans le stock").fill("BOX"); // ne correspond à aucune carte : la recherche porte sur les cartes
  await expect(page.getByText("Aucune carte ne correspond.")).toBeVisible();
  await page.getByLabel("Rechercher dans le stock").fill("");

  // Filtres, regroupés derrière un bouton : la boîte réduit la liste à son contenu ; les filtres posés restent visibles
  // en puces sous la recherche, et un clic les efface tous.
  const filtersButton = page.getByTestId("stock-filters-button");
  await filtersButton.click();
  const filters = page.getByRole("dialog", { name: "Filtres du stock" });
  await filters.getByLabel("Boîte").selectOption("BOX-SK");
  await expect(page.getByTestId("stock-OF-SWSH3-136-FR-N-PO")).toBeVisible();
  await expect(page.getByTestId("stock-OF-SWSH3-136-FR-R-PO")).toBeVisible();
  await expect(page.locator('tbody tr[data-testid^="stock-"]')).toHaveCount(2);
  await filters.getByLabel("État").selectOption("PO");
  await filters.getByLabel("Prix").selectOption("gte200");
  await expect(page.getByText("Aucune carte ne correspond.")).toBeVisible();
  await filters.getByRole("button", { name: "Voir les cartes" }).click();
  await expect(filters).toHaveCount(0);
  const chips = page.getByTestId("stock-filters");
  await expect(chips).toContainText("Boîte : BOX-SK");
  await expect(chips).toContainText("Prix : 200 € et plus");
  await expect(filtersButton).toHaveAccessibleName("Filtres, 3 actifs");
  await chips.getByRole("button", { name: "Tout effacer" }).click();
  await expect(chips).toHaveCount(0);

  await page.getByLabel("Rechercher dans le stock").fill("fouinar");

  // Prix saisi sur place : clic, saisie, Entrée.
  const normal = page.getByTestId("stock-OF-SWSH3-136-FR-N-PO");
  await expect(normal).toContainText("BOX-SK");
  await normal.getByRole("button", { name: /le prix de Fouinar/ }).click();
  await normal.getByLabel("Prix de Fouinar").fill("0,45");
  await normal.getByLabel("Prix de Fouinar").press("Enter");
  await expect(normal.getByRole("button", { name: "Modifier le prix de Fouinar" })).toHaveText("0,45 €");

  // Fiche latérale : annonce prête, prix modifiable, publication sur le canal activé.
  const reverse = page.getByTestId("stock-OF-SWSH3-136-FR-R-PO");
  await reverse.click();
  const panel = page.getByTestId("stock-inspector");
  // L'essentiel d'abord (#284) : le prix puis la mise en ligne, avant l'annonce et le reste, repliés.
  await expect(panel.getByLabel(/^Prix de vente/)).toBeVisible();
  await expect(panel.getByTestId("stock-channel-ebay").getByRole("button", { name: "Publier" })).toBeVisible();
  await expect(panel.getByTestId("stock-fold-listing").getByRole("button").first()).toHaveAttribute("aria-expanded", "false");
  await expect(panel.getByTestId("stock-listing-title")).toHaveCount(0);
  await unfold(panel);
  await expect(panel.getByTestId("stock-listing-title")).toContainText("Fouinar 136/189");
  // La photo de l'exemplaire s'agrandit dans une visionneuse.
  await panel.getByTestId("photo-stack").click();
  const viewer = page.getByTestId("photo-viewer");
  await expect(viewer.getByRole("img", { name: /Recto/ })).toBeVisible();
  await viewer.getByRole("button", { name: "Fermer" }).click();
  await expect(viewer).toHaveCount(0);
  await expect(panel).toBeVisible();

  // Évolution du prix : les ventes réussies et l'annonce la moins chère, relevé après relevé (le plus ancien, dix jours plus tôt, valait moitié moins).
  const chart = panel.getByTestId("price-history");
  const legend = chart.getByTestId("price-history-legend");
  await expect(legend).toContainText("Ventes 7 j0,43 €");
  await expect(legend).toContainText("Ventes 30 j0,29 €");
  await expect(legend).toContainText("Annonce la moins chère0,08 €");
  await expect(legend).not.toContainText("Tendance"); // des ventes existent : la tendance des annonces n'est pas tracée
  await expect(chart).toContainText(/\d relevés Cardmarket/);
  // Les dates de l'axe ne se répètent pas, même quand les derniers relevés sont du même jour (#281).
  const axisDates = await chart.getByTestId("price-history-date").allTextContents();
  expect(axisDates.length).toBeGreaterThan(0);
  expect(new Set(axisDates).size).toBe(axisDates.length);
  // Au clavier comme au survol : chaque relevé donne toutes les séries. Les flèches s'arrêtent aux extrémités.
  await chart.getByRole("img").focus();
  // Le nombre de relevés dépend des parcours précédents (un relevé des cotes du catalogue de test ajoute ceux de sa date
  // de capture) : on remonte relevé par relevé jusqu'à celui de dix jours plus tôt.
  const tip = chart.getByTestId("price-history-tooltip");
  const tipText = async () => ((await tip.textContent({ timeout: 200 }).catch(() => "")) ?? "").replace(/\s/g, " ");
  for (let i = 0; i < 30 && !(await tipText()).includes("0,21 €Ventes 7 j"); i++) await page.keyboard.press("ArrowLeft");
  await expect(tip).toContainText("0,21 €Ventes 7 j");
  await expect(tip).toContainText("0,04 €Annonce la moins chère");
  for (let i = 0; i < 30; i++) await page.keyboard.press("ArrowRight");
  await expect(tip).toContainText("0,43 €Ventes 7 j");
  // Les mêmes valeurs en tableau, et la période se choisit.
  await chart.getByText("Tableau des valeurs").click();
  await expect(chart.getByRole("table")).toContainText("0,21 €");
  await chart.getByRole("radio", { name: "30 j" }).click();
  await expect(chart.getByRole("radio", { name: "30 j" })).toBeChecked();
  await expect(chart).toContainText(/\d relevés Cardmarket/);

  await panel.getByLabel("Prix de vente (€)").fill("1,20");
  await panel.getByRole("button", { name: "Enregistrer" }).click();
  await expect(reverse).toContainText("1,20 €"); // la ligne du tableau suit, derrière la fiche
  await panel.getByTestId("stock-channel-ebay").getByRole("button", { name: "Publier" }).click();
  await expect(panel.getByTestId("stock-channel-ebay")).toContainText("en ligne · 1 × 1,20 €");
  await expect(reverse).toContainText("En ligne");

  // Le filtre « En ligne » ne garde que la carte publiée.
  await page.keyboard.press("Escape"); // sur téléphone, la fiche s'ouvre en tiroir
  await page.getByRole("tab", { name: /^En ligne/ }).click();
  await expect(reverse).toBeVisible();
  await expect(normal).toHaveCount(0);
});

test("scan sûr à 100 % : malgré une remarque de lecture, la fiche arrive remplie avec l'état par défaut et se valide d'une touche", async ({ page }) => {
  await login(page);
  await page.goto("/add");
  await chooseLocation(page, "BOX-AUTO");
  await page.getByLabel("État par défaut").selectOption("EX");

  // Carte sous pochette : le modèle le signale, mais nom, numéro et série concordent à 100 %.
  await page.getByTestId("photo-input").setInputFiles({ name: "carte.png", mimeType: "image/png", buffer: png(13) });
  await expect(page.getByText("Identification sûre.")).toBeVisible();
  await expect(page.getByText(/Remarque de lecture : card is inside a sleeve/)).toBeVisible();
  await expect(page.getByRole("radio", { name: /Fouinar/ })).toBeChecked();
  await expect(page.getByRole("radio", { name: "Reverse" })).toBeChecked();
  await expect(page.getByRole("radio", { name: "Excellent" })).toBeChecked();
  await expect(confirm(page)).toHaveText("Entrer en stock");
  await expect(confirm(page)).toBeFocused();
  await page.keyboard.press("Enter");

  await expect(page.getByText("Entrée en stock enregistrée.")).toBeVisible();
  await expect(page.getByText("OF-SWSH3-136-FR-R-EX")).toBeVisible();
});

test("dossier du scanner relié : chaque carte scannée arrive seule, les anciens fichiers sont ignorés, rien n'est relu après rechargement", async ({ page }) => {
  test.setTimeout(90_000);
  // Dossier de scanner simulé : le navigateur de test n'a pas de vrai sélecteur de dossier.
  await page.addInitScript(() => {
    const files: File[] = [];
    const w = window as unknown as { __scanner: { add(name: string, bytes: number[]): void }; showDirectoryPicker: () => Promise<unknown> };
    w.__scanner = { add: (name, bytes) => void files.push(new File([new Uint8Array(bytes)], name, { type: "image/png" })) };
    w.showDirectoryPicker = async () => ({
      name: "Scans",
      async *values() {
        for (const f of files) yield { kind: "file", name: f.name, getFile: async () => f };
      },
    });
  });
  const scanned = (name: string, width: number) =>
    page.evaluate(([n, bytes]) => (window as unknown as { __scanner: { add(name: string, bytes: number[]): void } }).__scanner.add(n as string, bytes as number[]), [name, [...png(width)]]);

  await login(page);
  await page.request.post("/api/locations", { data: { code: "BOITE-08" } });
  const batch = (await (await page.request.post("/api/scan-batches", { data: { locationCode: "BOITE-08", defaultCondition: "NM" } })).json()) as { id: string };
  await page.goto(`/scanner/batch/${batch.id}`);
  const rows = page.getByTestId("batch-row");

  // Deux images d'un lot précédent traînent dans le dossier : elles ne doivent pas entrer dans celui-ci.
  await scanned("ancien_1.png", OUTAGE);
  await scanned("ancien_2.png", OUTAGE);
  await page.getByRole("button", { name: "Relier le dossier du scanner" }).click();
  await expect(page.getByText(/2 images déjà dans le dossier/)).toBeVisible();
  await expect(page.getByText(/Dossier Scans relié/)).toBeVisible();

  // Un recto seul attend son verso ; la carte apparaît d'elle-même quand la paire est complète.
  await scanned("scan_001.png", CLEAR);
  await page.waitForTimeout(5000);
  await expect(rows).toHaveCount(0);
  await scanned("scan_002.png", 30);
  await expect(rows).toHaveCount(1, { timeout: 15_000 });
  await expect(rows.nth(0)).toContainText("Fouinar");
  await expect(rows.nth(0)).toHaveAttribute("data-status", "ready");
  await scanned("scan_003.png", CLEAR);
  await scanned("scan_004.png", 30);
  await expect(rows).toHaveCount(2, { timeout: 15_000 });
  await expect(rows.nth(1).getByRole("img", { name: /Recto|Verso/ })).toHaveCount(2, { timeout: 15_000 });

  // Après rechargement, relier le même dossier ne relit rien et n'ajoute rien.
  const before = (await (await page.request.get(`/api/scan-batches/${batch.id}`)).json()) as { items: { id: string }[] };
  await page.reload();
  for (const [name, width] of [["ancien_1.png", OUTAGE], ["ancien_2.png", OUTAGE], ["scan_001.png", CLEAR], ["scan_002.png", 30], ["scan_003.png", CLEAR], ["scan_004.png", 30]] as const) await scanned(name, width);
  await page.getByRole("button", { name: "Relier le dossier du scanner" }).click();
  await page.waitForTimeout(6000);
  const after = (await (await page.request.get(`/api/scan-batches/${batch.id}`)).json()) as { items: { id: string }[] };
  expect(after.items.map((i) => i.id)).toEqual(before.items.map((i) => i.id));
  await expect(page.getByTestId("batch-save")).toHaveText("Entrer 2 cartes en stock");
});

test("mise en ligne planifiée : image de fin d'annonce, sélection de cartes, répartition par jour, publication du jour, annulation", async ({ page }) => {
  await login(page);
  await page.request.put("/api/channels/ebay", { data: { mode: "SIMULATION" } });
  await page.request.post("/api/locations", { data: { code: "BOX-PL" } });
  const { candidates } = (await (await page.request.get("/api/catalog/cards?name=fouinar")).json()) as { candidates: { variants: { id: string; finish: string }[] }[] };
  const normal = candidates[0]!.variants.find((v) => v.finish === "normal")!.id;
  for (const condition of ["LP", "PL"]) {
    const scanned = (await (await page.request.post("/api/scans?language=fr", { data: png(CLEAR), headers: { "Content-Type": "image/png" } })).json()) as { photo: { id: string } };
    const received = (await (await page.request.post("/api/inventory/receive", {
      data: { variantId: normal, condition, quantity: 1, locationCode: "BOX-PL", unitCostCents: 1, photoIds: [scanned.photo.id] },
      headers: { "Idempotency-Key": `e2e-plan-${condition}-${Date.now()}` },
    })).json()) as { offer: { id: string } };
    // Une Fouinar abîmée vaut quelques centimes : trop peu pour une vente seule, frais compris (#162). Prix décidé à la main.
    await page.request.post(`/api/pricing/offers/${received.offer.id}/price`, { data: { targetPriceCents: 500 } });
  }

  // Image de fin d'annonce, réglée une fois.
  await page.goto("/settings/listing");
  await page.getByRole("tab", { name: "Photos" }).click();
  await page.getByTestId("promo-input").setInputFiles({ name: "rachat.png", mimeType: "image/png", buffer: png(40, 40) });
  await expect(page.getByText("Image de fin d'annonce enregistrée")).toBeVisible();
  await expect(page.getByTestId("promo").getByRole("img", { name: "Image de fin d'annonce" })).toBeVisible();

  // Logo de la boutique sur les visuels, avec la mention « powered by Dexlane » (active par défaut), en haut à droite.
  const brand = page.getByTestId("brand");
  await brand.getByTestId("logo-input").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: png(60, 20) });
  await expect(brand.getByRole("img", { name: "Logo de la boutique" })).toBeVisible();
  await brand.getByLabel("Emplacement sur le visuel").selectOption("top-right");
  await page.getByRole("button", { name: "Enregistrer le style" }).click();
  await expect(page.getByText("Style des photos enregistré")).toBeVisible();
  const style = ((await (await page.request.get("/api/listings/settings")).json()) as { photo: { logoPhotoId: string | null; brandPosition: string; poweredBy: boolean } }).photo;
  expect(style).toMatchObject({ brandPosition: "top-right", poweredBy: true });
  expect(style.logoPhotoId).toMatch(/^[0-9a-f-]{36}$/);

  // Stock : deux cartes sélectionnées, une par jour à partir d'aujourd'hui.
  await page.goto("/stock");
  await page.getByLabel("Rechercher dans le stock").fill("OF-SWSH3-136-FR-N-");
  await page.getByTestId("stock-OF-SWSH3-136-FR-N-LP").getByRole("checkbox").check();
  await page.getByTestId("stock-OF-SWSH3-136-FR-N-PL").getByRole("checkbox").check();
  // La sélection fait apparaître sa barre d'actions ; sur téléphone, elles sont regroupées dans un menu.
  await expect(page.getByTestId("action-bar")).toContainText("2 cartes sélectionnées");
  await page.getByRole("button", { name: "Actions" }).click();
  await page.getByRole("menuitem", { name: "Mettre en ligne" }).click();
  const dialog = page.getByRole("dialog", { name: "Planifier la mise en ligne" });
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
  // Proposé par défaut : demain, au calendrier du compte.
  await expect(dialog.getByLabel("À partir du")).toHaveValue(new Date(new Date(`${today}T12:00:00Z`).getTime() + 86_400_000).toISOString().slice(0, 10));
  await dialog.getByLabel("À partir du").fill(today);
  await dialog.getByLabel("Cartes par jour").fill("1");
  await expect(dialog.getByTestId("plan-summary")).toContainText("2 cartes sur 2 jours");
  await dialog.getByRole("button", { name: "Planifier", exact: true }).click();
  await expect(page.getByText("2 cartes planifiées sur 2 jours")).toBeVisible();
  await expect(page.getByTestId("action-bar")).toHaveCount(0);

  // Le planning a sa page, ouverte depuis l'en-tête du stock.
  await page.getByRole("main").getByRole("link", { name: /^Mises en ligne/ }).click();
  await page.waitForURL(/\/listings$/);

  // Le calendrier, affiché d'abord : une carte aujourd'hui, une demain ; celle de demain passe au surlendemain.
  const shift = (n: number) => {
    const d = new Date(`${today}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  const calendar = page.getByTestId("publication-calendar");
  await expect(calendar.getByTestId(`calendar-day-${today}`)).toHaveAttribute("aria-label", /\d+ prévues?/);
  await expect(calendar.getByTestId(`calendar-day-${shift(1)}`)).toHaveAttribute("aria-label", /\d+ prévues?/);
  const [pl] = ((await (await page.request.get("/api/stock?q=OF-SWSH3-136-FR-N-PL")).json()) as { items: { offerId: string }[] }).items;
  await calendar.getByTestId(`calendar-day-${shift(1)}`).click();
  const day = page.getByTestId("calendar-day");
  const entry = day.getByTestId("calendar-entry").filter({ has: page.locator(`a[href="/stock?offer=${pl!.offerId}"]`) });
  await expect(entry).toContainText("Prévue");
  await entry.getByRole("button", { name: "Déplacer" }).click();
  await entry.getByLabel("Nouvelle date").fill(shift(2));
  await entry.getByRole("button", { name: "Valider" }).click();
  await expect(page.getByText("Mise en ligne déplacée")).toBeVisible();
  await expect(entry).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(calendar.getByTestId(`calendar-day-${shift(2)}`)).toHaveAttribute("aria-label", /\d+ prévues?/);
  await calendar.getByTestId(`calendar-day-${shift(2)}`).click();
  await expect(day.getByTestId("calendar-entry").filter({ has: page.locator(`a[href="/stock?offer=${pl!.offerId}"]`) })).toContainText("Prévue");
  await page.keyboard.press("Escape");

  // La vue en liste, jour par jour.
  await page.getByRole("tab", { name: /^Liste/ }).click();
  const schedule = page.getByTestId("schedule");
  await expect(schedule).toContainText("2 mises en ligne planifiées sur 2 jours");

  // La carte du jour part tout de suite ; l'image promo est la dernière photo envoyée au canal.
  await schedule.getByRole("button", { name: "Publier maintenant les 1 du jour" }).click();
  await expect(page.getByText("1 annonce publiée")).toBeVisible();
  await expect(schedule).toContainText("1 mise en ligne planifiée sur 1 jour");
  const stock = (await (await page.request.get("/api/stock?q=OF-SWSH3-136-FR-N-")).json()) as { items: { offerSku: string; status: string; planned: unknown }[] };
  expect(stock.items.find((r) => r.offerSku.endsWith("N-LP"))).toMatchObject({ status: "LISTED", planned: null });
  expect(stock.items.find((r) => r.offerSku.endsWith("N-PL"))).toMatchObject({ status: "READY", planned: { channel: "ebay" } });

  // Le reste du planning s'annule d'un clic.
  await schedule.getByRole("button", { name: /^Annuler les mises en ligne du/ }).click();
  await expect(page.getByText("1 mise en ligne annulée")).toBeVisible();
  await expect(schedule).toHaveCount(0);

  // Les cartes prêtes sans planning ont leur onglet : cochées puis publiées tout de suite, sans passer par le stock (#184).
  await page.getByRole("tab", { name: /^Prêtes/ }).click();
  const readyRow = page.getByTestId("ready-cards").getByTestId("ready-OF-SWSH3-136-FR-N-PL");
  await expect(readyRow.getByRole("button", { name: "Planifier" })).toBeVisible();
  await readyRow.getByRole("checkbox").check();
  const bar = page.getByTestId("action-bar");
  await expect(bar).toContainText("1 carte sélectionnée");
  await bar.getByRole("button", { name: "Publier maintenant" }).click();
  const publish = page.getByRole("dialog", { name: "Publier maintenant" });
  await expect(publish.getByTestId("publish-summary")).toContainText("rien n'est publié pour de vrai");
  await publish.getByRole("button", { name: /^Publier sur / }).click();
  await expect(publish).toHaveCount(0);
  await expect(readyRow).toHaveCount(0);
  await expect(bar).toHaveCount(0);
  const published = (await (await page.request.get("/api/stock?q=OF-SWSH3-136-FR-N-PL")).json()) as { items: { status: string; planned: unknown }[] };
  expect(published.items[0]).toMatchObject({ status: "LISTED", planned: null });

  // Au calendrier, la carte publiée aujourd'hui apparaît comme publiée.
  await page.getByRole("tab", { name: "Calendrier" }).click();
  await expect(calendar.getByTestId(`calendar-day-${today}`)).toHaveAttribute("aria-label", /\d+ publiées?/);
  await calendar.getByTestId(`calendar-day-${today}`).click();
  await expect(day.getByTestId("calendar-entry").filter({ hasText: "Publiée" }).first()).toBeVisible();
});

test("sans scanner : le téléphone photographie recto puis verso, les cartes entrent dans le lot dans l'ordre des prises de vue", async ({ page }) => {
  await login(page);
  await page.request.post("/api/locations", { data: { code: "BOITE-09" } });
  const batch = (await (await page.request.post("/api/scan-batches", { data: { locationCode: "BOITE-09", defaultCondition: "NM" } })).json()) as { id: string };
  await page.goto(`/scanner/batch/${batch.id}`);
  const shoot = (width: number) => page.getByTestId("capture-input").setInputFiles({ name: "image.png", mimeType: "image/png", buffer: png(width) });
  const capture = page.getByTestId("capture");
  const rows = page.getByTestId("batch-row");

  // Carte 1 : recto, puis verso. Rien n'est envoyé tant que le verso n'est pas pris.
  await expect(capture).toHaveText("Recto · carte 1");
  await shoot(CLEAR);
  await expect(capture).toHaveText("Verso · carte 1");
  await expect(page.getByText("Carte 1 : retourne-la et photographie le verso.")).toBeVisible();
  await expect(rows).toHaveCount(0);
  await shoot(30);
  await expect(rows).toHaveCount(1);
  await expect(rows.nth(0)).toContainText("Fouinar");
  await expect(rows.nth(0).getByRole("img", { name: /Recto|Verso/ })).toHaveCount(2);

  // Carte 2 : verso inutile, le recto part seul. La numérotation suit les prises de vue.
  await expect(capture).toHaveText("Recto · carte 2");
  await shoot(PARTIAL_NAME);
  await page.getByRole("button", { name: "Sans verso" }).click();
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1)).toContainText("Carte à choisir");
  await expect(rows.nth(1).getByRole("img", { name: /Recto|Verso/ })).toHaveCount(1);
  await expect(capture).toHaveText("Recto · carte 3");

  // Une carte photographiée depuis un autre appareil apparaît d'elle-même.
  await page.request.post(`/api/scan-batches/${batch.id}/items?position=3&fileName=autre.png`, { data: png(CLEAR), headers: { "Content-Type": "image/png" } });
  await expect(rows).toHaveCount(3, { timeout: 15_000 });
  await expect(capture).toHaveText("Recto · carte 4");
});

test("annonce bloquée faute de photo : la photo s'ajoute après coup depuis la fiche du stock et débloque la publication", async ({ page }) => {
  await login(page);
  await page.request.put("/api/channels/ebay", { data: { mode: "SIMULATION" } });
  await page.request.post("/api/locations", { data: { code: "BOX-PH" } });
  // Carte entrée par recherche manuelle, donc sans aucune photo.
  const { candidates } = (await (await page.request.get("/api/catalog/cards?name=fouinar")).json()) as { candidates: { variants: { id: string; finish: string }[] }[] };
  await page.request.post("/api/inventory/receive", {
    data: { variantId: candidates[0]!.variants.find((v) => v.finish === "normal")!.id, condition: "MT", quantity: 1, locationCode: "BOX-PH", unitCostCents: 1 },
    headers: { "Idempotency-Key": `e2e-photo-${Date.now()}` },
  });

  const panel = await openStockCard(page, "OF-SWSH3-136-FR-N-MT");
  const publish = panel.getByTestId("stock-channel-ebay").getByRole("button", { name: "Publier" });
  await expect(panel).toContainText("il manque une photo");
  await expect(publish).toBeDisabled();

  // La photo est ajoutée sur place : l'annonce devient publiable.
  const choose = async (button: string, name: string) => {
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), panel.getByRole("button", { name: button }).click()]);
    await chooser.setFiles({ name, mimeType: "image/png", buffer: png(40, 56) });
  };
  await choose("Ajouter le recto", "recto.png");
  await expect(page.getByText("Recto ajouté")).toBeVisible();
  await expect(panel.getByTestId("offer-photos").getByRole("img", { name: "Recto" })).toBeVisible();
  await expect(panel).not.toContainText("il manque une photo");
  await publish.click();
  await expect(panel.getByTestId("stock-channel-ebay")).toContainText("en ligne");

  // Le verso s'ajoute dans son propre emplacement ; une photo se remplace ou se retire.
  await choose("Ajouter le verso", "verso.png");
  await expect(page.getByText("Verso ajouté")).toBeVisible();
  await expect(panel.getByTestId("offer-photos").getByRole("img", { name: "Verso" })).toBeVisible();
  await choose("Remplacer le recto", "recto-2.png");
  await expect(page.getByText("Recto remplacé")).toBeVisible();
  await expect(panel.getByTestId("offer-photos").getByRole("img")).toHaveCount(2);
  await panel.getByRole("button", { name: "Retirer la photo du recto" }).click();
  // L'effet durable, pas le message éphémère « Photo retirée », qui peut disparaître avant d'être vu (#78).
  await expect(panel.getByRole("button", { name: "Ajouter le recto" })).toBeVisible({ timeout: 15_000 });
  await expect(panel.getByTestId("offer-photos").getByRole("img")).toHaveCount(1);
  await expect(panel.getByTestId("offer-photos").getByRole("img", { name: "Verso" })).toBeVisible();
});

test("lot sans temps mort : variante appliquée en masse, corrections enchaînées, photos d'annonce prêtes, planification directe", async ({ page }) => {
  test.setTimeout(60_000);
  await login(page);
  await page.request.put("/api/channels/ebay", { data: { mode: "SIMULATION" } });
  await page.request.post("/api/locations", { data: { code: "BOITE-10" } });
  const batch = (await (await page.request.post("/api/scan-batches", { data: { locationCode: "BOITE-10", defaultCondition: "NM", paired: false } })).json()) as { id: string };
  await page.goto(`/scanner/batch/${batch.id}`);
  const FINISH_UNKNOWN = 14;
  const file = (name: string, width: number) => ({ name, mimeType: "image/png", buffer: png(width) });
  await page.getByTestId("batch-input").setInputFiles([
    file("c1.png", FINISH_UNKNOWN), file("c2.png", FINISH_UNKNOWN), file("c3.png", PARTIAL_NAME), file("c4.png", PARTIAL_NAME),
  ]);
  const rows = page.getByTestId("batch-row");
  await expect(rows).toHaveCount(4);

  // Deux cartes reconnues dont le scan n'a pas vu la finition : un clic règle les deux.
  const bulk = page.getByTestId("bulk-variant");
  await expect(bulk).toContainText("Variante non lue sur 2 cartes");
  await bulk.getByRole("button", { name: "Reverse (2)" }).click();
  await expect(page.getByText("Variante appliquée à 2 cartes")).toBeVisible();
  await expect(rows.nth(0)).toHaveAttribute("data-status", "ready");
  await expect(rows.nth(1)).toHaveAttribute("data-status", "ready");
  await expect(bulk).toHaveCount(0);

  // Deux cartes à choisir : la correction de la première ouvre directement la seconde.
  await rows.nth(2).getByRole("button", { name: "Choisir la carte 3" }).click();
  const third = page.getByRole("dialog", { name: "Carte n° 3" });
  await third.getByRole("radio", { name: /Fouinar/ }).click();
  await third.getByRole("radio", { name: "Normale" }).click();
  await third.getByRole("button", { name: "Utiliser et passer à la suivante" }).click();
  const fourth = page.getByRole("dialog", { name: "Carte n° 4" });
  await fourth.getByRole("radio", { name: /Fouinar/ }).click();
  await fourth.getByRole("radio", { name: "Reverse" }).click();
  await expect(fourth.getByRole("button", { name: "Utiliser et passer à la suivante" })).toHaveCount(0);
  await fourth.getByRole("button", { name: "Utiliser cette carte" }).click();
  await expect(fourth).toHaveCount(0);

  // Entrée en stock : les visuels d'annonce se composent d'eux-mêmes, puis la mise en ligne se planifie d'ici.
  await page.getByTestId("batch-save").click();
  const done = page.getByTestId("batch-done");
  await expect(done).toContainText("4 cartes en stock");
  // Des cartes à quelques centimes : prix décidés à la main, sinon elles attendraient un lot (#162).
  const received = (await (await page.request.get(`/api/scan-batches/${batch.id}`)).json()) as { items: { offerId: string | null }[] };
  for (const offerId of new Set(received.items.map((i) => i.offerId).filter(Boolean))) {
    await page.request.post(`/api/pricing/offers/${offerId}/price`, { data: { targetPriceCents: 500 } });
  }
  await done.getByRole("button", { name: "Planifier la mise en ligne" }).click();
  const dialog = page.getByRole("dialog", { name: "Planifier la mise en ligne" });
  await expect(dialog).toContainText("Les cartes de ce lot (2 annonces)");
  await dialog.getByRole("button", { name: "Planifier", exact: true }).click();
  await expect(page.getByText(/2 cartes planifiées sur 1 jour/)).toBeVisible();

  const { items } = (await (await page.request.get(`/api/scan-batches/${batch.id}`)).json()) as { items: { offerId: string }[] };
  const detail = (await (await page.request.get(`/api/stock/${items[0]!.offerId}`)).json()) as { photos: { kind: string }[]; planned: unknown };
  expect(detail.photos.filter((p) => p.kind === "LISTING").length).toBeGreaterThanOrEqual(1);
  expect(detail.planned).toMatchObject({ channel: "ebay" });
  await page.request.post("/api/publications/cancel", { data: {} });
});

/** Le dernier e-mail envoyé à cette adresse, et le chemin du lien qu'il contient. */
async function lastMail(page: Page, to: string) {
  const mails = (await (await page.request.get(`http://127.0.0.1:${E2E_API_PORT}/__test/mails`)).json()) as { to: string; subject: string; text: string }[];
  const mail = mails.filter((m) => m.to === to).at(-1)!;
  const url = new URL(mail.text.match(/https?:\/\/\S+/)![0]);
  return { subject: mail.subject, path: url.pathname + url.search };
}

// Un navigateur réglé en anglais des États-Unis : la langue de l'interface vient de lui tant qu'aucune n'est choisie.
test.describe("navigateur en anglais", () => {
  test.use({ locale: "en-US" });

  test("inscription en anglais : écrans de compte et e-mails dans la langue du navigateur, qui devient celle du compte et le suit sur un autre appareil", async ({ page, browser, baseURL }) => {
    // L'installation a son propriétaire : la connexion montre son formulaire, pas la première utilisation.
    await login(page);
    await signOut(page);

    const email = `seller-${Date.now()}@example.com`;
    const password = "a-good-seller-password";
    await page.goto("/signup");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page).toHaveTitle("Create your account — Dexlane");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Create your account");
    await expect(page.getByText(EDITION.en?.[EDITION.signupLead] ?? "Your shop's account, to scan, store and sell your cards.")).toBeVisible();
    await page.getByLabel("Email address").fill(email);
    await page.getByLabel(/^Password/).fill(password);
    await page.getByRole("button", { name: "Create my account" }).click();
    await expect(page.getByTestId("signup-sent")).toContainText(`We just sent a link to ${email}.`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Check your inbox");

    // L'e-mail de confirmation part déjà en anglais : la langue de l'écran est devenue celle du compte.
    const verification = await lastMail(page, email);
    expect(verification.subject).toBe("Confirm your email address");
    await page.goto(verification.path);
    await page.waitForURL(/\/welcome$/);
    expect(((await (await page.request.get("/api/account")).json()) as { locale: string }).locale).toBe("en");
    // L'assistant finit de lire ce qu'il affiche avant la déconnexion : une lecture encore en cours, refusée faute de
    // session, renverrait la page vers la connexion pendant que le parcours va ailleurs.
    await expect(page.getByRole("heading", { name: "Your shop" })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await signOut(page);

    // Mot de passe oublié, lien expiré, page introuvable : aucun écran de compte ne reste en français.
    await page.goto("/forgot-password");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Forgot password");
    await page.getByLabel("Email address").fill(email);
    await page.getByRole("button", { name: "Send the link" }).click();
    await expect(page.getByTestId("forgot-sent")).toContainText("If an account exists with this address, an email has just been sent.");
    expect((await lastMail(page, email)).subject).toBe("Reset your password");
    await page.goto("/signup/verify?error=invalid_token");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("This link is no longer valid");
    await expect(page.getByText("This link is invalid, expired or already used.")).toBeVisible();
    await page.goto("/email/unsubscribe");
    await expect(page.getByRole("button", { name: "Unsubscribe me" })).toBeDisabled();
    await page.goto("/cette-page-n-existe-pas");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("This page does not exist.");

    // Sur un autre appareil, réglé en français : après la connexion, l'interface se range à la langue du compte.
    const other = await browser.newContext({ locale: "fr-FR", baseURL });
    const second = await other.newPage();
    await second.goto("/login");
    await expect(second.locator("html")).toHaveAttribute("lang", "fr");
    await second.getByLabel("Adresse e-mail").fill(email);
    await second.getByLabel("Mot de passe", { exact: true }).fill(password);
    await second.getByRole("button", { name: "Se connecter" }).click();
    await expect(second.locator("html")).toHaveAttribute("lang", "en");
    await expect(second.getByRole("heading", { name: "Your shop" })).toBeVisible();
    await other.close();
  });
});

test.describe("navigateur à New York", () => {
  test.use({ timezoneId: "America/New_York" });

  test("fuseau horaire : un compte ouvert à New York compte ses journées à l'heure de New York ; changé dans Compte, le calendrier suit", async ({ page }) => {
    const dayIn = (timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    const account = async () => (await (await page.request.get("/api/account")).json()) as { timezone: string };
    const cookie = async () => decodeURIComponent((await page.context().cookies()).find((c) => c.name === "dexlane-tz")?.value ?? "");
    // L'installation a son propriétaire, inscrit depuis la France : son compte reste à l'heure de Paris.
    await login(page);
    await page.goto("/");
    await expect(page.getByTestId("stock-totals").or(page.getByRole("heading", { level: 1 })).first()).toBeVisible();
    expect((await account()).timezone).toBe("Europe/Paris");
    await signOut(page);

    const email = `new-york-${Date.now()}@example.com`;
    await page.goto("/signup");
    await page.getByLabel("Adresse e-mail").fill(email);
    await page.getByLabel(/^Mot de passe/).fill("un-bon-mot-de-passe-de-vendeur");
    await page.getByRole("button", { name: "Créer mon compte" }).click();
    await expect(page.getByTestId("signup-sent")).toBeVisible();
    await page.goto((await lastMail(page, email)).path);
    await page.waitForURL(/\/welcome$/);
    // À sa première ouverture, le compte prend le fuseau de l'appareil, et l'appareil affiche les dates dans ce fuseau.
    await expect.poll(async () => (await account()).timezone).toBe("America/New_York");
    await expect.poll(cookie).toBe("America/New_York");
    expect((await page.request.put("/api/app-settings", { data: { onboardingDone: true } })).ok()).toBe(true);

    // « Aujourd'hui », au calendrier des mises en ligne, est le jour qu'il est à New York.
    await page.goto("/listings");
    await page.getByRole("tab", { name: "Calendrier" }).click();
    const calendar = page.getByTestId("publication-calendar");
    await expect(calendar.locator('[aria-current="date"]')).toHaveAttribute("data-testid", `calendar-day-${dayIn("America/New_York")}`);

    // Changé dans Compte pour un fuseau où la date n'est pas la même : la page se recharge, le serveur et l'écran suivent.
    const far = ["Pacific/Kiritimati", "Pacific/Pago_Pago"].find((tz) => dayIn(tz) !== dayIn("America/New_York"))!;
    await page.goto("/account");
    await expect(page.getByTestId("timezone")).toHaveValue("America/New_York");
    // Le changement recharge la page : l'attendre, sinon il coupe la navigation suivante (#302).
    const reloaded = page.waitForEvent("load");
    await page.getByTestId("timezone").selectOption(far);
    await reloaded;
    await expect.poll(cookie).toBe(far);
    expect((await account()).timezone).toBe(far);
    const activity = (await (await page.request.get("/api/stats/activity")).json()) as { days: { day: string }[] };
    expect(activity.days.at(-1)!.day).toBe(dayIn(far));
    await page.goto("/listings");
    await page.getByRole("tab", { name: "Calendrier" }).click();
    await expect(calendar.locator('[aria-current="date"]')).toHaveAttribute("data-testid", `calendar-day-${dayIn(far)}`);
  });
});

test("pays et devise : avec l'accès anticipé, un compte neuf passe aux États-Unis et au dollar, saisit et lit ses montants en dollars d'après TCGplayer ; la devise se fige au premier prix", async ({ page }) => {
  const account = async () => (await (await page.request.get("/api/account")).json()) as { accountId: string; country: string; currency: string };
  const cookie = async (name: string) => (await page.context().cookies()).find((c) => c.name === name)?.value ?? "";
  // Un pays, une devise ou une source qui change recharge la page : on attend qu'elle le soit avant d'aller ailleurs.
  const saveMarket = async () => {
    const reloaded = page.waitForEvent("load");
    await page.getByTestId("market-save").click();
    await reloaded;
  };
  // Un compte neuf : la devise ne se choisit qu'avant le premier prix, le premier coût ou la première vente.
  const email = `dollars-${Date.now()}@example.com`;
  await page.goto("/signup");
  await page.getByLabel("Adresse e-mail").fill(email);
  await page.getByLabel(/^Mot de passe/).fill("un-bon-mot-de-passe-de-vendeur");
  await page.getByRole("button", { name: "Créer mon compte" }).click();
  await expect(page.getByTestId("signup-sent")).toBeVisible();
  await page.goto((await lastMail(page, email)).path);
  await page.waitForURL(/\/welcome$/);
  expect((await page.request.put("/api/app-settings", { data: { onboardingDone: true } })).ok()).toBe(true);
  const { accountId } = await account();
  expect(await account()).toMatchObject({ country: "FR", currency: "EUR" });

  // Sans accès anticipé, le réglage n'est pas proposé et l'API refuse une autre devise.
  await page.goto("/settings/shop");
  await expect(page.getByLabel("Nom de la boutique")).toBeVisible();
  await expect(page.getByTestId("market-card")).toHaveCount(0);
  expect((await page.request.put("/api/account/market", { data: { country: "US", currency: "USD" } })).status()).toBe(403);

  // Avec : le pays propose sa devise ; enregistrés, l'appareil les retient et les écrans suivent.
  await earlyAccess(page, true, accountId);
  await page.reload();
  await expect(page.getByTestId("market-country")).toHaveValue("FR");
  await expect(page.getByTestId("market-currency")).toHaveValue("EUR");
  // La mention du reçu : l'aide d'un compte français parle de SIRET (#227).
  await expect(page.locator("main")).toContainText("SIRET, régime de TVA…");
  await expect(page.getByLabel("Mention du reçu")).toHaveAttribute("placeholder", /^SIRET/);
  await page.getByTestId("market-country").selectOption("US");
  await expect(page.getByTestId("market-currency")).toHaveValue("USD");
  await saveMarket();
  await expect.poll(() => cookie("dexlane-currency")).toBe("USD");
  await expect.poll(() => cookie("dexlane-country")).toBe("US");
  expect(await account()).toMatchObject({ country: "US", currency: "USD" });
  // Aux États-Unis, les cotes de référence sont celles de TCGplayer, déjà en dollars (#220).
  await expect(page.getByTestId("market-source")).toHaveValue("tcgplayer");
  await expect(page.getByTestId("market-card")).toContainText("Dans la devise du compte : aucune conversion.");
  // Hors de France, plus aucune mention propre à la France dans l'aide du reçu (#227).
  await expect(page.locator("main")).toContainText("Numéro d'entreprise, numéro de TVA…");
  await expect(page.locator("main")).not.toContainText("SIRET");
  await expect(page.getByLabel("Mention du reçu")).toHaveAttribute("placeholder", "EIN 00-0000000");

  // Les frais d'envoi se saisissent en dollars.
  await page.goto("/settings/shipping");
  // Hors de France, les modes d'envoi portent des noms qui valent pour toute poste (#222).
  await page.getByLabel("Courrier suivi ($US)").fill("1,29");
  await expect(page.locator("main")).not.toContainText("€");

  // Son site eBay est celui de son pays, eBay.com, et les frais de départ sont ceux de ce site, en dollars (#221).
  const connection = (await (await page.request.get("/api/channels/ebay/connection")).json()) as { settings: { marketplaceId: string }; site: { currency: string }; currencyMismatch: boolean };
  expect(connection).toMatchObject({ settings: { marketplaceId: "EBAY_US" }, site: { currency: "USD" }, currencyMismatch: false });
  await page.goto("/pricing");
  await page.getByRole("tab", { name: "Règles" }).click();
  await expect(page.getByTestId("pricing-fees")).toContainText("eBay.com : frais de départ indicatifs pour les cartes à collectionner, 13,25 % du total de la vente et 0,40 $US par commande.");
  await expect(page.getByTestId("pricing-fees")).not.toContainText("€");
  // Les états se lisent dans l'échelle américaine, cinq niveaux de NM à DMG (#223).
  await expect(page.getByLabel("Part pour Lightly Played")).toBeVisible();
  await expect(page.getByLabel("Part pour Damaged")).toBeVisible();
  await expect(page.getByLabel("Part pour Excellent")).toHaveCount(0);

  // Ses annonces s'écrivent dans la langue de ce site, l'anglais, sans rien régler (#223).
  await page.goto("/settings/listing");
  await expect(page.getByTestId("listing-language")).toContainText("la langue de ton site de vente : anglais.");
  await expect(page.getByLabel("Modèle de titre")).toHaveValue("{nom} {numero} {serie} {variante} {langue} {etat} Pokémon Card");
  await expect(page.getByTestId("template-preview-title")).toHaveText("Dracaufeu 4/102 Set de Base Holo FR NM Pokémon Card");
  await expect(page.getByTestId("template-preview-description")).toContainText("Language: French");
  await expect(page.getByTestId("template-preview-description")).toContainText("Condition: Near Mint (NM)");
  // La mention de l'outil, dans la langue du site, se retire d'un geste (#297).
  await expect(page.getByTestId("template-preview-credit")).toHaveText("Listing created with Dexlane");
  await page.getByRole("switch", { name: "Mention « Listing created with Dexlane »" }).click();
  await expect(page.getByTestId("template-preview-credit")).toHaveCount(0);
  await page.getByRole("switch", { name: "Mention « Listing created with Dexlane »" }).click();
  await expect(page.getByTestId("template-preview-credit")).toBeVisible();

  // Les cartes de son pays sont en anglais : le catalogue, l'ajout d'une carte et un lot de scan partent de là (#223).
  await page.goto("/catalog");
  await expect(page.getByLabel("Langue des cartes")).toHaveValue("en");
  await expect(page.getByTestId("catalog-import")).toContainText("Catalogue en anglais");
  await page.goto("/add");
  await expect(page.getByLabel("Langue par défaut")).toHaveValue("en");

  // Une carte entre en stock avec son coût, reçoit son prix : tout se lit en dollars, sans « € » nulle part.
  // Une carte française du catalogue d'essai : sans langue donnée, la recherche se ferait en anglais.
  const { candidates } = (await (await page.request.get("/api/catalog/cards?name=fouinar&language=fr")).json()) as { candidates: { variants: { id: string }[] }[] };
  await page.request.post("/api/locations", { data: { code: "BOX-USD" } });
  const received = (await (await page.request.post("/api/inventory/receive", {
    data: { variantId: candidates[0]!.variants[0]!.id, condition: "NM", quantity: 2, locationCode: "BOX-USD", unitCostCents: 150 },
    headers: { "Idempotency-Key": `e2e-dollars-${Date.now()}` },
  })).json()) as { offer: { id: string; offerSku: string }; stockItem: { unitSku: string } };
  // Le coût de la carte fige déjà la devise.
  expect(((await (await page.request.get("/api/account/market")).json()) as { currencyLocked: boolean }).currencyLocked).toBe(true);
  // Son prix suggéré part du prix du marché de TCGplayer, sans conversion.
  await page.goto(`/inventory/${received.stockItem.unitSku}`);
  await expect(page.getByTestId("sales-basis")).toContainText("TCGplayer");
  await expect(page.getByTestId("sales-basis")).not.toContainText("au taux du");
  await expect(page.locator("main")).not.toContainText("€");
  expect((await page.request.post(`/api/pricing/offers/${received.offer.id}/price`, {
    data: { targetPriceCents: 1250 }, headers: { "Idempotency-Key": `e2e-dollars-prix-${Date.now()}` },
  })).ok()).toBe(true);
  await page.goto("/stock");
  await expect(page.getByTestId(`stock-${received.offer.offerSku}`)).toContainText("12,50 $US");
  await expect(page.locator("main")).not.toContainText("€");
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.locator("main")).not.toContainText("€");

  // Une vente directe s'encaisse en dollars.
  const order = (await (await page.request.post("/api/orders", {
    data: { lines: [{ offerId: received.offer.id, qty: 1, unitPriceCents: 1250 }], shippingMode: "HAND_DELIVERY" },
    headers: { "Idempotency-Key": `e2e-dollars-vente-${Date.now()}` },
  })).json()) as { id: string };
  await page.goto(`/sales/${order.id}`);
  await expect(page.locator("main")).toContainText("12,50 $US");
  await expect(page.locator("main")).not.toContainText("€");

  // Un envoi suivi : le numéro désigne USPS, proposé en tête aux États-Unis, et le lien ouvre son suivi (#222).
  const tracked = (await (await page.request.post("/api/orders", {
    data: { lines: [{ offerId: received.offer.id, qty: 1, unitPriceCents: 1250 }], shippingMode: "LETTER_TRACKED" },
    headers: { "Idempotency-Key": `e2e-dollars-suivi-${Date.now()}` },
  })).json()) as { id: string; lines: { allocations: { id: string; unitSku: string }[] }[] };
  const allocation = tracked.lines[0]!.allocations[0]!;
  await page.request.post(`/api/orders/${tracked.id}/pick`, { data: { allocationId: allocation.id, unitSku: allocation.unitSku } });
  await page.request.post(`/api/orders/${tracked.id}/pack`);
  await page.goto(`/sales/${tracked.id}`);
  await expect(page.locator("main")).toContainText("Courrier suivi");
  await page.getByRole("button", { name: "Confirmer le dépôt" }).click();
  await expect(page.getByTestId("handover-carrier").locator("option").nth(1)).toHaveText("USPS");
  await page.getByLabel("Numéro de suivi").fill("9400 1118 9922 3344 5566 77");
  await expect(page.getByTestId("handover-carrier")).toHaveValue("USPS");
  await page.getByRole("button", { name: "Confirmer le dépôt" }).last().click();
  await expect(page.getByTestId("order-stage")).toHaveText("Remise");
  const delivery = page.getByTestId("delivery-card");
  await expect(delivery.getByTestId("delivery-tracking")).toHaveText("9400111899223344556677");
  await expect(delivery).toContainText("USPS");
  await page.getByTestId("sale-actions").click();
  await expect(page.getByRole("menuitem", { name: "Suivre le colis" })).toHaveAttribute("href", "https://tools.usps.com/go/TrackConfirmAction?tLabels=9400111899223344556677");
  await page.keyboard.press("Escape");

  // Le compte a maintenant des montants : sa devise ne change plus, son pays si.
  await page.goto("/settings/shop");
  await expect(page.getByTestId("market-currency")).toBeDisabled();
  await expect(page.getByTestId("market-card")).toContainText("Elle ne se change plus : le compte a des prix, des coûts ou des ventes.");
  expect((await page.request.put("/api/account/market", { data: { currency: "EUR" } })).status()).toBe(409);
  await page.getByTestId("market-country").selectOption("CA");
  await expect(page.getByTestId("market-currency")).toHaveValue("USD");
  await saveMarket();
  await expect.poll(() => cookie("dexlane-country")).toBe("CA");
  expect(await account()).toMatchObject({ country: "CA", currency: "USD" });

  // Hors des États-Unis, la source du pays est Cardmarket : ses cotes en euros se lisent en dollars, au taux relevé.
  await expect(page.getByTestId("market-source")).toHaveValue("cardmarket");
  await expect(page.getByTestId("market-card")).toContainText("Converties au taux du 3 déc. 2026 : 1 EUR = 1,25 USD (Banque centrale européenne).");
  await page.goto(`/inventory/${received.stockItem.unitSku}`);
  await expect(page.getByTestId("sales-basis")).toContainText("Cardmarket, au taux du 3 déc. 2026");
  // Le vendeur peut revenir à TCGplayer sans changer de pays.
  await page.goto("/settings/shop");
  await page.getByTestId("market-source").selectOption("tcgplayer");
  await saveMarket();
  await expect(page.getByTestId("market-card")).toContainText("Dans la devise du compte : aucune conversion.");
  await page.goto(`/inventory/${received.stockItem.unitSku}`);
  await expect(page.getByTestId("sales-basis")).toContainText("TCGplayer");
});

test("assistant de démarrage : avec l'accès anticipé, il propose le pays de l'appareil et sa devise, les enregistre et reprend à l'étape suivante", async ({ page }) => {
  const account = async () => (await (await page.request.get("/api/account")).json()) as { accountId: string; country: string; currency: string };
  const cookie = async (name: string) => (await page.context().cookies()).find((c) => c.name === name)?.value ?? "";
  const email = `assistant-${Date.now()}@example.com`;
  await page.goto("/signup");
  await page.getByLabel("Adresse e-mail").fill(email);
  await page.getByLabel(/^Mot de passe/).fill("un-bon-mot-de-passe-de-vendeur");
  await page.getByRole("button", { name: "Créer mon compte" }).click();
  await expect(page.getByTestId("signup-sent")).toBeVisible();
  await page.goto((await lastMail(page, email)).path);
  await page.waitForURL(/\/welcome$/);
  const { accountId } = await account();

  // Sans accès anticipé : la boutique seule, ni pays ni devise.
  await expect(page.getByLabel("Nom de la boutique")).toBeVisible();
  await expect(page.getByTestId("welcome-market")).toHaveCount(0);

  // Avec, sur un appareil réglé au Royaume-Uni : le pays et la livre sont proposés ; rien n'est enregistré avant « Continuer ».
  await earlyAccess(page, true, accountId);
  await page.addInitScript(() => Object.defineProperty(navigator, "languages", { get: () => ["en-GB", "en"] }));
  await page.reload();
  await expect(page.getByTestId("welcome-country")).toHaveValue("GB");
  await expect(page.getByTestId("welcome-currency")).toHaveValue("GBP");
  expect(await account()).toMatchObject({ country: "FR", currency: "EUR" });

  // Un autre pays propose sa devise ; « Continuer » enregistre la boutique, le pays et la devise, l'appareil les
  // retient (la page se recharge) et l'assistant reprend à l'étape suivante.
  await page.getByTestId("welcome-country").selectOption("US");
  await expect(page.getByTestId("welcome-currency")).toHaveValue("USD");
  await page.getByLabel("Nom de la boutique").fill("Cards & Co");
  await page.getByRole("button", { name: "Continuer" }).click();
  await expect(page.getByRole("heading", { name: "Comment scannes-tu tes cartes ?" })).toBeVisible();
  expect(await account()).toMatchObject({ country: "US", currency: "USD" });
  await expect.poll(() => cookie("dexlane-currency")).toBe("USD");
  await expect.poll(() => cookie("dexlane-country")).toBe("US");
  expect(((await (await page.request.get("/api/app-settings")).json()) as { seller: { name: string } }).seller.name).toBe("Cards & Co");

  // Revenu à la boutique (rechargement sans étape gardée) : le pays du compte, plus celui de l'appareil une fois l'assistant fini.
  expect((await page.request.put("/api/app-settings", { data: { onboardingDone: true } })).ok()).toBe(true);
  await page.reload();
  await expect(page.getByTestId("welcome-country")).toHaveValue("US");
  await expect(page.getByTestId("welcome-currency")).toHaveValue("USD");
});

test("invitation : sans compte, la connexion propose d'en créer un, et la vérification de l'adresse ramène à l'invitation", async ({ page }) => {
  await login(page);
  const email = `equipier-${Date.now()}@example.com`;
  expect((await page.request.post("/api/team/invitations", { data: { email } })).status()).toBe(201);
  const invitation = await lastMail(page, email);
  expect(invitation.path).toMatch(/^\/join\?token=/);
  await signOut(page);

  // Le lien de l'invitation, sans session : la connexion, qui propose de créer son compte pour revenir ici ensuite.
  await page.goto(invitation.path);
  await page.waitForURL(/\/login\?next=/);
  const create = page.getByRole("link", { name: "Créer un compte" });
  await expect(create).toHaveAttribute("href", /^\/signup\?invite=1&next=%2Fjoin%3Ftoken%3D/);
  await create.click();
  // La connexion a aussi un champ « Adresse e-mail » : attendre l'inscription avant de remplir.
  await page.waitForURL(/\/signup\?invite=1/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Crée ton compte");
  await page.getByLabel("Adresse e-mail").fill(email);
  await page.getByLabel(/^Mot de passe/).fill("mot-de-passe-equipier");
  await page.getByRole("button", { name: "Créer mon compte" }).click();
  await expect(page.getByTestId("signup-sent")).toContainText(email);

  // Le lien de vérification ouvre la session et ramène à l'invitation : on rejoint l'équipe.
  const verification = await lastMail(page, email);
  expect(verification.subject).toBe("Confirme ton adresse e-mail");
  await page.goto(verification.path);
  await page.waitForURL((url) => url.pathname === "/join" && url.search === invitation.path.slice("/join".length));
  await page.getByTestId("join-accept").click();
  await expect(page.getByRole("heading", { name: "Aujourd'hui" })).toBeVisible();
  const members = (await (await page.request.get("/api/team")).json()) as { members: { email: string }[] };
  expect(members.members.map((m) => m.email)).toContain(email);
});

test("inscription : compte créé depuis /signup, adresse vérifiée par le lien reçu, stock à soi, connexion par e-mail et mot de passe oublié", async ({ page }) => {
  // Le compte d'installation a déjà du stock : le nouveau compte ne doit pas le voir.
  await login(page);
  await page.request.post("/api/locations", { data: { code: "BOITE-INS" } });
  const { candidates } = (await (await page.request.get("/api/catalog/cards?name=fouinar")).json()) as { candidates: { variants: { id: string }[] }[] };
  await page.request.post("/api/inventory/receive", {
    data: { variantId: candidates[0]!.variants[0]!.id, condition: "NM", quantity: 1, locationCode: "BOITE-INS", unitCostCents: 5 },
    headers: { "Idempotency-Key": `e2e-inscription-${Date.now()}` },
  });
  expect(((await (await page.request.get("/api/stock")).json()) as { items: unknown[] }).items.length).toBeGreaterThan(0);
  await signOut(page);

  const email = `vendeur-${Date.now()}@example.com`;
  const password = "mot-de-passe-vendeur";
  // L'inscription retient le forfait choisi (le bouton d'un forfait du site y mène).
  await page.goto("/signup?plan=solo");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Crée ton compte");
  await page.getByLabel("Adresse e-mail").fill(email);
  await page.getByLabel(/^Mot de passe/).fill("court");
  await page.getByRole("button", { name: "Créer mon compte" }).click();
  await expect(page.getByTestId("signup-sent")).toHaveCount(0);
  await page.getByLabel(/^Mot de passe/).fill(password);
  await page.getByRole("button", { name: "Créer mon compte" }).click();
  await expect(page.getByTestId("signup-sent")).toContainText(email);

  // Tant que l'adresse n'est pas vérifiée, la connexion est refusée ; avec le bon mot de passe, un nouveau lien part (#149),
  // avec un mauvais, rien.
  const mailsTo = async () => ((await (await page.request.get(`http://127.0.0.1:${E2E_API_PORT}/__test/mails`)).json()) as { to: string }[]).filter((m) => m.to === email).length;
  const before = await mailsTo();
  await page.goto("/login");
  await page.getByLabel("Adresse e-mail").fill(email);
  await page.getByLabel("Mot de passe", { exact: true }).fill("pas-le-bon-mot-de-passe");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(errorBanner(page)).toContainText("incorrect");
  expect(await mailsTo()).toBe(before);
  await page.getByLabel("Mot de passe", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(errorBanner(page)).toContainText("un nouveau lien vient de t'être envoyé");
  await expect.poll(mailsTo).toBe(before + 1);

  // Le lien reçu vérifie l'adresse et ouvre le compte : l'assistant de démarrage, sans compte à créer, et un stock vide.
  const verification = await lastMail(page, email);
  expect(verification.subject).toBe("Confirme ton adresse e-mail");
  expect(verification.path).toContain("/api/auth/verify-email?token=");
  await page.goto(verification.path);
  await page.waitForURL(/\/welcome$/);
  await expect(page.getByLabel("Jeton d'installation")).toHaveCount(0);
  // Le forfait choisi sur le site est retenu ; sans forfaits fournis par l'édition, le compte n'a pas de limite (#140).
  expect((await (await page.request.get("/api/account")).json()) as { email: string; requestedPlan: string }).toMatchObject({ email, requestedPlan: "solo", role: "user" });
  if (!EDITION.planUrl) expect(((await (await page.request.get("/api/account")).json()) as { limits: unknown }).limits).toMatchObject({ plan: null, cardsPerMonth: null });
  expect(((await (await page.request.get("/api/stock")).json()) as { items: unknown[] }).items).toEqual([]);

  // L'onboarding du nouvel inscrit : boutique, scan, rangement, envois et prix — sans compte à créer ni séries à importer.
  await expect(page.getByRole("list", { name: "Étapes de démarrage" }).getByRole("listitem")).toHaveCount(4);
  await expect(page.getByRole("heading", { name: "Ta boutique" })).toBeVisible();
  await page.getByLabel("Nom de la boutique").fill("Chez le vendeur");
  await page.getByRole("button", { name: "Continuer" }).click();
  await expect(page.getByRole("heading", { name: "Comment scannes-tu tes cartes ?" })).toBeVisible();
  await page.getByRole("radio", { name: /Appareil photo du téléphone/ }).click();
  await page.getByRole("button", { name: "Continuer" }).click();
  await expect(page.getByRole("heading", { name: "Où ranges-tu tes cartes ?" })).toBeVisible();
  await page.getByLabel("Nombre de boîtes").fill("1");
  await page.getByLabel("Nombre de classeurs").fill("0");
  await page.getByRole("button", { name: "Créer 1 emplacement" }).click();
  await expect(page.getByRole("heading", { name: "Tes envois et tes prix" })).toBeVisible();
  await page.getByLabel("Lettre simple").fill("1,39");
  await page.getByRole("button", { name: "Terminer" }).click();
  await expect(page.getByRole("heading", { name: "Tout est prêt" })).toBeVisible();
  await page.getByRole("button", { name: "Aller au stock" }).click();
  await page.waitForURL(/\/stock$/);
  // Ses réglages sont les siens : la boutique du propriétaire de l'installation n'a pas bougé.
  const mine = (await (await page.request.get("/api/app-settings")).json()) as { onboardingDone: boolean; seller: { name: string } };
  expect(mine).toMatchObject({ onboardingDone: true, seller: { name: "Chez le vendeur" } });
  expect(((await (await page.request.get("/api/locations")).json()) as { locations: { code: string }[] }).locations.map((l) => l.code)).toEqual(["BOITE-01"]);
  expect(((await (await page.request.get("/api/shipping-costs")).json()) as { postage: Record<string, number | null> }).postage.LETTER_UNTRACKED).toBe(139);
  // Une fois l'adresse vérifiée, le lien n'ouvre plus de session : il mène à l'accueil public sans connexion (à la
  // connexion pour une instance sans page d'accueil). Attendre d'y être : la page du lien y redirige elle-même, et sinon
  // cette redirection tardive l'emporte sur la suite.
  await signOut(page);
  await page.goto(verification.path);
  await page.waitForURL(signedOutHome);
  expect((await page.request.get("/api/account")).status()).toBe(401);
  await page.goto("/stock");
  await page.waitForURL(/\/login/);

  // Connexion par adresse e-mail et mot de passe.
  await page.goto("/login");
  await page.getByLabel("Adresse e-mail").fill(email);
  await page.getByLabel("Mot de passe", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByRole("heading", { name: "Aujourd'hui" })).toBeVisible();
  await signOut(page);

  // Mot de passe oublié : lien par e-mail, nouveau mot de passe, session ouverte.
  await page.goto("/login");
  await page.getByRole("link", { name: "Mot de passe oublié ?" }).click();
  await page.waitForURL(/\/forgot-password$/);
  await page.getByLabel("Adresse e-mail").fill(email);
  await page.getByRole("button", { name: "Envoyer le lien" }).click();
  await expect(page.getByTestId("forgot-sent")).toBeVisible();
  const reset = await lastMail(page, email);
  expect(reset.subject).toBe("Réinitialise ton mot de passe");
  await page.goto(reset.path);
  await page.waitForURL(/\/reset-password\?token=/);
  await page.getByLabel(/^Nouveau mot de passe/).fill("nouveau-mot-de-passe-vendeur");
  await page.getByRole("button", { name: "Enregistrer le mot de passe" }).click();
  // Le nouveau mot de passe ferme les sessions : on se connecte avec lui, et on retrouve son stock, toujours vide.
  await page.waitForURL(/\/login$/);
  await page.getByLabel("Adresse e-mail").fill(email);
  await page.getByLabel("Mot de passe", { exact: true }).fill("nouveau-mot-de-passe-vendeur");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByRole("heading", { name: "Aujourd'hui" })).toBeVisible();
  expect(((await (await page.request.get("/api/stock")).json()) as { items: unknown[] }).items).toEqual([]);

  // Ses données : un export JSON préparé en arrière-plan (#156), puis la suppression du compte, mot de passe et
  // « SUPPRIMER » exigés, prévue dans 7 jours et annulable d'ici là.
  await page.goto("/account");
  const data = page.getByTestId("your-data");
  await data.getByTestId("export-data").click();
  await expect(data.getByTestId("export-data")).toHaveText(/Export en préparation/);
  // La file des e-mails prépare l'export (chaque minute en production).
  expect((await page.request.post(`http://127.0.0.1:${E2E_API_PORT}/__test/emails`)).ok()).toBe(true);
  await page.reload();
  const download = page.getByTestId("your-data").getByTestId("download-export");
  await expect(download).toHaveAttribute("href", /^\/api\/account\/exports\/[0-9a-f-]{36}$/);
  const exported = await page.request.get((await download.getAttribute("href"))!);
  expect(exported.headers()["content-disposition"]).toMatch(/^attachment; filename="dexlane-donnees-/);
  expect(((await exported.json()) as { data: { locations: { code: string }[] } }).data.locations.map((l) => l.code)).toEqual(["BOITE-01"]);
  await data.getByTestId("delete-account").click();
  const form = page.getByTestId("delete-account-form");
  await form.getByLabel("Mot de passe", { exact: true }).fill("nouveau-mot-de-passe-vendeur");
  await form.getByTestId("delete-confirm").fill("supprimer");
  await expect(form.getByRole("button", { name: "Supprimer le compte dans 7 jours" })).toBeDisabled();
  await form.getByTestId("delete-confirm").fill("SUPPRIMER");
  await form.getByRole("button", { name: "Supprimer le compte dans 7 jours" }).click();
  await expect(data.getByTestId("deletion-scheduled")).toContainText("Ton compte sera supprimé le");
  await expect(data.getByTestId("delete-account")).toBeDisabled();
  // D'ici là, le compte reste ouvert et la suppression s'annule.
  await data.getByTestId("cancel-deletion").click();
  await expect(data.getByTestId("deletion-scheduled")).toBeHidden();
  await expect(data.getByTestId("delete-account")).toBeEnabled();
});

test("page d'accueil : sans session, la connexion, puis « Aujourd'hui » avec ce qui attend une fois connecté", async ({ page }) => {
  // Visiteur : sans page d'accueil publique (config/edition.ts), la racine mène à la connexion et l'instance est fermée
  // aux moteurs. La landing de l'édition hébergée a son propre parcours.
  if (!EDITION.landing) {
    await page.goto("/");
    await page.waitForURL(/\/login$/);
    await expect(page.getByRole("button", { name: "Se connecter" })).toBeVisible();
    const robots = await (await page.request.get("/robots.txt")).text();
    expect(robots).toMatch(/Disallow: \/\s*$/m);
    expect(robots).not.toContain("Sitemap:");
  }

  // Propriétaire : un lot en cours apparaît dans « À faire » et mène droit au lot.
  await login(page);
  await page.request.post("/api/locations", { data: { code: "BOITE-11" } });
  const batch = (await (await page.request.post("/api/scan-batches", { data: { name: "Lot d'accueil", locationCode: "BOITE-11", paired: false } })).json()) as { id: string };
  await page.request.post(`/api/scan-batches/${batch.id}/items?position=1&fileName=a.png`, { data: png(CLEAR), headers: { "Content-Type": "image/png" } });
  // Une carte mise en ligne puis vendue : l'activité récente doit le montrer.
  const { candidates } = (await (await page.request.get("/api/catalog/cards?name=fouinar")).json()) as { candidates: { variants: { id: string; finish: string }[] }[] };
  const stocked = (await (await page.request.post("/api/inventory/receive", {
    data: { variantId: candidates[0]!.variants.find((v) => v.finish === "normal")!.id, condition: "GD", quantity: 3, locationCode: "BOITE-11", unitCostCents: 5 },
    headers: { "Idempotency-Key": `e2e-accueil-${Date.now()}` },
  })).json()) as { offer: { id: string } };
  await page.request.put("/api/channels/ebay", { data: { mode: "SIMULATION" } });
  await page.request.post(`/api/stock/${stocked.offer.id}/photos`, { data: png(CLEAR), headers: { "Content-Type": "image/png" } });
  await page.request.post(`/api/listings/offers/${stocked.offer.id}/publish`, { data: { channel: "ebay" } });
  const sale = (await (await page.request.post("/api/orders", {
    data: { lines: [{ offerId: stocked.offer.id, qty: 1, unitPriceCents: 250 }], shippingMode: "HAND_DELIVERY", buyerName: "Accueil Test" },
    headers: { "Idempotency-Key": `e2e-accueil-vente-${Date.now()}` },
  })).json()) as { externalId: string };

  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Aujourd'hui" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Navigation principale" }).first()).toBeVisible();
  await expect(page.getByTestId("home-value")).toContainText("€");

  // Activité sur 30 jours : chiffre d'affaires et nombre de ventes en bâtons, un graphique par mesure.
  const activity = page.getByTestId("home-activity");
  await expect(activity).toContainText("Chiffre d'affaires");
  await expect(page.getByTestId("home-revenue")).toContainText("€");
  await expect(page.getByTestId("home-orders")).not.toHaveText("0");
  await expect(activity.getByTestId("day-column")).toHaveCount(60); // 30 jours × 2 graphiques
  // Au clavier, la flèche gauche ouvre le dernier jour : la vente du jour y figure.
  await activity.getByRole("img").first().focus();
  await page.keyboard.press("ArrowLeft");
  const dayTip = activity.getByTestId("day-tooltip");
  await expect(dayTip).toContainText("chiffre d'affaires");
  await expect(dayTip).toContainText(/\d+vente/);
  await page.keyboard.press("Escape");
  await expect(dayTip).toHaveCount(0);
  // Dernières ventes et dernières mises en ligne, la plus récente d'abord, avec un lien vers le détail.
  const lastSale = page.getByTestId("home-sale").first();
  await expect(lastSale).toContainText(sale.externalId);
  await expect(lastSale).toContainText("Accueil Test");
  await expect(lastSale).toContainText("2,50 €");
  await expect(lastSale).toHaveAttribute("href", /\/sales\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId("home-listing").first()).toContainText("Fouinar");
  await expect(page.getByTestId("home-listing").first()).toContainText("eBay");
  // Barre d'onglets flottante : réduite (icônes seules) quand on descend, en grand dès qu'on remonte, toujours là.
  const tabs = page.getByTestId("mobile-nav");
  const stocks = tabs.getByRole("link", { name: "Stock" });
  // Le focus mis sur le graphique a pu faire défiler l'accueil : on repart du haut de la page.
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(tabs).not.toHaveAttribute("data-compact");
  await expect(tabs.getByText("Stock")).toBeVisible();
  await page.mouse.wheel(0, 600);
  await expect(tabs).toHaveAttribute("data-compact", "true");
  await expect(tabs).toBeInViewport();
  await expect(stocks).toBeVisible(); // le libellé est replié, l'onglet reste nommé et cliquable
  await expect.poll(async () => (await tabs.boundingBox())?.height).toBeLessThan(50);
  await page.mouse.wheel(0, -200);
  await expect(tabs).not.toHaveAttribute("data-compact");
  await page.evaluate(() => window.scrollTo(0, 0));
  // Onglet « Plus » : une feuille avec les écrans moins fréquents ; un lien y mène et la referme.
  await tabs.getByRole("button", { name: "Plus" }).click();
  const more = page.getByTestId("more-sheet");
  await expect(more).toContainText("Ventes et chiffre d'affaires");
  await expect(more.getByRole("link", { name: "Achats" })).toHaveCount(0); // en test : accès anticipé seulement (#185)
  await more.getByRole("link", { name: "Statistiques", exact: true }).click();
  await page.waitForURL(/\/stats$/);
  await expect(more).toHaveCount(0);
  await expect(tabs.getByRole("button", { name: "Plus" })).toHaveAttribute("aria-current", "page");
  await page.goto("/");
  const task = page.getByTestId("home-task").filter({ hasText: "Lot d'accueil" });
  await expect(task).toContainText("carte à corriger");
  await task.click();
  await page.waitForURL(new RegExp(`/scanner/batch/${batch.id}$`));
  await expect(page.getByRole("heading", { name: "Lot d'accueil" })).toBeVisible();
});

test("pilote automatique : la pile scannée entre en stock, reçoit son prix et part en ligne sans revue ; la carte douteuse suit une fois corrigée", async ({ page }) => {
  await login(page);
  await page.request.post("/api/locations", { data: { code: "BOITE-AP" } });
  await page.request.put("/api/channels/ebay", { data: { mode: "SIMULATION" } });
  // Un état dans lequel le Fouinar reverse n'est pas encore en ligne : la mise en ligne observée viendra bien de ce lot.
  type Row = { offerId: string; condition: string; finish: string; listings: { channel: string; status: string }[] };
  const stock = async () => ((await (await page.request.get("/api/stock?q=fouinar&status=ALL")).json()) as { items: Row[] }).items;
  const before = await stock();
  const state = ["NM", "EX", "GD", "LP", "PL", "PO", "MT"].find((code) => !before.some((r) => r.finish === "reverse" && r.condition === code && r.listings.length > 0));
  expect(state, "un état encore libre pour le Fouinar reverse").toBeTruthy();
  const label = { MT: "Mint", NM: "Near Mint", EX: "Excellent", GD: "Good", LP: "Light Played", PL: "Played", PO: "Poor" }[state!]!;

  await page.goto("/scanner/batch");
  await page.getByRole("button", { name: "Boîte de destination", exact: true }).click();
  await page.getByLabel("Filtrer les emplacements").fill("boite-ap");
  await page.getByRole("radio", { name: "BOITE-AP", exact: true }).click();
  await page.getByRole("switch", { name: "Recto et verso" }).click(); // recto seul : rien à attendre avant l'entrée en stock
  await page.getByRole("switch", { name: "Pilote automatique" }).click();
  await expect(page.getByTestId("autopilot-publish").getByRole("radio", { name: "Tout de suite" })).toBeChecked();
  await page.getByRole("radiogroup", { name: "État des cartes du lot" }).getByRole("radio", { name: label, exact: true }).click();
  await page.getByRole("button", { name: "Créer le lot" }).click();
  const bar = page.getByTestId("autopilot");
  await expect(bar).toContainText("Pilote automatique · mise en ligne immédiate");

  // La pile passe : aucune autre action. Les deux cartes lues sans doute sont en stock et en ligne ; la douteuse attend.
  const file = (name: string, width: number) => ({ name, mimeType: "image/png", buffer: png(width) });
  await page.getByTestId("batch-input").setInputFiles([file("scan_001.png", CLEAR), file("scan_002.png", PARTIAL_NAME), file("scan_003.png", CLEAR)]);
  const rows = page.getByTestId("batch-row");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toHaveAttribute("data-status", "received");
  await expect(rows.nth(2)).toHaveAttribute("data-status", "received");
  await expect(rows.nth(1)).toHaveAttribute("data-status", "pending");
  await expect(bar).toContainText("2 en stock · 1 en ligne · 1 à vérifier");
  const listed = (await stock()).find((r) => r.finish === "reverse" && r.condition === state)!;
  expect(listed.listings).toMatchObject([{ channel: "ebay", status: "ACTIVE" }]);
  // Le visuel d'annonce a été composé avant la mise en ligne, sans rien demander.
  const detail = (await (await page.request.get(`/api/stock/${listed.offerId}`)).json()) as { targetPriceCents: number | null; photos: { kind: string }[] };
  expect(detail.targetPriceCents).toBeGreaterThan(0);
  expect(detail.photos.filter((p) => p.kind === "LISTING").length).toBeGreaterThan(0);

  // La carte douteuse est corrigée : elle suit toute seule, sans bouton d'entrée en stock.
  await rows.nth(1).getByRole("button", { name: "Choisir la carte 2" }).click();
  const dialog = page.getByRole("dialog", { name: "Carte n° 2" });
  await dialog.getByRole("radio", { name: /Fouinar/ }).click();
  await dialog.getByRole("radio", { name: "Normale" }).click();
  await dialog.getByRole("button", { name: "Utiliser cette carte" }).click();
  await expect(rows.nth(1)).toHaveAttribute("data-status", "received");
  await expect(bar).toContainText("3 en stock");
  await expect(bar).not.toContainText("à vérifier");

  // Le lot se termine quand la pile est passée ; couper le pilote automatique reste possible avant.
  await expect(page.getByTestId("batch-save")).toHaveText("Terminer le lot");
  await page.getByTestId("batch-save").click();
  await expect(page.getByTestId("batch-done")).toContainText("3 cartes en stock");
});

test("préparation des envois : liste de prélèvement, bon de livraison et reçu prêts à imprimer, puis marqués comme imprimés", async ({ page }) => {
  await login(page);
  // Une carte en stock, vendue par courrier avec une adresse de livraison.
  const { candidates } = (await (await page.request.get("/api/catalog/cards?name=fouinar")).json()) as { candidates: { variants: { id: string; finish: string }[] }[] };
  await page.request.post("/api/locations", { data: { code: "BOITE-EX" } });
  const received = (await (await page.request.post("/api/inventory/receive", {
    data: { variantId: candidates[0]!.variants.find((v) => v.finish === "normal")!.id, condition: "MT", quantity: 2, locationCode: "BOITE-EX", unitCostCents: 5 },
    headers: { "Idempotency-Key": `e2e-envoi-${Date.now()}` },
  })).json()) as { offer: { id: string }; stockItem: { unitSku: string } };
  const order = (await (await page.request.post("/api/orders", {
    data: {
      lines: [{ offerId: received.offer.id, qty: 2, unitPriceCents: 150 }], shippingMode: "LETTER_UNTRACKED", shippingChargedCents: 200,
      buyerName: "Noa Lambert", addressLines: ["7 impasse des Tilleuls", "44000 Nantes"],
    },
    headers: { "Idempotency-Key": `e2e-envoi-vente-${Date.now()}` },
  })).json()) as { id: string; externalId: string };
  await page.request.put("/api/app-settings", { data: { slipPaper: "ROLL_80", seller: { name: "Cartes de test", address: "1 rue du Port\n44000 Nantes", legal: "SIRET 000 000 000 00000" } } });

  await page.goto("/sales");
  await page.getByRole("link", { name: "Préparer les envois" }).click();
  await expect(page.getByRole("heading", { name: "Préparer les envois" })).toBeVisible();
  await expect(page.getByTestId("run-summary")).toContainText("à préparer");
  const doc = page.getByTestId("run-document");

  // Prélèvement : où aller chercher la carte, et pour quelle commande.
  const picking = doc.getByTestId("sheet-picking");
  await expect(picking).toContainText("BOITE-EX");
  await expect(picking).toContainText(received.stockItem.unitSku);
  await expect(picking).toContainText(`2 × Fouinar`);
  await expect(picking).toContainText(order.externalId);
  // Bon de livraison : en-tête du vendeur, destinataire et adresse, sans prix.
  const slip = doc.getByTestId("sheet-slip").filter({ hasText: order.externalId });
  await expect(slip).toContainText("Cartes de test");
  await expect(slip).toContainText("Noa Lambert");
  await expect(slip).toContainText("7 impasse des Tilleuls");
  await expect(slip).toContainText("Lettre non suivie");
  await expect(slip).not.toContainText("€");
  // Encart de l'édition au pied du bon (#306) : seulement si elle en a un, et le vendeur peut le retirer.
  await expect(slip.getByTestId("slip-footer")).toHaveCount(EDITION.slipFooter ? 1 : 0);
  if (EDITION.slipFooter) {
    await expect(slip.getByTestId("slip-footer")).toContainText(EDITION.slipFooter.label);
    await page.request.put("/api/app-settings", { data: { slipFooter: false } });
    await page.reload();
    await expect(slip).toContainText("Noa Lambert");
    await expect(slip.getByTestId("slip-footer")).toHaveCount(0);
    await page.request.put("/api/app-settings", { data: { slipFooter: true } });
    await page.reload();
  }
  // Reçu : lignes, frais de port, total et mention légale.
  const receipt = doc.getByTestId("sheet-receipt").filter({ hasText: order.externalId });
  await expect(receipt).toContainText("3,00 €");
  await expect(receipt).toContainText("Frais de port");
  await expect(receipt).toContainText("Total payé5,00 €");
  await expect(receipt).toContainText("SIRET 000 000 000 00000");

  // Le papier se choisit et se retient ; une partie du document peut être retirée.
  await page.getByLabel("Papier").selectOption("LABEL_100X150");
  await expect(doc).toHaveCSS("width", /^3(4|5)\d/); // 92 mm
  await page.getByRole("switch", { name: "Reçus" }).click();
  await expect(doc.getByTestId("sheet-receipt")).toHaveCount(0);
  await page.getByRole("switch", { name: "Reçus" }).click();

  // À l'impression, il ne reste que le document : ni menu, ni réglages.
  await page.emulateMedia({ media: "print" });
  await expect(doc).toBeVisible();
  await expect(page.getByTestId("print-run")).toBeHidden();
  await expect(page.getByRole("navigation", { name: "Navigation principale" }).first()).toBeHidden();
  await page.emulateMedia({ media: "screen" });

  // Après l'impression, les commandes sont marquées : elles ne reviennent pas dans l'impression du lendemain.
  await page.evaluate(() => { window.print = () => window.dispatchEvent(new Event("afterprint")); });
  await page.getByTestId("print-run").click();
  await page.getByTestId("mark-printed").click();
  await expect(page.getByTestId("run-summary")).toContainText("dont 0 pas encore imprimée");
  const run = (await (await page.request.get("/api/orders/preparation")).json()) as { orders: { id: string; slipPrintedAt: string | null }[] };
  expect(run.orders.find((o) => o.id === order.id)!.slipPrintedAt).not.toBeNull();
  // Tout reste réimprimable tant que la commande n'est pas emballée.
  await expect(doc.getByTestId("sheet-slip").filter({ hasText: order.externalId })).toBeVisible();

  // Une commande livrée en Allemagne (eBay simulé) : son bon de livraison et son reçu s'écrivent en allemand, avec
  // les usages allemands ; la liste de prélèvement, lue par le vendeur, reste en français (#227).
  await page.request.put("/api/channels/ebay", { data: { mode: "SIMULATION" } });
  const abroad = (await (await page.request.post("/api/inventory/receive", {
    data: { variantId: candidates[0]!.variants.find((v) => v.finish === "normal")!.id, condition: "NM", quantity: 1, locationCode: "BOITE-EX", unitCostCents: 5 },
    headers: { "Idempotency-Key": `e2e-envoi-de-${Date.now()}` },
  })).json()) as { offer: { id: string } };
  await page.request.post(`/api/stock/${abroad.offer.id}/photos`, { data: png(CLEAR), headers: { "Content-Type": "image/png" } });
  const listing = (await (await page.request.post(`/api/listings/offers/${abroad.offer.id}/publish`, { data: { channel: "ebay" } })).json()) as { id: string };
  const german = (await (await page.request.post(`/api/listings/${listing.id}/simulate-order`, { data: { qty: 1, country: "DE" } })).json()) as { externalId: string; country: string | null };
  expect(german.country).toBe("DE");
  await page.reload();
  const germanSlip = doc.getByTestId("sheet-slip").filter({ hasText: german.externalId });
  await expect(germanSlip).toContainText("Lieferschein");
  await expect(germanSlip).toContainText("Empfänger");
  await expect(germanSlip).not.toContainText("Bon de livraison");
  await expect(germanSlip).toContainText("Vielen Dank für Ihre Bestellung.");
  const germanReceipt = doc.getByTestId("sheet-receipt").filter({ hasText: german.externalId });
  await expect(germanReceipt).toContainText("Quittung");
  await expect(germanReceipt).toContainText("Gesamt bezahlt");
  await expect(germanReceipt).toContainText(/\d{1,2}\. [A-Z][a-zä]+ \d{4}/); // la date s'écrit à l'allemande : « 5. Dezember 2026 »
  await expect(doc.getByTestId("sheet-picking")).toContainText(german.externalId);
  await expect(doc.getByTestId("sheet-picking")).not.toContainText("Lieferschein");
});

test("achats : suivre une carte avec un prix cible, ses prix sur Cardmarket et TCGplayer, alertes, et bonnes affaires sur les grosses cartes", async ({ page }) => {
  await login(page);
  await earlyAccess(page, true); // Achats est en test (#185)
  await page.goto("/");
  await page.getByTestId("more-button").click();
  await page.getByTestId("more-sheet").getByRole("link", { name: "Achats" }).click();
  await expect(page.getByRole("heading", { name: "Achats" })).toBeVisible();
  // Page en test : le bandeau de chantier, en haut de l'écran (#278).
  await expect(page.getByTestId("beta-banner")).toContainText("Achats : en chantier, pour test only");

  // Suivre le Dracaufeu du Set de Base (impression illimitée) avec un prix cible de 100 €.
  const rows = page.getByTestId("watched-card");
  const draco = rows.filter({ hasText: "Dracaufeu" });
  if (await draco.count()) await draco.getByRole("button", { name: "Ne plus suivre Dracaufeu" }).click(); // rejouable
  await page.getByRole("button", { name: "Suivre une carte" }).click();
  const dialog = page.getByRole("dialog", { name: "Suivre une carte" });
  // Sans saisie : les cartes les plus demandées (vendues la veille, prix de vente en hausse), prêtes à suivre d'un clic.
  const top = dialog.getByTestId("top-cards");
  await expect(top.getByTestId("pick-card").first()).toContainText("Dracaufeu");
  await expect(top.getByTestId("pick-card").first()).toContainText("432,22 €");
  await expect(top.getByTestId("pick-card").first()).toContainText("+11 % cette semaine");
  // Une seule saisie : nom et numéro ensemble ; une ligne par variante existant en français (illimitée, 1re édition) —
  // les impressions purement anglaises (« sans ombre », « Copyright 1999-2000 ») n'y figurent pas.
  await dialog.getByLabel("Rechercher une carte").fill("dracaufeu 4/102");
  const results = dialog.getByTestId("search-results").getByTestId("pick-card");
  await expect(results).toHaveCount(2);
  await expect(dialog.getByTestId("search-results")).not.toContainText("sans ombre");
  const unlimited = results.filter({ hasText: "illimité" });
  await expect(unlimited).toContainText("432,22 €");
  await unlimited.getByRole("button", { name: "Suivre Dracaufeu 4" }).click();
  await expect(unlimited).toContainText("Suivie");
  await dialog.getByRole("button", { name: "Terminé" }).click();
  await expect(page.getByText("Dracaufeu suivie")).toBeVisible();
  await draco.getByLabel("Prix cible pour Dracaufeu").fill("100");
  await draco.getByLabel("Prix cible pour Dracaufeu").press("Enter");
  await expect(page.getByText("Prix cible : 100,00 €")).toBeVisible();

  // Ses prix sur chaque plateforme : ventes réussies 432 €, annonce dès 90 €, TCGplayer 987 $.
  await expect(draco).toContainText("432,22 €");
  await expect(draco).toContainText("90,00 €");
  await expect(draco).toContainText("987,13");
  // L'annonce la moins chère (90 €) est sous le prix cible : la carte remonte en tête, signalée.
  await expect(draco).toContainText("Sous ton prix cible");
  await expect(page.getByText(/demande ton attention|demandent ton attention/)).toBeVisible();
  await expect(draco.getByRole("link", { name: "Chercher Dracaufeu sur Cardmarket" })).toHaveAttribute("href", /cardmarket\.com.*Dracaufeu/);
  await draco.getByRole("button", { name: "Évolution du prix de Dracaufeu" }).click();
  await expect(draco.getByTestId("price-history")).toBeVisible();

  // L'accueil le signale aussi.
  await page.goto("/");
  await expect(page.getByTestId("home-task").filter({ hasText: "carte suivie à regarder" })).toBeVisible();

  // Le prix cible se modifie sur place : sous l'annonce la moins chère, l'alerte de cible disparaît.
  await page.goto("/buying");
  await draco.getByLabel("Prix cible pour Dracaufeu").fill("80");
  await draco.getByLabel("Prix cible pour Dracaufeu").press("Enter");
  await expect(page.getByText("Prix cible : 80,00 €")).toBeVisible();
  await expect(draco).not.toContainText("Sous ton prix cible");

  // Bonnes affaires : les cartes de plus de 10 € annoncées nettement sous leurs ventes, la plus grosse affaire d'abord.
  await page.goto("/buying");
  await page.getByRole("tab", { name: "Bonnes affaires" }).click();
  const deal = page.getByTestId("deal").filter({ hasText: "Dracaufeu" }).first();
  await expect(deal).toContainText("−79 %");
  await expect(deal).toContainText("Suivie");
  await expect(page.getByTestId("deals-scope")).toContainText("vérifie l'annonce avant d'acheter");
  await expect(page.getByTestId("deal").filter({ hasText: "Fouinar" })).toHaveCount(0); // une commune à quelques centimes n'est pas une affaire
  await page.getByLabel("Valeur minimale").selectOption("10000");
  await expect(page.getByTestId("deal").filter({ hasText: "Dracaufeu" })).toHaveCount(1); // 432 € > 100 €

  // Ne plus suivre.
  await page.getByRole("tab", { name: /Cartes suivies/ }).click();
  await draco.getByRole("button", { name: "Ne plus suivre Dracaufeu" }).click();
  await expect(page.getByText("Dracaufeu n'est plus suivie")).toBeVisible();
});

test("fiche d'une carte : variantes et prix, tous les exemplaires regroupés quels que soient l'état et la boîte, ventes", async ({ page }) => {
  await login(page);
  await earlyAccess(page, true); // suivre une variante : Achats, en test (#185)
  // Trois exemplaires du même Fouinar : deux normaux « Mint » dans une boîte, un reverse « Excellent » dans une autre ; un vendu.
  const { candidates } = (await (await page.request.get("/api/catalog/cards?name=fouinar")).json()) as {
    candidates: { catalogCardId: string; variants: { id: string; finish: string }[] }[];
  };
  const fouinar = candidates[0]!;
  for (const code of ["BOITE-F1", "BOITE-F2"]) await page.request.post("/api/locations", { data: { code } });
  const receive = async (finish: string, condition: string, quantity: number, locationCode: string) =>
    (await (await page.request.post("/api/inventory/receive", {
      data: { variantId: fouinar.variants.find((v) => v.finish === finish)!.id, condition, quantity, locationCode, unitCostCents: 3 },
      headers: { "Idempotency-Key": `e2e-fiche-${finish}-${Date.now()}` },
    })).json()) as { offer: { id: string; offerSku: string }; stockItem: { unitSku: string } };
  const normal = await receive("normal", "MT", 2, "BOITE-F1");
  const reverse = await receive("reverse", "EX", 1, "BOITE-F2");
  const sale = (await (await page.request.post("/api/orders", {
    data: { lines: [{ offerId: normal.offer.id, qty: 1, unitPriceCents: 90 }], shippingMode: "HAND_DELIVERY" },
    headers: { "Idempotency-Key": `e2e-fiche-vente-${Date.now()}` },
  })).json()) as { externalId: string };

  // Depuis le stock : le nom de la carte mène à sa fiche.
  const panel = await openStockCard(page, normal.offer.offerSku);
  await panel.getByRole("link", { name: "Fouinar" }).click();
  await page.waitForURL(new RegExp(`/card/${fouinar.catalogCardId}$`));
  await expect(page.getByTestId("card-name")).toHaveText("Fouinar");

  // Les variantes, chacune avec ses prix sur chaque plateforme.
  const variants = page.getByTestId("card-variant");
  await expect(variants).toHaveCount(2);
  await expect(variants.filter({ hasText: "Reverse" })).toContainText("0,35 €");
  await expect(page.getByTestId("price-history")).toBeVisible();

  // Tous les exemplaires regroupés par offre (variante × état), avec leur boîte.
  const copies = page.getByTestId("card-copies");
  await expect(copies.getByTestId(`card-offer-${normal.offer.offerSku}`)).toContainText("BOITE-F1");
  await expect(copies.getByTestId(`card-offer-${normal.offer.offerSku}`)).toContainText("1 réservée");
  await expect(copies.getByTestId(`card-offer-${reverse.offer.offerSku}`)).toContainText("BOITE-F2");
  await expect(copies.getByTestId(`card-offer-${reverse.offer.offerSku}`)).toContainText(reverse.stockItem.unitSku);
  await expect(page.getByTestId("card-sales")).toContainText(sale.externalId);

  // Suivre une variante depuis la fiche ; ouvrir une offre dans le stock.
  const reverseRow = variants.filter({ hasText: "Reverse" });
  if (await reverseRow.getByRole("button", { name: /^Suivre/ }).count()) {
    await reverseRow.getByRole("button", { name: /^Suivre/ }).click();
    await expect(reverseRow.getByRole("link", { name: "Suivie" })).toBeVisible();
  }
  await copies.getByTestId(`card-offer-${reverse.offer.offerSku}`).getByRole("link", { name: "Ouvrir dans le stock" }).click();
  await expect(page.getByTestId("stock-inspector")).toContainText("Fouinar");
});

test("langue : l'interface passe en anglais depuis le compte, montants et dates suivent, puis revient en français", async ({ page }) => {
  await login(page);
  await page.goto("/account");
  await expect(page.getByRole("heading", { name: "Compte", level: 1 })).toBeVisible();
  await page.getByTestId("locale-switch").selectOption({ label: "English" });
  await expect(page.getByRole("heading", { name: "Account", level: 1 })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  // Le choix est gardé sur le compte, pas seulement sur l'appareil : les e-mails suivent (#217).
  await expect.poll(async () => ((await (await page.request.get("/api/account")).json()) as { locale: string }).locale).toBe("en");
  const tabs = page.getByTestId("mobile-nav");
  for (const name of ["Home", "Stock", "Listings", "Sales"]) await expect(tabs.getByRole("link", { name })).toBeVisible();
  // « Plus » range les écrans moins fréquents : statistiques, réglages… (Achats, en test, sans accès anticipé : non, #185).
  await tabs.getByRole("button", { name: "More" }).click();
  const more = page.getByTestId("more-sheet");
  for (const name of ["Statistics", "Settings", "Account"]) await expect(more.getByRole("link", { name })).toBeVisible();
  await expect(more.getByRole("link", { name: "Buying" })).toHaveCount(0);
  await more.getByRole("button", { name: "Close" }).click();
  await expect(more).toHaveCount(0);

  await tabs.getByRole("link", { name: "Stock" }).click();
  await expect(page.getByRole("heading", { name: "Stock", level: 1 })).toBeVisible();
  await expect(page.getByRole("tab", { name: /^To price/ })).toBeVisible();
  // Montants au format anglais : le symbole avant le nombre, le point décimal.
  await expect(page.getByTestId("stock-totals")).toContainText(/€\d[\d,]*\.\d\d/);

  // Une erreur de l'API se lit dans la langue de l'utilisateur, d'après son code, quel que soit le message du serveur (#224).
  const failing = async (route: import("@playwright/test").Route) =>
    route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: { code: "CURRENCY_LOCKED", message: "message du serveur, jamais affiché" } }) });
  await page.route("**/api/stock?*", failing);
  await page.reload();
  await expect(page.getByRole("alert").filter({ hasText: "The currency of an account can no longer change once it has prices, costs or sales." })).toBeVisible();
  // Un refus d'eBay : le texte est celui de l'interface, qui cite les mots d'eBay et son numéro d'erreur.
  await page.unroute("**/api/stock?*", failing);
  const refused = async (route: import("@playwright/test").Route) => route.fulfill({
    status: 422, contentType: "application/json",
    body: JSON.stringify({ error: { code: "EBAY_REJECTED", message: "eBay (mise en ligne de l'offre) : The shipping service is not valid. (erreur 25002)", details: { detail: "The shipping service is not valid.", codes: ["25002"] } } }),
  });
  await page.route("**/api/stock?*", refused);
  await page.reload();
  await expect(page.getByRole("alert").filter({ hasText: "eBay refused the request: The shipping service is not valid. (error 25002)" })).toBeVisible();
  await page.unroute("**/api/stock?*", refused);
  await page.route("**/api/stock?*", failing);

  await page.goto("/account");
  await page.unroute("**/api/stock?*", failing);
  await page.getByTestId("locale-switch").selectOption({ label: "Français" });
  await expect(page.getByRole("heading", { name: "Compte", level: 1 })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "fr");
  await expect.poll(async () => ((await (await page.request.get("/api/account")).json()) as { locale: string }).locale).toBe("fr");
  await page.route("**/api/stock?*", failing);
  await page.goto("/stock");
  await expect(page.getByRole("alert").filter({ hasText: "La devise d'un compte ne change plus une fois qu'il a des prix, des coûts ou des ventes." })).toBeVisible();
  await page.unroute("**/api/stock?*", failing);

  // Les autres langues (#225) : chacune a son dictionnaire, chargé à la demande ; le compte la garde.
  await page.goto("/account");
  for (const [label, locale, heading, stock] of [["Deutsch", "de", "Konto", "Bestand"], ["Español", "es", "Cuenta", "Stock"], ["Italiano", "it", "Account", "Magazzino"], ["Português", "pt", "Conta", "Estoque"], ["日本語", "ja", "アカウント", "在庫"]] as const) {
    await page.getByTestId("locale-switch").selectOption({ label });
    await expect(page.getByRole("heading", { name: heading, level: 1 })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", locale);
    await expect(page.getByRole("navigation").getByRole("link", { name: stock }).first()).toBeVisible();
    await expect.poll(async () => ((await (await page.request.get("/api/account")).json()) as { locale: string }).locale).toBe(locale);
  }
  await page.getByTestId("locale-switch").selectOption({ label: "Français" });
  await expect(page.getByRole("heading", { name: "Compte", level: 1 })).toBeVisible();
  await expect.poll(async () => ((await (await page.request.get("/api/account")).json()) as { locale: string }).locale).toBe("fr");
});

test("photo de profil : envoyée depuis le compte, recadrée au carré, elle remplace l'icône du compte, puis se retire", async ({ page }) => {
  await login(page);
  await page.goto("/account");
  const card = page.getByTestId("profile-photo");
  await expect(card.getByTestId("avatar-upload")).toHaveText(/Ajouter une photo/);
  await card.getByTestId("avatar-input").setInputFiles({ name: "moi.png", mimeType: "image/png", buffer: png(60, 40) });
  await expect(page.getByText("Photo de profil enregistrée.")).toBeVisible();
  const photo = card.getByTestId("user-avatar");
  await expect(photo).toHaveAttribute("src", /^\/api\/users\/[^/]+\/avatar\?v=\d+$/);
  // Recadrée au carré dans le navigateur : 40 × 40 px.
  await expect.poll(() => photo.evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight])).toEqual([40, 40]);

  // Elle remplace l'icône du compte dans « Plus ».
  await page.getByTestId("mobile-nav").getByRole("button", { name: "Plus" }).click();
  await expect(page.getByTestId("more-sheet").getByRole("link", { name: "Compte" }).getByTestId("user-avatar")).toBeVisible();
  await page.getByTestId("more-sheet").getByRole("button", { name: "Fermer" }).click();

  await card.getByTestId("avatar-remove").click();
  await expect(page.getByText("Photo de profil retirée.")).toBeVisible();
  await expect(card.getByTestId("user-avatar")).toHaveCount(0);
  expect(((await (await page.request.get("/api/account")).json()) as { avatar: string | null }).avatar).toBeNull();
});

test("cache : en revenant sur un écran, ses dernières données s'affichent tout de suite, sans squelette", async ({ page }) => {
  await login(page);
  await page.request.post("/api/locations", { data: { code: "BOX-CA" } });
  const { candidates } = (await (await page.request.get("/api/catalog/cards?name=fouinar")).json()) as { candidates: { variants: { id: string }[] }[] };
  await page.request.post("/api/inventory/receive", {
    data: { variantId: candidates[0]!.variants[0]!.id, condition: "NM", quantity: 1, locationCode: "BOX-CA", unitCostCents: 5 },
    headers: { "Idempotency-Key": `e2e-cache-${Date.now()}` },
  });
  await page.goto("/stock");
  const rows = page.locator('tbody tr[data-testid^="stock-"]');
  await expect(rows.first()).toBeVisible();
  const tabs = page.getByTestId("mobile-nav");
  await tabs.getByRole("link", { name: "Accueil" }).click();
  await expect(page.getByRole("heading", { name: "Aujourd'hui" })).toBeVisible();

  // Le serveur ne répond plus au stock : seules les données gardées en mémoire peuvent s'afficher.
  await page.route("**/api/stock?**", () => undefined);
  await tabs.getByRole("link", { name: "Stock" }).click();
  await expect(page.getByRole("heading", { name: "Stock", level: 1 })).toBeVisible();
  await expect(rows.first()).toBeVisible();
  await expect(page.getByTestId("skeleton")).toHaveCount(0);

  // Les données restent sur l'appareil : en rouvrant l'application, toujours sans réponse du serveur, le stock revient.
  await expect.poll(() => page.evaluate(() => localStorage.getItem("dexlane-cache-v2")?.length ?? 0)).toBeGreaterThan(0);
  await page.reload();
  await expect(rows.first()).toBeVisible();

  // La déconnexion efface ce qui était gardé.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.goto("/account");
  await page.getByRole("button", { name: "Se déconnecter" }).click();
  await page.waitForURL(/\/login/);
  expect(await page.evaluate(() => localStorage.getItem("dexlane-cache-v2"))).toBeNull();
});

test("notifications : réglage par appareil et choix de ce qui est signalé", async ({ page }) => {
  await login(page);
  await page.goto("/settings");
  await page.getByRole("link", { name: /^Notifications/ }).click();
  await expect(page.getByRole("heading", { name: "Notifications", level: 1 })).toBeVisible();
  await expect(page.getByTestId("push-device")).toContainText(/appareils? abonnés? en tout/);
  const watched = page.getByRole("switch", { name: "Cartes suivies" });
  await expect(watched).toBeChecked();
  await watched.click();
  await expect(watched).not.toBeChecked();
  await expect.poll(async () => ((await (await page.request.get("/api/notifications")).json()) as { preferences: { watched: boolean } }).preferences.watched).toBe(false);
  await watched.click();
  await expect.poll(async () => ((await (await page.request.get("/api/notifications")).json()) as { preferences: { watched: boolean } }).preferences.watched).toBe(true);
});

/**
 * Photo de téléphone factice : une carte (bord jaune, intérieur clair, coins arrondis) posée sur une table sombre et
 * prise de biais — tournée de 9°, le haut plus étroit que le bas. `corners` donne ses quatre coins, en fractions de la
 * photo, dans l'ordre haut-gauche, haut-droit, bas-droit, bas-gauche.
 */
function cardPhoto(): { buffer: Buffer; corners: { x: number; y: number }[] } {
  const width = 600, height = 800;
  const card = { cx: 300, cy: 395, w: 300, h: 419, angle: (9 * Math.PI) / 180, taper: 0.14 };
  const cos = Math.cos(card.angle), sin = Math.sin(card.angle);
  /** Point de la carte (u, v de 0 à 1) → pixel de la photo. */
  const toPhoto = (u: number, v: number) => {
    const x = (u - 0.5) * card.w * (1 + card.taper * (v - 0.5)), y = (v - 0.5) * card.h;
    return { x: card.cx + x * cos - y * sin, y: card.cy + x * sin + y * cos };
  };
  const radius = 0.047 * 63, border = 3; // en millimètres, sur une carte de 63 × 88
  const row = width * 3 + 1;
  const px = Buffer.alloc(row * height);
  for (let y = 0; y < height; y++) {
    px[y * row] = 0;
    for (let x = 0; x < width; x++) {
      // Pixel de la photo → millimètres sur la carte.
      const dx = x - card.cx, dy = y - card.cy;
      const v = (-dx * sin + dy * cos) / card.h + 0.5;
      const u = (dx * cos + dy * sin) / (card.w * (1 + card.taper * (v - 0.5))) + 0.5;
      const mx = u * 63, my = v * 88;
      const ex = Math.max(radius - mx, mx - (63 - radius), 0), ey = Math.max(radius - my, my - (88 - radius), 0);
      const inCard = u >= 0 && u <= 1 && v >= 0 && v <= 1 && Math.hypot(ex, ey) <= radius;
      const inner = inCard && mx >= border && mx <= 63 - border && my >= border && my <= 88 - border;
      const [r, g, b] = inner ? [245, 240, 215] : inCard ? [250, 205, 30] : [40 + ((x * 7 + y * 3) % 9), 40, 46];
      px.set([r, g, b], y * row + 1 + x * 3);
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  return {
    buffer: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", deflateSync(px)), chunk("IEND", Buffer.alloc(0))]),
    corners: [toPhoto(0, 0), toPhoto(1, 0), toPhoto(1, 1), toPhoto(0, 1)].map((p) => ({ x: p.x / width, y: p.y / height })),
  };
}

/**
 * Ce que montre la carte recadrée : sa proportion, et la couleur de quelques points — les quatre angles de l'image et
 * le milieu de ses quatre marges (la table), puis l'intérieur de chaque bord de la carte (son liseré jaune).
 */
async function croppedCard(page: Page) {
  return page.getByRole("img", { name: "Photo prise" }).first().evaluate(async (img: HTMLImageElement) => {
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(img, 0, 0);
    const kind = (u: number, v: number) => {
      const [r, g, b] = ctx.getImageData(Math.round(u * (canvas.width - 1)), Math.round(v * (canvas.height - 1)), 1, 1).data;
      return r! < 100 && g! < 100 && b! < 100 ? "table" : r! > 200 && g! > 150 && b! < 120 ? "liseré" : "autre";
    };
    return {
      ratio: canvas.width / canvas.height,
      angles: [kind(0.004, 0.004), kind(0.996, 0.004), kind(0.996, 0.996), kind(0.004, 0.996)],
      marges: [kind(0.5, 0.012), kind(0.988, 0.5), kind(0.5, 0.988), kind(0.012, 0.5)],
      bords: [kind(0.5, 0.05), kind(0.935, 0.5), kind(0.5, 0.95), kind(0.065, 0.5)],
    };
  });
}
/** Carte entière avec sa marge : proportion d'une carte entourée de 5 % de sa largeur, table aux angles et sur les quatre marges. */
function expectWholeCard(view: Awaited<ReturnType<typeof croppedCard>>) {
  expect(view.ratio).toBeCloseTo((63 * 1.1) / (88 + 6.3), 2);
  expect(view.angles, "les quatre angles de l'image montrent la table").toEqual(["table", "table", "table", "table"]);
  expect(view.marges, "une marge de table entoure la carte").toEqual(["table", "table", "table", "table"]);
  expect(view.bords, "les quatre bords de la carte sont dans l'image").toEqual(["liseré", "liseré", "liseré", "liseré"]);
}

test("photo au téléphone : la carte prise de biais est repérée, mise à plat et recadrée avec ses bords et ses angles", async ({ page }) => {
  await login(page);
  await page.request.put("/api/app-settings", { data: { intakeMode: "CAMERA" } });
  // Les messages du recadrage (OpenCV trop long à charger ou en échec, carte non repérée) passent dans le journal du test.
  page.on("console", (message) => {
    if (message.text().startsWith("dexlane:")) console.log(`[navigateur] ${message.text()}`);
  });
  await page.goto("/add");
  // `goto` rend la main avant que l'écran soit hydraté (jusqu'à une seconde sur une machine chargée) : une photo posée
  // dans cet intervalle sur le champ venu du serveur a été perdue en CI, l'écran restant vide (#174). Le bouton de prise
  // de vue ne s'active qu'une fois l'écran prêt, comme pour quelqu'un qui le touche.
  await expect(page.getByRole("button", { name: "Photographier une carte" })).toBeEnabled();
  await page.getByTestId("photo-input").setInputFiles({ name: "carte.png", mimeType: "image/png", buffer: cardPhoto().buffer });
  const photo = page.getByRole("img", { name: "Photo prise" }).first();
  await expect(photo, "la photo est prise en compte par l'écran").toBeVisible();
  // `data-crop` suit le recadrage : « pending » pendant le traitement, puis « cropped » ou la raison pour laquelle la photo
  // d'origine est gardée (« opencv-timeout » après 20 s d'attente d'OpenCV, « opencv-failed », « not-found »…).
  await expect(photo).toHaveAttribute("data-crop", /^(?!pending$)/, { timeout: 30_000 });
  expect(await photo.getAttribute("data-crop"), "issue du recadrage").toBe("cropped");
  await expect(page.getByTestId("photo-cropped")).toHaveText("Carte recadrée automatiquement");
  // La carte est à plat (ses bords longent ceux de l'image, à distance égale) et rien n'en est rogné (#214).
  expectWholeCard(await croppedCard(page));
});

test("photo au téléphone : sans repérage automatique, le cadrage se fait à la main sur la photo d'origine", async ({ page }) => {
  await login(page);
  await page.request.put("/api/app-settings", { data: { intakeMode: "CAMERA" } });
  // OpenCV ne se charge pas (réseau coupé au mauvais moment) : la photo reste telle quelle, et le cadrage à la main,
  // qui se passe de lui, prend le relais.
  await page.route(/opencv/, (route) => route.abort());
  await page.goto("/add");
  await expect(page.getByRole("button", { name: "Photographier une carte" })).toBeEnabled();
  const shot = cardPhoto();
  await page.getByTestId("photo-input").setInputFiles({ name: "carte.png", mimeType: "image/png", buffer: shot.buffer });
  const photo = page.getByRole("img", { name: "Photo prise" }).first();
  await expect(photo).toHaveAttribute("data-crop", "opencv-failed", { timeout: 30_000 });
  await expect(page.getByTestId("photo-not-cropped")).toBeVisible();

  await page.getByTestId("adjust-crop").click();
  const editor = page.getByTestId("crop-editor");
  const box = (await editor.getByRole("img", { name: "Photo d'origine" }).boundingBox())!;
  // Chaque poignée est tirée sur un coin de la carte ; la loupe montre l'endroit visé pendant le geste.
  for (const [index, corner] of shot.corners.entries()) {
    const handle = (await editor.getByTestId(`crop-handle-${index}`).boundingBox())!;
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + corner.x * box.width, box.y + corner.y * box.height, { steps: 4 });
    if (index === 0) await expect(editor.getByTestId("crop-loupe")).toBeVisible();
    await page.mouse.up();
  }
  await expect(editor.getByTestId("crop-loupe")).toHaveCount(0);
  // La carte recadrée est déposée à la place de la photo d'origine : c'est elle qui suivra la carte en stock.
  const stored = page.waitForResponse((r) => r.url().includes("/api/photos") && r.request().method() === "POST");
  await editor.getByTestId("crop-apply").click();
  expect((await stored).status()).toBe(201);
  await expect(editor).toHaveCount(0);
  await expect(photo).toHaveAttribute("data-crop-source", "manual");
  await expect(page.getByTestId("photo-cropped")).toHaveText("Carte recadrée à la main");
  expectWholeCard(await croppedCard(page));
});

test("stock › fournitures : ajout depuis une suggestion, alerte « à commander », commande, entrée, et journal des mouvements", async ({ page }) => {
  await login(page);
  await page.request.post("/api/locations", { data: { code: "ETAGERE-E2E" } });
  await page.goto("/stock?section=supplies");
  await expect(page.getByTestId("stock-tabs").getByRole("link", { name: "Fournitures" })).toHaveAttribute("aria-current", "page");
  await page.getByRole("button", { name: "Sleeves" }).click();
  const form = page.getByTestId("supply-form");
  await expect(form.getByLabel("Nom")).toHaveValue("Sleeves");
  await form.getByLabel("Référence").fill("SLV-E2E");
  await form.getByLabel("En stock").fill("30");
  await form.getByLabel("Prix d'achat unitaire (€)").fill("0,05");
  await form.getByRole("button", { name: "Ajouter" }).click();

  // 30 sleeves pour un seuil de 100 : à commander, signalé en haut, sur l'onglet et sur l'accueil.
  const row = page.getByTestId("supply-Sleeves");
  await expect(row.getByTestId("supply-on-hand")).toHaveText("30");
  await expect(page.getByTestId("supplies-to-reorder")).toContainText("1 fourniture à commander");
  await expect(page.getByTestId("supplies-totals")).toContainText("1,50");
  const inspector = page.getByTestId("supply-inspector");
  await expect(inspector).toContainText("SLV-E2E");
  await page.goto("/");
  await expect(page.getByTestId("home-task").filter({ hasText: "fourniture à commander" })).toContainText("Sleeves");

  await page.goto("/stock?section=supplies");
  await row.click();
  await inspector.getByTestId("supply-ordered").click();
  await expect(inspector).toContainText("Commandé");
  await expect(page.getByTestId("supplies-to-reorder")).toHaveCount(0);
  await inspector.getByRole("button", { name: "Entrée" }).click();
  await expect(page.getByTestId("supply-quantity")).toHaveValue("500"); // la quantité habituellement commandée
  await page.getByLabel("Note (facultative)").fill("commande 42");
  await page.getByRole("button", { name: "Ajouter au stock" }).click();
  await expect(row.getByTestId("supply-on-hand")).toHaveText("530");
  await expect(inspector.getByTestId("recent-movements")).toContainText("commande 42");

  // Rangée sur une étagère, puis inventaire.
  await inspector.getByRole("button", { name: "Modifier Sleeves" }).click();
  await page.getByRole("button", { name: "Emplacement" }).click();
  await page.getByLabel("Filtrer les emplacements").fill("etagere-e2e");
  await page.getByRole("radio", { name: "ETAGERE-E2E", exact: true }).click();
  await page.getByTestId("supply-form").getByRole("button", { name: "Enregistrer" }).click();
  await expect(inspector).toContainText("ETAGERE-E2E");
  await inspector.getByRole("button", { name: "Inventaire" }).click();
  await page.getByTestId("supply-quantity").fill("528");
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await expect(row.getByTestId("supply-on-hand")).toHaveText("528");

  // Le journal : entrée, inventaire, cartes et fournitures ensemble (la fiche, en tiroir sur téléphone, se ferme d'abord).
  await page.keyboard.press("Escape");
  await expect(inspector).toHaveCount(0);
  await page.getByTestId("stock-tabs").getByRole("link", { name: "Mouvements" }).click();
  const journal = page.getByTestId("stock-journal");
  await journal.getByRole("tab", { name: "Fournitures" }).click();
  await expect(journal.getByTestId("stock-movement").first()).toContainText("Sleeves");
  await expect(journal.getByTestId("stock-movement").first()).toContainText("−2");
  await expect(journal).toContainText("commande 42");
  await expect(journal.getByTestId("journal-summary")).toContainText("+530"); // stock initial (30) et entrée (500)

  // Son prix d'achat fixe désormais le coût des fournitures dans la marge : les frais d'envoi l'affichent.
  await page.goto("/settings/shipping");
  await expect(page.getByTestId("supplies-from-stock")).toContainText("Sleeves");
  await expect(page.getByTestId("supplies-per-card")).toContainText("0,05 €");
  await expect(page.getByLabel("Sleeve (€)")).toHaveCount(0);

  // Retirée pour ne pas peser sur les autres parcours.
  await page.goto("/stock?section=supplies");
  await row.click();
  await inspector.getByRole("button", { name: "Modifier Sleeves" }).click();
  page.once("dialog", (d) => void d.accept());
  await page.getByTestId("supply-form").getByRole("button", { name: "Retirer" }).click();
  await expect(row).toHaveCount(0);
});

test("stock › cartes : les derniers mouvements d'une carte dans sa fiche, et le journal des cartes", async ({ page }) => {
  await login(page);
  const { candidates } = (await (await page.request.get("/api/catalog/cards?name=fouinar")).json()) as { candidates: { variants: { id: string }[] }[] };
  await page.request.post("/api/locations", { data: { code: "BOX-MV" } });
  const received = (await (await page.request.post("/api/inventory/receive", {
    data: { variantId: candidates[0]!.variants[0]!.id, condition: "PL", quantity: 4, locationCode: "BOX-MV", unitCostCents: 5 },
    headers: { "Idempotency-Key": `e2e-mv-${Date.now()}` },
  })).json()) as { offer: { id: string; offerSku: string }; stockItem: { id: string } };
  await page.request.post(`/api/inventory/${received.stockItem.id}/adjust`, { data: { countedOnHand: 3, reason: "abîmée" }, headers: { "Idempotency-Key": `e2e-mv-adj-${Date.now()}` } });

  await openStockCard(page, received.offer.offerSku);
  const recent = page.getByTestId("recent-movements");
  // La correction en premier, puis l'entrée (d'autres parcours ont pu faire bouger la même carte avant).
  await expect(recent.getByTestId("stock-movement").first()).toContainText("abîmée");
  await expect(recent.getByTestId("stock-movement").nth(1)).toContainText("Entrée");
  await page.getByRole("link", { name: "Tout le journal" }).click();
  await page.getByTestId("stock-journal").getByRole("tab", { name: "Cartes" }).click();
  await expect(page.getByTestId("stock-movement").filter({ hasText: "abîmée" })).toContainText("Fouinar");
});

test("stock › cartes : la fiche d'une carte ouverte en pleine page depuis son panneau, puis retour au stock", async ({ page }) => {
  await login(page);
  const { candidates } = (await (await page.request.get("/api/catalog/cards?name=fouinar")).json()) as { candidates: { variants: { id: string }[] }[] };
  await page.request.post("/api/locations", { data: { code: "BOX-PP" } });
  const received = (await (await page.request.post("/api/inventory/receive", {
    data: { variantId: candidates[0]!.variants[0]!.id, condition: "PL", quantity: 3, locationCode: "BOX-PP", unitCostCents: 5 },
    headers: { "Idempotency-Key": `e2e-pleine-page-${Date.now()}` },
  })).json()) as { offer: { id: string; offerSku: string }; stockItem: { unitSku: string } };
  await page.request.post(`/api/pricing/offers/${received.offer.id}/price`, { data: { targetPriceCents: 125 } });

  const panel = await openStockCard(page, received.offer.offerSku);
  await panel.getByRole("link", { name: "Ouvrir en pleine page" }).click();
  await page.waitForURL(new RegExp(`/stock/${received.offer.id}$`));

  // Le même contenu que le panneau : nom et référence en titre, prix, exemplaires et leur position, mouvements.
  const card = page.getByTestId("stock-card-page");
  await unfold(card);
  await expect(card.getByTestId("stock-card-name")).toHaveText("Fouinar");
  await expect(card.getByTestId("stock-card-sku")).toHaveText(received.offer.offerSku);
  await expect(card.getByLabel(/^Prix de vente/)).toHaveValue("1,25");
  await expect(card.getByTestId("stock-margin")).toBeVisible();
  await expect(card.getByRole("link", { name: received.stockItem.unitSku })).toBeVisible();
  await expect(card.getByTestId("recent-movements").getByTestId("stock-movement").first()).toBeVisible();
  await expect(card.getByTestId("stock-listing-title")).toContainText("Fouinar");
  await expect(page.getByRole("navigation", { name: "Navigation principale" }).first().getByRole("link", { name: "Stock" })).toHaveAttribute("aria-current", "page");

  // Le prix se modifie ici comme dans le panneau.
  await card.getByLabel(/^Prix de vente/).fill("1,50");
  await card.getByRole("button", { name: "Enregistrer" }).click();
  await expect(card.getByTestId("stock-margin")).not.toHaveText("—");
  await expect.poll(async () => ((await (await page.request.get(`/api/stock/${received.offer.id}`)).json()) as { targetPriceCents: number }).targetPriceCents).toBe(150);

  // Retour au stock.
  await card.getByRole("link", { name: "Stock", exact: true }).click();
  await page.waitForURL(/\/stock$/);
  await expect(page.getByLabel("Rechercher dans le stock")).toBeVisible();

  // Une adresse qui ne mène à aucune carte : un état vide, avec le retour au stock.
  await page.goto("/stock/00000000-0000-4000-8000-000000000000");
  await expect(page.getByText("Carte introuvable")).toBeVisible();
  await expect(page.getByTestId("stock-card-page")).toHaveCount(0);
});

test("agents : jeton créé dans les réglages, serveur MCP joignable avec ce jeton, puis révoqué", async ({ page }) => {
  await login(page);
  await page.goto("/settings/agents");
  await expect(page.getByTestId("mcp-endpoint")).toHaveValue(/\/mcp$/);
  await page.getByTestId("agent-name").fill("Agent e2e");
  await page.getByRole("button", { name: "Créer un jeton" }).click();
  const token = await page.getByTestId("agent-token-value").inputValue();
  expect(token).toMatch(/^dxl_/);
  await expect(page.getByTestId("agent-tokens")).toContainText("Agent e2e");

  const mcp = (body: unknown, bearer = token) => page.request.post("/mcp", {
    headers: { Authorization: `Bearer ${bearer}`, Accept: "application/json, text/event-stream", "Content-Type": "application/json" },
    data: body,
  });
  const listed = await mcp({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
  expect(listed.status()).toBe(200);
  const tools = ((await listed.json()) as { result: { tools: { name: string }[] } }).result.tools.map((t) => t.name);
  expect(tools).toContain("get_business_overview");
  const overview = await mcp({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "get_business_overview", arguments: {} } });
  const result = ((await overview.json()) as { result: { isError?: boolean; content: { text: string }[] } }).result;
  expect(result.isError).toBeFalsy();
  expect(JSON.parse(result.content[0]!.text)).toHaveProperty("stock");
  // Le jeton du serveur web ou une session ne remplacent pas un jeton d'agent sur /mcp.
  expect((await mcp({ jsonrpc: "2.0", id: 3, method: "tools/list", params: {} }, "pas-un-jeton")).status()).toBe(401);

  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Révoquer Agent e2e" }).click();
  await expect(page.getByText("Accès révoqué")).toBeVisible();
  expect((await mcp({ jsonrpc: "2.0", id: 4, method: "tools/list", params: {} })).status()).toBe(401);
});

test("ventes : suivi du colis, livraison notée et demande d'avis ; extension dans le stock ; anciennes adresses", async ({ page }) => {
  await login(page);
  const { candidates } = (await (await page.request.get("/api/catalog/cards?name=fouinar")).json()) as { candidates: { variants: { id: string }[] }[] };
  await page.request.post("/api/locations", { data: { code: "BOX-TR" } });
  const received = (await (await page.request.post("/api/inventory/receive", {
    data: { variantId: candidates[0]!.variants[0]!.id, condition: "EX", quantity: 2, locationCode: "BOX-TR", unitCostCents: 10 },
    headers: { "Idempotency-Key": `e2e-tr-${Date.now()}` },
  })).json()) as { offer: { id: string; offerSku: string } };
  const order = (await (await page.request.post("/api/orders", {
    data: { lines: [{ offerId: received.offer.id, qty: 1, unitPriceCents: 300 }], shippingMode: "LETTER_TRACKED", buyerName: "Camille Suivi" },
    headers: { "Idempotency-Key": `e2e-tr-sale-${Date.now()}` },
  })).json()) as { id: string; externalId: string; lines: { allocations: { id: string; unitSku: string }[] }[] };
  const allocation = order.lines[0]!.allocations[0]!;
  await page.request.post(`/api/orders/${order.id}/pick`, { data: { allocationId: allocation.id, unitSku: allocation.unitSku } });
  await page.request.post(`/api/orders/${order.id}/pack`);
  await page.request.post(`/api/orders/${order.id}/handover`, { data: { tracking: "6A 1234 5678 901" } });

  // La vente remise montre son suivi dans la liste.
  await page.goto("/sales");
  await page.getByRole("tab", { name: /^Remises/ }).click();
  await expect(page.getByTestId(`order-${order.externalId}`).getByTestId("order-delivery")).toContainText("6A12345678901");

  await page.goto(`/sales/${order.id}`);
  const card = page.getByTestId("delivery-card");
  await expect(card.getByTestId("delivery-status")).toHaveText("Déposée");
  await expect(card.getByTestId("delivery-tracking")).toHaveText("6A12345678901");
  await expect(card).toContainText("La Poste / Colissimo");
  // Les actions de la vente sont en haut à droite : suivre le colis et modifier le suivi dans le menu « Actions ».
  const actions = page.getByTestId("sale-actions");
  await actions.click();
  await expect(page.getByRole("menuitem", { name: "Suivre le colis" })).toHaveAttribute("href", "https://www.laposte.fr/outils/suivre-vos-envois?code=6A12345678901");
  await page.getByRole("menuitem", { name: "Modifier le suivi" }).click();
  await expect(card.getByLabel("Numéro de suivi")).toBeFocused();
  await card.getByRole("button", { name: "Annuler" }).click();
  // L'étape suivante, en bouton principal : noter la livraison.
  await page.getByTestId("mark-delivered").click();
  await expect(card.getByTestId("delivery-status")).toHaveText("Livrée");
  const review = card.getByTestId("review-panel");
  await expect(review).toContainText("24 h après la livraison");
  await expect(review.getByTestId("review-message")).toHaveValue(/^Bonjour Camille Suivi,/);
  // Avant les 24 h, la demande d'avis n'est pas l'étape suivante : elle se note depuis le menu.
  await expect(page.getByTestId("review-requested")).toHaveCount(0);
  await actions.click();
  await expect(page.getByRole("menuitem", { name: "Copier le message d'avis" })).toBeVisible();
  await page.getByTestId("review-requested").click();
  await expect(review).toContainText("Demandé le");
  await actions.click();
  await expect(page.getByRole("menuitem", { name: "Annuler la demande d'avis" })).toBeVisible();
  await page.keyboard.press("Escape");

  // Vente eBay (simulée) : la demande d'avis part par la messagerie eBay au lieu d'être copiée (#201).
  await page.request.put("/api/channels/ebay", { data: { mode: "SIMULATION" } });
  const ebayStock = (await (await page.request.post("/api/inventory/receive", {
    data: { variantId: candidates[0]!.variants[0]!.id, condition: "NM", quantity: 1, locationCode: "BOX-TR", unitCostCents: 10 },
    headers: { "Idempotency-Key": `e2e-tr-ebay-${Date.now()}` },
  })).json()) as { offer: { id: string } };
  await page.request.post(`/api/stock/${ebayStock.offer.id}/photos`, { data: png(CLEAR), headers: { "Content-Type": "image/png" } });
  const listing = (await (await page.request.post(`/api/listings/offers/${ebayStock.offer.id}/publish`, { data: { channel: "ebay" } })).json()) as { id: string };
  const ebaySale = (await (await page.request.post(`/api/listings/${listing.id}/simulate-order`, { data: { qty: 1 } })).json()) as typeof order;
  const ebayAllocation = ebaySale.lines[0]!.allocations[0]!;
  await page.request.post(`/api/orders/${ebaySale.id}/pick`, { data: { allocationId: ebayAllocation.id, unitSku: ebayAllocation.unitSku } });
  await page.request.post(`/api/orders/${ebaySale.id}/pack`);
  await page.request.post(`/api/orders/${ebaySale.id}/handover`, { data: { tracking: "6A 1234 5678 902" } });
  await page.request.post(`/api/orders/${ebaySale.id}/delivered`);
  await page.goto(`/sales/${ebaySale.id}`);
  await expect(review).toContainText("par la messagerie eBay");
  await review.getByTestId("review-message").fill("Bonjour,\n\nUn petit avis sur eBay ?");
  await actions.click();
  await expect(page.getByRole("menuitem", { name: "Copier le message d'avis" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Noter la demande d'avis" })).toBeVisible();
  await page.getByTestId("review-send").click();
  await expect(review).toContainText("Demandé le");

  // Le code d'extension en colonne du stock.
  await page.goto("/stock");
  await page.getByLabel("Rechercher dans le stock").fill(received.offer.offerSku);
  await expect(page.getByTestId(`stock-${received.offer.offerSku}`)).toContainText("EB03");
  await page.goto("/settings/shipping");
  await expect(page.getByTestId("tracking-carriers")).toContainText("Non relié");
});

test("mémoire de l'appareil : des données gardées par une version précédente ne font pas planter l'écran", async ({ page }) => {
  await login(page);
  // Format du premier écran Fournitures : ni totaux, ni prix, ni emplacement.
  const old = { supplies: [{ id: "00000000-0000-4000-8000-000000000001", name: "Sleeves", usage: "PER_CARD", perUse: 1, modes: ["HAND_DELIVERY"], onHand: 3, reorderPoint: 10, reorderQuantity: null, supplierUrl: null, orderedAt: null, createdAt: new Date().toISOString(), used30Days: 0, daysLeft: null, status: "LOW" }], toReorder: 1 };
  await page.addInitScript((value) => {
    if (!sessionStorage.getItem("seeded")) {
      // Sous l'ancienne clé (ignorée et effacée) et sous la clé courante (l'écran doit tenir quand même).
      localStorage.setItem("dexlane-cache-v1", JSON.stringify({ supplies: { at: Date.now(), value } }));
      localStorage.setItem("dexlane-cache-v2", JSON.stringify({ supplies: { at: Date.now(), value } }));
      sessionStorage.setItem("seeded", "1");
    }
  }, old);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/stock?section=supplies");
  await expect(page.getByRole("heading", { name: "Stock", level: 1 })).toBeVisible();
  await expect(page.getByTestId("stock-tabs")).toBeVisible();
  await expect(page.getByTestId("supply-Sleeves").or(page.getByText("Aucune fourniture suivie"))).toBeVisible();
  expect(errors).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem("dexlane-cache-v1"))).toBeNull();
});

test("version : le numéro en bas de Réglages ouvre le journal des versions", async ({ page }) => {
  await login(page);
  await page.goto("/settings");
  const footer = page.getByTestId("version-footer");
  await expect(footer).toContainText(`v${rootPackage.version}`);
  await footer.getByRole("link").click();
  await expect(page.getByTestId("changelog-title")).toHaveText("Nouveautés");
  // Une édition qui a son propre journal le montre d'abord ; le cœur, lui, montre sa version courante en tête.
  if (EDITION.release) await page.getByRole("tab", { name: "Cœur open source" }).click();
  const latest = page.getByTestId("changelog-release").first();
  await expect(latest).toContainText(`v${rootPackage.version}`);
  await expect(latest.getByRole("link", { name: /Voir sur GitHub/ })).toHaveAttribute("href", new RegExp(`/releases/tag/v${rootPackage.version}$`));
  // La vérification de mise à jour est coupée ici (DEXLANE_UPDATE_CHECK=off) : ni « À jour » ni retard affiché.
  await expect(page.getByTestId("update-status")).toHaveCount(0);
  expect(((await (await page.request.get("/version")).json()) as { version: string; latest: unknown }).version).toBe(rootPackage.version);
});

test("sans forfait, gradation, suggestions et lots : une installation sans limite, une carte gradée, deux cartes vendues en un lot", async ({ page }) => {
  await login(page);
  // Une installation n'a pas de forfaits (#140) : ni page Forfait dans Réglages (sauf celle de l'édition), ni quota.
  await page.goto("/settings");
  if (!EDITION.planUrl) await expect(page.getByRole("link", { name: /Forfait/ })).toHaveCount(0);
  expect(((await (await page.request.get("/api/account")).json()) as { quota: { limit: number | null } }).quota.limit).toBeNull();

  const variant = async (name: string) => ((await (await page.request.get(`/api/catalog/cards?name=${name}`)).json()) as { candidates: { variants: { id: string }[] }[] }).candidates[0]!.variants[0]!.id;
  await page.request.post("/api/locations", { data: { code: "BOX-LOT" } });
  const receive = async (variantId: string, condition: string, unique: boolean) => (await (await page.request.post("/api/inventory/receive", {
    data: { variantId, condition, quantity: 1, locationCode: "BOX-LOT", unitCostCents: 20, unique },
    headers: { "Idempotency-Key": `e2e-lot-${condition}-${Date.now()}-${Math.random()}` },
  })).json()) as { offer: { id: string; offerSku: string } };
  const graded = await receive(await variant("dracaufeu"), "NM", true);
  const [first, second] = [await receive(await variant("fouinar"), "GD", true), await receive(await variant("fouinar"), "EX", true)];
  for (const o of [graded, first, second]) await page.request.post(`/api/pricing/offers/${o.offer.id}/price`, { data: { targetPriceCents: 400 } });

  // Une carte gradée : la note remplace l'état dans le titre de l'annonce.
  const panel = await openStockCard(page, graded.offer.offerSku);
  await panel.getByRole("button", { name: "Noter une gradation" }).click();
  await panel.getByTestId("grading-grader").selectOption("PSA");
  await panel.getByTestId("grading-grade").selectOption("10");
  await panel.getByLabel("Numéro de certificat").fill("87654321");
  await panel.getByRole("button", { name: "Enregistrer", exact: true }).last().click();
  await expect(panel.getByTestId("stock-grading")).toContainText("PSA 10");
  await expect(panel.getByTestId("stock-listing-title")).toContainText("PSA 10");
  // Suggestions : un titre pour la recherche, appliqué d'un clic, puis retour au modèle.
  const suggestions = panel.getByTestId("stock-suggestions");
  await expect(suggestions).toContainText("Dracaufeu 4/102");
  await suggestions.getByRole("button", { name: "Utiliser ce titre" }).click();
  await expect(page.getByText("Titre appliqué")).toBeVisible();
  await suggestions.getByRole("button", { name: "Revenir au modèle" }).click();
  await expect(page.getByText("Retour au modèle de titre")).toBeVisible();

  // Deux cartes cochées deviennent un lot : elles quittent le stock à l'unité.
  await page.goto("/stock");
  await page.getByLabel("Rechercher dans le stock").fill("fouinar");
  await page.getByTestId(`stock-${first.offer.offerSku}`).getByRole("checkbox").check();
  await page.getByTestId(`stock-${second.offer.offerSku}`).getByRole("checkbox").check();
  await page.getByRole("button", { name: "Actions" }).click();
  await page.getByRole("menuitem", { name: "Créer un lot" }).click();
  const dialog = page.getByRole("dialog", { name: "Créer un lot" });
  await dialog.getByTestId("lot-title").fill("Lot Fouinar x2");
  await dialog.getByTestId("lot-price").fill("6");
  await dialog.getByTestId("lot-create").click();
  await expect(page.getByText("Lot créé : Lot Fouinar x2")).toBeVisible();
  await expect(page.getByTestId(`stock-${first.offer.offerSku}`)).toHaveCount(0);

  await page.goto("/lots");
  const lot = page.getByTestId("sale-lots").locator("li").filter({ hasText: "Lot Fouinar x2" }).first();
  await expect(lot).toContainText("2 cartes");
  await expect(lot).toContainText("À vendre");
  page.once("dialog", (d) => void d.accept());
  await lot.getByRole("button", { name: "Défaire" }).click();
  await expect(page.getByText("Lot défait : les cartes sont de retour dans le stock")).toBeVisible();
  await expect(lot).toContainText("Défait");
});

test("surveillance : /health et /health/tasks répondent sans session, pour un service de surveillance", async ({ page }) => {
  const health = await page.request.get("/health");
  expect(health.status()).toBe(200);
  expect(await health.json()).toEqual({ status: "ok", database: "ok" });
  const tasks = await page.request.get("/health/tasks");
  expect([200, 503]).toContain(tasks.status());
  expect(((await tasks.json()) as { tasks: Record<string, unknown> }).tasks).toHaveProperty("daily");
  // Les passages ne s'écrivent que par le serveur.
  expect((await page.request.post("/api/system/cron-runs", { data: { task: "daily", ok: true, startedAt: new Date().toISOString() } })).status()).toBe(404);
});

test("progression : carte vendeur, classeur et accès anticipé expliqué, avec les fonctionnalités en test", async ({ page }) => {
  await login(page);
  await page.goto("/progress");
  await expect(page.getByTestId("level-ladder")).toBeVisible();
  const beta = page.getByTestId("beta-access");
  await expect(beta).toContainText("Au niveau 3, ton compte voit les fonctionnalités en test avant les autres.");
  await expect(beta).toContainText("Bonnes affaires eBay");
  await expect(beta).toContainText("Achats");
});

test("achats : sans accès anticipé, la page explique qu'elle est en test, son entrée est cachée et ses API refusées", async ({ page }) => {
  await login(page);
  await page.goto("/buying");
  await expect(page.getByRole("heading", { name: "Achats" })).toBeVisible();
  // Pas d'erreur : un état vide qui dit pourquoi, et où voir l'accès anticipé.
  const locked = page.getByTestId("buying-locked");
  await expect(locked).toContainText("Achats est en test");
  await expect(locked.getByRole("link", { name: "Voir l'accès anticipé" })).toHaveAttribute("href", "/progress");
  await expect(page.getByTestId("beta-banner")).toHaveCount(0);
  await expect(page.getByTestId("ebay-deals-settings")).toHaveCount(0);
  for (const path of ["/api/watchlist", "/api/deals", "/api/buying/ebay"]) {
    const res = await page.request.get(path);
    expect(res.status()).toBe(403);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("BETA_ONLY");
  }
  // Ni dans « Plus », ni dans la recherche.
  await page.getByTestId("more-button").click();
  await expect(page.getByTestId("more-sheet").getByRole("link", { name: "Statistiques", exact: true })).toBeVisible();
  await expect(page.getByTestId("more-sheet").getByRole("link", { name: "Achats" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByTestId("mobile-corner").getByRole("button", { name: "Rechercher" }).click();
  await page.getByPlaceholder("Nom de carte, SKU, page…").fill("achats");
  await expect(page.getByRole("option", { name: /Achats/ })).toHaveCount(0);
  await page.getByPlaceholder("Nom de carte, SKU, page…").fill("statistiques");
  await expect(page.getByRole("option", { name: /Statistiques/ })).toHaveCount(1);
});

test("réglages de l'installation : bandeau d'annonce vu dans l'application, statistiques anonymes lisibles", async ({ page }) => {
  // Une édition qui a sa propre administration y fait ces réglages (components/instance-rows.tsx).
  test.skip(EDITION.admin !== null, "réglages faits dans l'administration de l'édition");
  await login(page);
  await page.goto("/settings");
  await page.getByTestId("installation-row").click();
  await page.waitForURL(/\/settings\/installation$/);
  const form = page.getByTestId("notice-form");
  await form.getByLabel("Message").fill("Maintenance ce soir à 22 h.");
  await form.getByRole("button", { name: "Publier l'annonce" }).click();
  await expect(page.getByText("Annonce publiée")).toBeVisible();

  // Dans l'application, en haut ; fermé, il ne revient pas.
  await page.goto("/stock");
  const notice = page.getByTestId("service-notice");
  await expect(notice).toContainText("Maintenance ce soir à 22 h.");
  await notice.getByRole("button", { name: "Fermer l'annonce" }).click();
  await expect(notice).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Stock" })).toBeVisible();
  await expect(page.getByTestId("service-notice")).toHaveCount(0);

  // Retiré pour la suite des parcours.
  await page.goto("/settings/installation");
  await page.getByTestId("notice-form").getByRole("button", { name: "Retirer" }).click();
  await expect(page.getByText("Annonce retirée")).toBeVisible();

  // Statistiques anonymes : l'état de l'envoi et le rapport mot pour mot.
  await page.goto("/settings");
  await page.getByTestId("telemetry-row").click();
  await expect(page.getByTestId("telemetry-status")).toContainText("Envoi quotidien");
  await expect(page.getByTestId("telemetry-report")).toContainText('"schema": 1');
});

test("clés d'API : saisie chiffrée, jamais réaffichée, retirée", async ({ page }) => {
  test.skip(EDITION.admin !== null, "clés saisies dans l'administration de l'édition");
  await login(page);
  await page.goto("/settings");
  await page.getByTestId("keys-row").click();
  await page.waitForURL(/\/settings\/keys$/);
  const row = page.getByTestId("secret-LAPOSTE_OKAPI_KEY");
  await expect(row).toContainText("Non posée");
  await row.getByLabel("Clé La Poste (Okapi)").fill("lp-okapi-0123456789abcdef");
  await row.getByRole("button", { name: "Enregistrer" }).click();
  await expect(row).toContainText("Saisie ici");
  await expect(row).toContainText("…cdef");
  await expect(row.getByLabel("Clé La Poste (Okapi)")).toHaveValue("");
  await expect(page.locator("body")).not.toContainText("lp-okapi-0123456789abcdef");
  await row.getByRole("button", { name: "Retirer" }).click();
  await expect(row).toContainText("Non posée");
});

// En dernier : la tâche traite tous les comptes des parcours précédents (cotes, canaux, récaps, e-mails du jour).
test("tâche quotidienne : chaque compte traité une fois pour sa journée, puis plus rien au passage suivant", async ({ page }) => {
  test.setTimeout(240_000);
  // Sans le secret de la tâche planifiée, rien ne s'exécute.
  expect((await page.request.get("/cron/daily")).status()).toBe(401);
  expect((await page.request.get("/cron/daily", { headers: { Authorization: "Bearer autre-secret" } })).status()).toBe(401);
  // La tâche horaire des commandes (#287) : protégée de même, et elle passe.
  expect((await page.request.get("/cron/orders")).status()).toBe(401);
  expect((await page.request.get("/cron/orders", { headers: { Authorization: `Bearer ${E2E_CRON_SECRET}` }, timeout: 200_000 })).status()).toBe(200);
  type Pass = { accounts: { accountId: string; publications: { status: number }; ebayProfile: { status: number } }[]; deferred: number; system: boolean };
  const daily = async () => (await (await page.request.get("/cron/daily", { headers: { Authorization: `Bearer ${E2E_CRON_SECRET}` }, timeout: 200_000 })).json()) as Pass;

  // Premier passage, sans passage récent : tous les comptes, et les étapes communes à l'installation (#234).
  const first = await daily();
  expect(first.accounts.length).toBeGreaterThan(1);
  expect(first.deferred).toBe(0);
  expect(first.system).toBe(true);
  expect(first.accounts.every((a) => a.publications.status === 200)).toBe(true);
  // Le profil du vendeur sur eBay se relit pour chaque compte (#283) : sans compte eBay connecté, il n'y a rien à lire.
  expect(first.accounts.every((a) => a.ebayProfile.status === 200)).toBe(true);
  // Le passage suivant (une heure plus tard, chez Vercel) : chaque compte a eu sa journée, l'installation aussi.
  const second = await daily();
  expect(second).toMatchObject({ accounts: [], deferred: 0, system: false });
  const tasks = (await (await page.request.get("/health/tasks")).json()) as { tasks: { daily: { lastRunAt: string | null } } };
  expect(tasks.tasks.daily.lastRunAt).not.toBeNull();
});

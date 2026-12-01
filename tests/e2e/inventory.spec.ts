import { expect, test, type Page } from "./fixtures";

async function setServiceDate(page: Page, action: string, date: string) {
  await page.getByRole("button", { name: action, exact: true }).click();
  const form = page.getByRole("dialog");
  await form.getByLabel("Date de mise en service").fill(date);
  await form.getByLabel("Votre nom").fill("Dominique");
  await form.getByRole("button", { name: "Enregistrer la date", exact: true }).click();
  await expect(form).toHaveCount(0);
}

test("a colleague opens a labelled appliance from reception on a phone and moves it to a room", async ({ page, browser, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const session = await page.request.post("/api/session", { data: { role: "employe", password: "test-employee" } });
  expect(session.ok()).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/checklist");
  await page.getByRole("button", { name: "Ouvrir le menu" }).click();
  await page.getByRole("link", { name: "Inventaire des équipements" }).click();
  await page.getByRole("button", { name: "Ajouter un équipement" }).click();
  const form = page.getByRole("dialog");
  await form.getByLabel("Type d’équipement").selectOption("microwave");
  await form.getByLabel("Emplacement").selectOption({ label: "Réception" });
  await form.getByLabel("Date de mise en service").fill("2025-01-31");
  await form.getByLabel("Votre nom").fill("Camille");
  await form.getByLabel("Observations (facultatif)").fill("Posé sur le comptoir.");
  await form.locator('input[type="file"]').last().setInputFiles("docs/images/demo-objets.png");
  await expect(form.getByAltText("Aperçu de la photo de l’équipement")).toBeVisible();
  await form.getByRole("button", { name: "Enregistrer l’équipement" }).click();
  await expect(page).toHaveURL(/\/inventaire\/[0-9a-f-]+$/, { timeout: 30_000 });
  const itemUrl = page.url();
  await expect(page.getByRole("heading", { name: "Micro-ondes", exact: true })).toBeVisible();
  await expect(page.getByRole("main")).toContainText("INV-0001");
  await expect(page.getByRole("main")).toContainText("31/01/2025");
  await page.getByRole("button", { name: "Imprimer l’étiquette", exact: true }).click();
  const label = page.getByRole("article", { name: "Étiquette INV-0001" });
  await expect(label).toContainText("Micro-ondes");
  await label.screenshot({ path: testInfo.outputPath("inventaire-etiquette.png") });
  await page.getByRole("dialog").getByRole("button", { name: "Fermer" }).click();

  const colleague = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } });
  try {
    const phone = await colleague.newPage();
    expect((await phone.request.get("/api/inventory")).status()).toBe(401);
    await phone.goto(itemUrl);
    await phone.getByLabel("Mot de passe · Employé").fill("test-employee");
    await phone.getByRole("button", { name: "Se connecter" }).click();
    await expect(phone.getByRole("heading", { name: "Historique des emplacements" })).toBeVisible();
    await expect(phone.getByRole("main")).toContainText("31/01/2025");
    const photo = phone.locator('main img[src*="/api/photos/"]');
    await expect(photo).toBeVisible();
    await expect.poll(() => photo.evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    await phone.getByRole("button", { name: "Déplacer l’équipement" }).click();
    const move = phone.getByRole("dialog");
    await move.getByLabel("Nouvel emplacement").selectOption("202");
    await move.getByLabel("Votre nom").fill("Dominique");
    await move.getByRole("button", { name: "Confirmer le déplacement" }).click();
    await expect(move).toHaveCount(0);
    await phone.reload();
    await expect(phone.getByRole("main")).toContainText("Camille");
    await expect(phone.getByRole("main")).toContainText("Dominique");
    await expect(phone.getByRole("main")).toContainText("Réception");
    await expect(phone.getByRole("main")).toContainText("Posé sur le comptoir.");
    await expect(phone.getByRole("main")).toContainText("202");
    await expect(phone.getByRole("main")).toContainText("31/01/2025");
    await setServiceDate(phone, "Modifier la date", "2025-02-01");
    await phone.reload();
    await expect(phone.getByRole("main")).toContainText("01/02/2025");
    await expect(phone.getByRole("main")).toContainText("Chambre 202");
    await expect(phone.locator("body")).toHaveJSProperty("scrollWidth", 390);
    await phone.screenshot({ path: testInfo.outputPath("inventaire-fiche-mobile.png"), fullPage: true });
  } finally {
    await colleague.close();
  }
  await page.goto("/inventaire");
  const search = page.getByLabel("Rechercher par chambre ou numéro");
  await search.fill("202");
  await expect(page.getByRole("link", { name: /INV-0001/ })).toBeVisible();
  await search.fill("reception");
  await expect(page.getByRole("link", { name: /INV-0001/ })).toHaveCount(0);
});

test("staff can enter the first service date for stock and legacy appliances", async ({ page }) => {
  test.setTimeout(90_000);
  const session = await page.request.post("/api/session", { data: { role: "employe", password: "test-employee" } });
  expect(session.ok()).toBeTruthy();
  await page.goto("/inventaire");
  await page.getByRole("button", { name: "Ajouter un équipement" }).click();
  const form = page.getByRole("dialog");
  await form.getByLabel("Type d’équipement").selectOption("fridge");
  await form.getByLabel("Votre nom").fill("Camille");
  const date = form.getByLabel("Date de mise en service");
  await expect(date).toHaveValue("");
  await expect(date).toHaveJSProperty("required", true);
  await form.getByRole("checkbox", { name: "Pas encore mis en service" }).check();
  await form.locator('input[type="file"]').last().setInputFiles("docs/images/demo-objets.png");
  await expect(form.getByAltText("Aperçu de la photo de l’équipement")).toBeVisible();
  await form.getByRole("button", { name: "Enregistrer l’équipement" }).click();
  await expect(page).toHaveURL(/\/inventaire\/[0-9a-f-]+$/, { timeout: 30_000 });
  await expect(page.getByRole("main")).toContainText("Pas encore mis en service");
  await setServiceDate(page, "Renseigner la date", "2025-03-02");
  await page.reload();
  await expect(page.getByRole("main")).toContainText("02/03/2025");

  // An older client can still send the original creation payload without a date.
  const id = crypto.randomUUID();
  const photo = await page.screenshot({ type: "jpeg", clip: { x: 0, y: 0, width: 10, height: 10 } });
  const legacy = await page.request.post("/api/inventory", { data: {
    action: "create", id, actor: "Camille", room: "101", kind: "microwave",
    photoData: "data:image/jpeg;base64," + photo.toString("base64"),
  } });
  expect(legacy.status(), await legacy.text()).toBe(200);
  await page.goto("/inventaire/" + id);
  await expect(page.getByRole("main")).toContainText("Non renseignée");
  await setServiceDate(page, "Renseigner la date", "2024-02-29");
  await page.reload();
  await expect(page.getByRole("main")).toContainText("29/02/2024");
  await expect(page.getByRole("main")).toContainText("Chambre 101");
});

test("individual and batch labels measure 50 × 20 mm with each QR on the right", async ({ page }, testInfo) => {
  const session = await page.request.post("/api/session", { data: { role: "employe", password: "test-employee" } });
  expect(session.ok()).toBeTruthy();
  const appliances = [
    { id: "42c4368a-40c2-4c54-875c-dce33b063076", kind: "microwave", name: "Micro-ondes", number: "INV-0001",
      commissionedOn: "2025-03-19", printedDate: "19/03/2025" },
    { id: "8a601467-8e06-4538-8baa-21dce9fc8fbc", kind: "fridge", name: "Réfrigérateur", number: "INV-0002",
      commissionedOn: null, printedDate: "Pas encore mis en service" },
    { id: "49d596a3-beac-4cb7-85d8-824c80389ad7", kind: "microwave", name: "Micro-ondes", number: "INV-0003",
      printedDate: "Non renseignée" },
  ];
  for (const { id, kind, commissionedOn } of appliances) {
    const saved = await page.request.post("/api/inventory", { data: {
      action: "create", id, kind, actor: "Camille", room: "101", commissionedOn, photoData: "data:image/jpeg;base64,/9j/2Q==",
    } });
    expect(saved.status(), await saved.text()).toBe(200);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/inventaire/" + appliances[0].id);
  await page.getByRole("button", { name: "Imprimer l’étiquette", exact: true }).click();
  const firstLabel = page.getByRole("article", { name: "Étiquette INV-0001" });
  await expect(firstLabel.getByText(appliances[0].printedDate, { exact: true })).toBeVisible();
  await firstLabel.screenshot({ path: testInfo.outputPath("etiquette-apercu.png") });
  await page.pdf({ path: testInfo.outputPath("etiquette-individuelle.pdf"), format: "A4", printBackground: false });

  await page.goto("/inventaire");
  await page.getByRole("button", { name: "Imprimer les étiquettes", exact: true }).click();
  for (const media of ["screen", "print"] as const) {
    await page.emulateMedia({ media });
    const labels = page.getByRole("dialog").getByRole("article");
    await expect(labels).toHaveCount(appliances.length);
    for (const { number, name, printedDate } of appliances) {
      const label = page.getByRole("article", { name: "Étiquette " + number, exact: true });
      const equipmentName = label.getByText(name, { exact: true });
      const serviceDate = label.getByText(printedDate, { exact: true });
      const inventoryNumber = label.getByText(number, { exact: true });
      await expect(equipmentName).toBeVisible();
      await expect(label.getByText("Mise en service", { exact: true })).toBeVisible();
      await expect(serviceDate).toBeVisible();
      await expect(inventoryNumber).toBeVisible();
      await expect(label.locator("svg, img")).toHaveCount(1);
      const bounds = await label.boundingBox();
      const qrTitle = page.locator("title", { hasText: "QR code de la fiche " + number });
      const qr = await label.locator("svg").filter({ has: qrTitle }).boundingBox();
      const numberBounds = await inventoryNumber.boundingBox();
      expect(bounds!.width).toBeCloseTo(50 * 96 / 25.4, 1);
      expect(bounds!.height).toBeCloseTo(20 * 96 / 25.4, 1);
      expect(qr!.x).toBeGreaterThan(bounds!.x + bounds!.width / 2);
      expect(qr!.x + qr!.width).toBeLessThanOrEqual(bounds!.x + bounds!.width);
      for (const text of [equipmentName, serviceDate]) {
        const box = await text.boundingBox();
        expect(box!.x + box!.width).toBeLessThanOrEqual(qr!.x);
        expect(box!.y + box!.height).toBeLessThanOrEqual(bounds!.y + bounds!.height);
      }
      expect(numberBounds!.x).toBeGreaterThan(bounds!.x + bounds!.width / 2);
      expect(numberBounds!.y).toBeGreaterThanOrEqual(qr!.y + qr!.height - 1);
    }
  }
  await page.pdf({ path: testInfo.outputPath("etiquettes-lot.pdf"), format: "A4", printBackground: false });
});

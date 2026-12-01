import { expect, test } from "./fixtures";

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
  await form.getByLabel("Votre nom").fill("Camille");
  await form.getByLabel("Observations (facultatif)").fill("Posé sur le comptoir.");
  await form.locator('input[type="file"]').last().setInputFiles("docs/images/demo-objets.png");
  await expect(form.getByAltText("Aperçu de la photo de l’équipement")).toBeVisible();
  await form.getByRole("button", { name: "Enregistrer l’équipement" }).click();
  await expect(page).toHaveURL(/\/inventaire\/[0-9a-f-]+$/, { timeout: 30_000 });
  const itemUrl = page.url();
  await expect(page.getByRole("heading", { name: "Micro-ondes", exact: true })).toBeVisible();
  await expect(page.getByRole("main")).toContainText("INV-0001");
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

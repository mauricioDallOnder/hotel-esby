import { expect, test } from "./fixtures";
import { makeLinkedStayFixture, makeSejoursFixture } from "../fixtures/sejours";
import { displayDate, today } from "../../lib/domain";

test("preview a stay sheet, import it, then correct and search the occupant", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  expect((await page.request.post("/api/session", { data: { role: "employe", password: "test-employee" } })).ok()).toBeTruthy();
  await page.goto("/occupation");
  await page.getByRole("button", { name: "Importer la fiche de séjours" }).click();
  const preview = page.getByRole("dialog", { name: "Importer la fiche de séjours" });
  await preview.getByLabel("Fiche de séjours Excel").setInputFiles({
    name: "Sejours_20261120_20261123.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: Buffer.from(await makeSejoursFixture()),
  });
  await expect(preview.getByRole("table")).toContainText("Famille Exemple");
  await expect(preview.getByRole("rowheader")).toHaveText(["101 Double PMR", "102 Double", "103 Triple", "104"], { useInnerText: true });
  for (const count of ["Occupées · 1", "Libres · 1", "En travaux · 2"])
    await expect(preview.getByText(count, { exact: true })).toBeVisible();
  expect((await (await page.request.get("/api/hotel?fresh=1")).json()).workEvents || []).toHaveLength(0);
  await preview.getByRole("button", { name: "Confirmer l’import" }).click();
  await expect(preview).toHaveCount(0);
  const card = (room: string) => page.getByRole("article", { name: `Chambre ${room}`, exact: true });
  for (const [room, type] of [["101", "Double PMR"], ["102", "Double"], ["103", "Triple"]]) {
    const label = card(room).getByText(type, { exact: true });
    await expect(label).toBeVisible();
    const number = await card(room).getByRole("heading", { name: room, exact: true }).boundingBox();
    expect((await label.boundingBox())!.y).toBeGreaterThanOrEqual(number!.y + number!.height - 1);
  }
  await expect(card("101")).toContainText("Séjour jusqu’au 21/11/2026");
  if (today() > "2026-11-21") {
    await expect(card("101")).toContainText("Séjour à vérifier");
    await expect(card("101")).not.toContainText("Famille Exemple");
  }
  await expect(card("102")).toContainText("Libre");
  await expect(card("103")).toContainText("En travaux");
  await expect(card("104")).toContainText("En travaux");

  await test.step("Combiner le type de chambre avec l’occupation et la recherche", async () => {
    const type = page.getByRole("combobox", { name: "Type de chambre", exact: true });
    const reset = page.getByRole("button", { name: "Réinitialiser les filtres" });
    const numbers = page.getByRole("article").getByRole("heading");
    for (const [label, room, status] of [["Double PMR", "101", "Occupées"], ["Double", "102", "Libres"], ["Triple", "103", "En travaux"]]) {
      await type.selectOption({ label });
      await expect(numbers).toHaveText([room]);
      await expect(page.getByRole("button", { name: status + " : 1", exact: true })).toBeVisible();
    }
    await expect(reset).toBeEnabled();
    await reset.click();
    await expect(type.locator("option:checked")).toHaveText("Tous les types");
    await expect(numbers).toHaveCount(85);

    await type.selectOption({ label: "Non renseigné" });
    await page.getByRole("button", { name: "En travaux : 1", exact: true }).click();
    await expect(numbers).toHaveText(["104"]);
    await page.getByLabel("Rechercher une chambre", { exact: true }).fill("103");
    await expect(numbers).toHaveCount(0);
    await type.selectOption({ label: "Tous les types" });
    await expect(numbers).toHaveText(["103"]);
    await reset.click();
  });

  await card("101").getByRole("button", { name: "Modifier le séjour" }).click();
  const edit = page.getByRole("dialog", { name: "Séjour · chambre 101" });
  await edit.getByLabel("Nom de l’occupant").fill("Élodie Martin");
  const end = today();
  await edit.getByLabel("Séjour jusqu’au").fill(end);
  const saved = page.waitForResponse(response => response.url().endsWith("/api/entries") && response.request().method() === "POST");
  await edit.getByRole("button", { name: "Enregistrer" }).click();
  expect((await saved).ok()).toBeTruthy();
  await page.reload();
  const search = page.getByLabel("Rechercher une chambre", { exact: true });
  await search.fill("MARTIN elodie");
  await expect(page.getByRole("article")).toHaveCount(1);
  await expect(card("101")).toContainText("Élodie Martin");
  await expect(card("101").getByText("Double PMR", { exact: true })).toBeVisible();
  await expect(card("101")).toContainText("Séjour jusqu’au " + displayDate(end));
  await search.fill("Famille Exemple");
  await expect(page.getByRole("article")).toHaveCount(0);

  await test.step("La checklist combine l’étage, le type, l’occupation et la recherche", async () => {
    await page.goto("/checklist");
    const filters = page.locator("#room-checklist-filters");
    const type = page.getByRole("combobox", { name: "Type de chambre", exact: true });
    const floors = filters.getByRole("group", { name: "Filtrer par étage", exact: true });
    const reset = filters.getByRole("button", { name: "Réinitialiser les filtres", exact: true });
    const count = filters.getByRole("status");
    await expect(count).toHaveText("85 chambres sur 85");
    await expect(page.getByText(/sur 82 chambres contrôlées en 7 j/)).toBeVisible();
    await expect(filters.getByRole("group", { name: "Filtrer les contrôles" })).toHaveCount(0);
    await expect(filters.getByRole("button", { name: "À contrôler", exact: true })).toHaveCount(0);
    await expect(page.getByText(/hors tournée/i)).toHaveCount(0);
    await expect(card("102").getByRole("button", { name: "Contrôle manuel de la chambre 102" })).toBeVisible();
    await expect(card("103").getByText("Triple", { exact: true })).toBeVisible();
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 960 });
      if (width === 1440) await page.getByRole("button", { name: "Activer le mode sombre", exact: true }).click();
      await page.mouse.move(0, 0);
      await filters.evaluate(element => element.scrollIntoView({ block: "start", behavior: "instant" }));
      await expect(card("101")).toBeInViewport();
      await expect(page.locator("body")).toHaveJSProperty("scrollWidth", width);
      await page.screenshot({ path: testInfo.outputPath(`checklist-filtres-${width}.png`), animations: "disabled" });
    }

    await floors.getByRole("button", { name: "1er étage" }).click();
    await expect(count).toHaveText("23 chambres sur 85");
    await type.selectOption({ label: "Double PMR" });
    await page.getByRole("button", { name: "Occupées : 1", exact: true }).click();
    await expect(card("101").getByText("Double PMR", { exact: true })).toBeVisible();
    await expect(page.getByRole("article")).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Occupées : 1", exact: true })).toHaveAttribute("aria-pressed", "true");
    await search.fill("MARTIN");
    await expect(card("101")).toBeVisible();
    await type.selectOption({ label: "Triple" });
    await expect(page.getByRole("article")).toHaveCount(0);
    await expect(count).toHaveText("0 chambres sur 85");
    await reset.click();
    await expect(search).toHaveValue("");
    await expect(type.locator("option:checked")).toHaveText("Tous les types");
    await expect(floors.getByRole("button", { name: "Tous les étages" })).toHaveAttribute("aria-pressed", "true");
    await expect(filters.getByRole("button", { name: "Toutes : 85" })).toHaveAttribute("aria-pressed", "true");
    await expect(reset).toBeDisabled();
    await expect(page.getByRole("article")).toHaveCount(85);
    await page.getByRole("button", { name: "En travaux : 2", exact: true }).click();
    await expect(count).toHaveText("2 chambres sur 85");
    await expect(page.getByRole("article").getByRole("heading")).toHaveText(["103", "104"]);
    await expect(card("103").getByRole("button", { name: "Contrôle manuel de la chambre 103" })).toBeVisible();
    await type.selectOption({ label: "Triple" });
    await expect(count).toHaveText("1 chambre sur 85");
    await expect(card("103")).toContainText("En travaux");
    await expect(card("104")).toHaveCount(0);
    await page.getByRole("button", { name: "Imprimer le checklist (PDF)", exact: true }).click();
    await expect(page.getByRole("radio", { name: "Derniers contrôles des chambres affichées (1)", exact: true })).toBeEnabled();
    await page.getByRole("dialog").getByRole("button", { name: "Fermer", exact: true }).click();
  });

  await page.goto("/");
  const totals = page.getByRole("region", { name: "Occupation de l’hôtel" });
  for (const [label, count] of [["Chambres libres", "1"], ["Chambres occupées", "1"], ["Chambres en travaux", "2"]]) {
    await expect(totals.getByText(label, { exact: true }).locator("..").getByRole("heading")).toHaveText(count);
  }
});

test("une fiche future est refusée dans l’aperçu et par le serveur", async ({ page }) => {
  expect((await page.request.post("/api/session", { data: { role: "employe", password: "test-employee" } })).ok()).toBeTruthy();
  await page.goto("/occupation");
  await page.getByRole("button", { name: "Importer la fiche de séjours" }).click();
  const preview = page.getByRole("dialog", { name: "Importer la fiche de séjours" });
  const day = today(new Date(Date.now() + 2 * 86_400_000)), date = day.replaceAll("-", "");
  const events = async () => (await (await page.request.get("/api/hotel?fresh=1")).json()).workEvents || [];
  const before = await events();
  await preview.getByLabel("Fiche de séjours Excel").setInputFiles({
    name: `Sejours_${date}_${date}.xlsx`,
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: Buffer.from(makeLinkedStayFixture(day)),
  });
  await expect(preview.getByRole("alert")).toContainText("dans le futur");
  await expect(preview.getByRole("button", { name: "Confirmer l’import" })).toBeDisabled();
  const response = await page.request.post("/api/occupancy/import", { data: {
    id: crypto.randomUUID(), date: day, actor: "Test", rows: [{ room: "101", status: "available", expectedPreviousEventId: null }],
  } });
  expect(response.status()).toBe(400);
  expect(await response.text()).toContain("dans le futur");
  expect(await events()).toEqual(before);
});

test("les chambres liées sont visibles dans l’occupation et la checklist sur ordinateur et mobile", async ({ page }) => {
  test.setTimeout(90_000);
  expect((await page.request.post("/api/session", { data: { role: "employe", password: "test-employee" } })).ok()).toBeTruthy();
  const day = today();
  const date = day.replaceAll("-", "");
  await page.goto("/occupation");
  await page.getByRole("button", { name: "Importer la fiche de séjours" }).click();
  const preview = page.getByRole("dialog", { name: "Importer la fiche de séjours" });
  await preview.getByLabel("Fiche de séjours Excel").setInputFiles({
    name: "Sejours_" + date + "_" + date + ".xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: Buffer.from(makeLinkedStayFixture(day)),
  });
  await expect(preview.getByText("Chambres liées · 108, 110, 202")).toHaveCount(3);
  await preview.getByRole("button", { name: "Confirmer l’import" }).click();
  await expect(preview).toHaveCount(0);
  for (const [path, width] of [["/occupation", 1280], ["/checklist", 390]] as const) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(path);
    const search = page.getByLabel("Rechercher une chambre", { exact: true });
    const articles = page.getByRole("article", { name: /^Chambre \d+$/ });
    await search.fill("202");
    await expect(articles).toHaveCount(3);
    await expect(page.getByRole("combobox", { name: "Type de chambre" })).toBeVisible();
    await expect(articles.first()).toHaveAttribute("aria-label", "Chambre 202");
    await expect(articles.getByText("Liée à la 202")).toHaveCount(2);
    await expect(page.locator("body")).toHaveJSProperty("scrollWidth", width);
    await search.fill("110");
    await expect(articles.first()).toHaveAttribute("aria-label", "Chambre 110");
    await search.fill("203");
    await expect(articles).toHaveCount(1);
    await search.fill("exemple");
    await expect(articles).toHaveCount(6);
  }
});

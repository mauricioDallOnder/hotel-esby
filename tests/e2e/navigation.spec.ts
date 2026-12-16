import { expect, test } from "./fixtures";
import { today } from "../../lib/domain";

test.beforeEach(async ({ page }) => {
  const loggedIn = await page.request.post("/api/session", { data: { role: "employe", password: "test-employee" } });
  expect(loggedIn.ok()).toBe(true);
});

test("global search opens a specific room, supports another number on the same page and resets", async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const search = page.getByRole("button", { name: "Rechercher une chambre ou une page" });
  const input = page.getByRole("searchbox", { name: "Numéro de chambre ou nom de page" });
  await search.click();
  await expect(input).toBeFocused();
  await input.fill("0107");
  await page.getByRole("link", { name: "Voir l’occupation de la chambre 107" }).click();
  await expect(page).toHaveURL(/occupation\?chambre=107$/);
  await expect(page.getByRole("article")).toHaveCount(1);
  await expect(page.getByRole("article", { name: "Chambre 107" })).toBeVisible();

  await page.keyboard.press("Control+k");
  await expect(input).toBeFocused();
  await input.fill("206");
  await input.press("Enter");
  await expect(page.getByRole("article", { name: "Chambre 206" })).toBeVisible();
  await page.getByRole("link", { name: "Contrôle · 206" }).click();
  await expect(page.getByRole("article")).toHaveCount(1);
  await expect(page.getByLabel("Rechercher une chambre", { exact: true })).toHaveValue("206");
  await page.getByRole("button", { name: "Réinitialiser les filtres" }).click();
  await expect(page.getByRole("article")).toHaveCount(85);
  await expect(page).toHaveURL(/\/checklist$/);
  await search.click();
  await input.fill("999");
  await expect(page.getByText(/^Aucun résultat/)).toBeVisible();
  await input.fill("rapport");
  await input.press("Enter");
  await expect(page.getByRole("heading", { name: "Rapports", exact: true })).toBeVisible();
});

test("dashboard filters never modify an intervention and navigate to the correct report period", async ({ page }) => {
  const date = today();
  const issues = ["critique", "normale"].map((priority, i) => ({
    id: crypto.randomUUID(), priority, title: i ? "Volet" : "Robinet", location: "Chambre 118",
    description: "Test", version: 1, status: i ? "en_cours" : "ouvert", assignee: "", reportedBy: "Test",
    date, createdAt: date + "T06:00:00Z", updatedAt: date + "T06:00:00Z", history: [], photoIds: [], photoId: null,
  }));
  let writes = 0;
  await page.route("**/api/hotel*", route => {
    if (route.request().method() !== "GET") writes++;
    return route.fulfill({ json: { issues, inspections: [], mode: "local", roomInspections: [], workEvents: [] } });
  });
  await page.goto("/");
  const controls = page.getByRole("group", { name: "Filtrer les interventions" });
  await controls.getByRole("button", { name: /Critiques/ }).click();
  await expect(page.getByText("Robinet", { exact: true })).toBeVisible();
  await expect(page.getByText("Volet", { exact: true })).toHaveCount(0);
  await controls.getByRole("button", { name: /En cours/ }).click();
  await expect(page.getByText("Volet", { exact: true })).toBeVisible();
  await expect(page.getByText("Robinet", { exact: true })).toHaveCount(0);
  await page.getByRole("link", { name: "Préparer un rapport" }).click();
  await page.getByRole("button", { name: "Hier", exact: true }).click();
  const previous = new Date(date + "T12:00:00Z");
  previous.setUTCDate(previous.getUTCDate() - 1);
  await expect(page.getByLabel("Date", { exact: true })).toHaveValue(previous.toISOString().slice(0, 10));
  await page.getByRole("button", { name: "Aujourd’hui", exact: true }).click();
  await expect(page.getByLabel("Date", { exact: true })).toHaveValue(date);
  await page.getByRole("combobox", { name: "Type de rapport" }).click();
  await page.getByRole("option", { name: "Bilan mensuel" }).click();
  await page.getByRole("button", { name: "Mois dernier" }).click();
  const previousMonth = new Date(date.slice(0, 7) + "-01T12:00:00Z");
  previousMonth.setUTCMonth(previousMonth.getUTCMonth() - 1);
  await expect(page.getByLabel("Mois", { exact: true })).toHaveValue(previousMonth.toISOString().slice(0, 7));
  expect(writes).toBe(0);
});

test("task filters separate pending and completed tasks and keep the full list", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/quotidien");
  await page.getByLabel("Que faut-il faire ?").fill("Préparer les clés");
  await page.getByRole("button", { name: "Ajouter", exact: true }).click();
  const task = page.getByRole("checkbox", { name: /Préparer les clés/ });
  await task.click();
  await expect(task).toBeChecked();
  const filters = page.getByRole("group", { name: "Filtrer les tâches" });
  await filters.getByRole("button", { name: /^À faire/ }).click();
  await expect(task).toHaveCount(0);
  await filters.getByRole("button", { name: /^Terminées/ }).click();
  await expect(task).toBeChecked();
  await filters.getByRole("button", { name: /^Toutes/ }).click();
  await expect(task).toBeChecked();
});

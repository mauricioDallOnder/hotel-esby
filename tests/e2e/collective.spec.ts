import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "./fixtures";
import { today } from "../../lib/domain";

const day = today();
const earlier = new Date(Date.parse(day) - 10 * 86_400_000).toISOString().slice(0, 10);

async function start(page: Page, direction = false, linkedRooms: string[] = []) {
  const role = direction ? "direction" : "employe";
  const password = direction ? "test-direction" : "test-employee";
  expect((await page.request.post("/api/session", { data: { role, password } })).ok()).toBe(true);
  const roster = await page.request.post("/api/occupancy/import", { data: {
    id: randomUUID(), date: earlier, actor: "Test", rows: [
      { room: "210", status: "occupied", guestName: "Séjour fictif A", stayUntil: day, expectedPreviousEventId: null },
      { room: "312", status: "occupied", guestName: "Séjour fictif B", stayUntil: day, expectedPreviousEventId: null },
      { room: "314", status: "available", expectedPreviousEventId: null },
      ...linkedRooms.map(room => ({ room, linkedRooms, status: "occupied", guestName: "Séjour fictif lié",
        stayUntil: day, expectedPreviousEventId: null })),
    ],
  } });
  await expect(roster).toBeOK();
  await page.goto("/vie-collective");
  await expect(page.getByRole("button", { name: "Ajouter une observation" })).toBeVisible();
  const { records } = await roster.json() as { records: { id: string; room: string }[] };
  return (room: string) => records.find(record => record.room === room)!.id;
}

test("mobile · saisie rapide, indicateurs, synthèse, suivi et copie", async ({ page, context }, testInfo) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", event => { if (event.type() === "error") errors.push(event.text()); });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize({ width: 390, height: 844 });
  await start(page);
  await page.getByRole("button", { name: "Ajouter une observation" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(/^Chambre/).fill("210");
  await expect(dialog.getByText(/Séjour depuis/)).toBeVisible();
  for (const name of ["Enfants dans les couloirs", "Nuisances sonores", "Rappel verbal", "Échange avec la famille", "À suivre"])
    await dialog.getByRole("button", { name, exact: true }).click();
  await dialog.getByLabel("Description").fill("Observation fictive pendant la ronde.");
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("vie-collective-saisie.png"), animations: "disabled" });
  await dialog.getByRole("button", { name: "Enregistrer l’observation" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Observations aujourd’hui/ })).toContainText("1");
  await page.getByRole("button", { name: /Situations à suivre/ }).click();
  const row = page.getByRole("article");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Rappel verbal · Échange avec la famille");
  await expect(row.getByRole("button", { name: "Supprimer" })).toHaveCount(0);
  await expect(row.getByRole("button", { name: "Modifier" })).toHaveCount(0);
  const search = page.getByLabel("Rechercher une chambre", { exact: true });
  await search.fill("210");
  await expect(page.getByRole("heading", { name: "Synthèse · Chambre 210" })).toBeVisible();
  await expect(page.getByText(/une observation a été enregistrée/)).toBeVisible();
  await page.getByRole("button", { name: "Copier la synthèse" }).click();
  await expect(page.getByText("Synthèse copiée avec succès.")).toBeVisible();
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toContain("chambre 210");
  expect(text).toContain("un rappel verbal");
  expect(text).not.toContain("Séjour fictif");
  await expect(page.locator("body")).toHaveJSProperty("scrollWidth", 390);
  await page.evaluate(() => window.scrollTo({top: 0, behavior: "instant"}));
  await page.screenshot({ path: testInfo.outputPath("vie-collective-synthese.png"), animations: "disabled", fullPage: true });
  await row.getByRole("button", { name: "Ajouter un suivi" }).click();
  await dialog.getByLabel(/^Détail du suivi/).fill("Retour fictif de la ronde.");
  await dialog.getByRole("button", { name: "En cours" }).click();
  await dialog.getByRole("button", { name: "Enregistrer le suivi" }).click();
  await expect(row).toContainText("Observation fictive pendant la ronde.");
  await expect(row).toContainText("Retour fictif de la ronde.");
  await expect(row).toHaveCount(1);
  await row.getByRole("button", { name: "Marquer comme résolu" }).click();
  await expect(row).toContainText("Résolu");
  await page.reload();
  await expect(page.getByRole("button", { name: /Situations résolues/ })).toContainText("1");
  await search.fill("312");
  await expect(page.getByText("Aucune observation enregistrée pour cette occupation.")).toBeVisible();
  await search.fill("314");
  await expect(page.getByText("Cette chambre est actuellement inoccupée.")).toBeVisible();
  await expect(row).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("mobile · saisir et filtrer une absence de l’hôtel sans clôturer le séjour", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await start(page);
  await page.getByLabel("Rechercher une chambre", { exact: true }).fill("210");
  await page.getByRole("button", { name: "Ajouter une observation" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Afficher tous les types" }).click();
  await expect(dialog.getByRole("button", { name: "Amélioration constatée" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Absence de l’hôtel" }).click();
  await dialog.getByRole("button", { name: "Enregistrer l’observation" }).click();
  await expect(page.getByRole("article")).toContainText("Absence de l’hôtel");
  await expect(page.getByText(/L’observation concerne une absence de l’hôtel/)).toBeVisible();
  await page.getByRole("button", { name: "Filtres", exact: true }).click();
  const type = page.getByLabel("Type d’observation", { exact: true });
  await expect(type.locator('option[value="improvement"]')).toHaveCount(0);
  await type.selectOption({ label: "Absence de l’hôtel" });
  await expect(page.getByRole("article")).toHaveCount(1);
  await type.selectOption("noise");
  await expect(page.getByRole("article")).toHaveCount(0);
});

test("direction · une absence reste visible après la clôture du séjour lié, sans suivre les nouveaux occupants", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  const previous = await start(page, true, ["212", "215"]);
  const description = "Absence fictive signalée pendant la ronde.";
  const notes = "Confirmation fictive encore attendue.";
  const active = "Observation du séjour en cours.";
  const id = randomUUID();
  const create = { type: "create", occurredAt: earlier + "T10:30", interventions: ["none"], status: "pending", origin: "staff" };
  await expect(await page.request.post("/api/collective", { data: {
    ...create, id, stayId: previous("212"), room: "212", categories: ["absence"], description,
  } })).toBeOK();
  await expect(await page.request.post("/api/collective", { data: {
    type: "follow", id, version: 1, notes, interventions: ["management"], status: "ongoing",
  } })).toBeOK();
  await expect(await page.request.post("/api/collective", { data: {
    ...create, id: randomUUID(), stayId: previous("210"), room: "210", categories: ["noise"], description: active,
  } })).toBeOK();
  await expect(await page.request.post("/api/occupancy/import", { data: {
    id: randomUUID(), date: day, actor: "Test", rows: [
      { room: "212", status: "occupied", guestName: "Autre séjour fictif", stayUntil: day, expectedPreviousEventId: previous("212") },
      { room: "215", status: "available", expectedPreviousEventId: previous("215") },
    ],
  } })).toBeOK();
  await page.reload();

  const archive = page.getByRole("button", { name: /Consulter l’archive/ });
  const ongoing = page.getByRole("button", { name: /Situations en cours/ });
  const current = page.getByText(active, { exact: true });
  await expect(archive).toBeVisible();
  await expect(current).toBeVisible();
  await expect(ongoing).toContainText("1");
  await expect(page.getByRole("button", { name: /Situations à suivre/ })).toContainText("1");
  await expect(page.locator("body")).not.toContainText(description);
  await expect(page.locator("body")).not.toContainText(notes);
  await page.screenshot({ path: testInfo.outputPath("vie-collective-archives.png"), animations: "disabled", fullPage: true });

  await page.getByRole("button", { name: /Séjours en cours/ }).click();
  await expect(archive).toHaveCount(0);
  await expect(current).toBeVisible();
  await page.getByRole("button", { name: /Séjours terminés/ }).click();
  await expect(current).toHaveCount(0);
  await expect(archive).toBeVisible();
  const period = page.getByLabel("Période", { exact: true });
  await period.selectOption("7");
  await expect(archive).toHaveCount(0);
  await period.selectOption("30");
  await expect(archive).toBeVisible();
  await page.getByRole("button", { name: /Tous les séjours/ }).click();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(current).toBeVisible();
  await expect(page.locator("body")).toHaveJSProperty("scrollWidth", 390);
  await page.screenshot({ path: testInfo.outputPath("vie-collective-archives-mobile.png"), animations: "disabled", fullPage: true });
  await archive.click();
  const dialog = page.getByRole("dialog", { name: /Archive · Chambre 212/ });
  await expect(dialog.getByRole("article")).toContainText(description);
  await expect(dialog.getByRole("article")).toContainText(notes);
  await dialog.getByRole("button", { name: "Fermer", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  const search = page.getByLabel("Rechercher une chambre", { exact: true });
  await search.fill("212");
  await expect(page.getByText("Aucune observation enregistrée pour cette occupation.")).toBeVisible();
  await expect(archive).toBeVisible();
  await expect(page.locator("body")).not.toContainText(description);
  await search.fill("215");
  await expect(page.getByText("Cette chambre est actuellement inoccupée.")).toBeVisible();
  await expect(archive).toBeVisible();
  await expect(page.getByText("Séjours précédents · Chambre 212")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Ajouter une observation" })).toHaveCount(0);

  await expect(await page.request.post("/api/session", { data: { role: "employe", password: "test-employee" } })).toBeOK();
  await page.reload();
  await expect(current).toBeVisible();
  await expect(ongoing).toContainText("0");
  await expect(archive).toHaveCount(0);
  await search.fill("212");
  await expect(page.getByText("Aucune observation enregistrée pour cette occupation.")).toBeVisible();
  await expect(archive).toHaveCount(0);
});

test("direction · les suivis restent visibles quand toutes les observations sont archivées", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  const previous = await start(page, true);
  const rooms = ["210", "312"];
  for (const room of rooms) {
    await expect(await page.request.post("/api/collective", { data: {
      type: "create", id: randomUUID(), stayId: previous(room), room, occurredAt: earlier + "T11:50",
      categories: ["absence"], origin: "staff", description: "Exemple de suivi de la réception.",
      interventions: ["other"], status: "ongoing",
    } })).toBeOK();
  }
  await expect(await page.request.post("/api/occupancy/import", { data: {
    id: randomUUID(), date: day, actor: "Test", rows: rooms.map(room => ({
      room, status: "available", expectedPreviousEventId: previous(room),
    })),
  } })).toBeOK();
  await page.reload();
  await page.getByRole("button", { name: "Activer le mode sombre", exact: true }).click();
  await page.mouse.move(0, 0);
  const articles = page.getByRole("article");
  await expect(articles).toHaveCount(2);
  await expect(page.getByRole("button", { name: /Situations en cours/ })).toContainText("2");
  await expect(page.getByRole("button", { name: /Séjours en cours/ })).toContainText("0");
  await expect(page.getByRole("button", { name: /Séjours terminés/ })).toContainText("2");
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("vie-collective-suivis.png"), animations: "disabled", fullPage: true });

  await articles.filter({ hasText: "Chambre 210" }).getByRole("button", { name: /Consulter l’archive/ }).click();
  const dialog = page.getByRole("dialog", { name: /Archive · Chambre 210/ });
  await dialog.getByRole("button", { name: "Marquer comme résolu" }).click();
  await expect(dialog.getByRole("article")).toContainText("Résolu");
  await dialog.getByRole("button", { name: "Fermer", exact: true }).click();
  await expect(page.getByRole("button", { name: /Situations en cours/ })).toContainText("1");
  await expect(page.getByRole("button", { name: /Situations résolues/ })).toContainText("1");
  await expect(articles).toHaveCount(2);
});

test("direction · un ancien script signale une vue partielle et laisse la consultation par chambre disponible", async ({ page }) => {
  await start(page, true);
  await page.route("**/api/collective", async route => {
    const request = route.request().postDataJSON();
    if (request.type === "list" && request.includeArchives) {
      await route.continue({ postData: JSON.stringify({ type: "list" }) });
    } else await route.continue();
  });
  await page.reload();
  await expect(page.getByText(/Seuls les séjours en cours sont affichés/)).toBeVisible();
  await expect(page.getByRole("button", { name: /Tous les séjours/ })).toHaveCount(0);
  await page.getByLabel("Rechercher une chambre", { exact: true }).fill("210");
  await expect(page.getByRole("button", { name: /Vérifier l’occupation et consulter/ })).toBeVisible();
});

test("direction · période, filtres, correction, fiche, rapport et suppression", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  await start(page, true);
  await page.getByLabel("Rechercher une chambre", { exact: true }).fill("210");
  const add = page.getByRole("button", { name: "Ajouter une observation" });
  await add.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel(/^Chambre/)).toHaveValue("210");
  await dialog.getByLabel(/^Date et heure/).fill(earlier + "T15:00");
  await dialog.getByRole("button", { name: "Cris et disputes" }).click();
  await dialog.getByLabel("Origine de l’observation").selectOption("staff");
  await dialog.getByRole("button", { name: "Enregistrer et ajouter une autre" }).click();
  await expect(dialog.getByText("Observation enregistrée.")).toBeVisible();
  await dialog.getByRole("button", { name: "Annuler" }).click();
  const row = page.getByRole("article");
  await expect(row).toHaveCount(1);
  await row.getByRole("button", { name: "Modifier" }).click();
  await dialog.getByLabel("Description").fill("Correction fictive des faits.");
  await dialog.getByRole("button", { name: "Enregistrer les modifications" }).click();
  await expect(row).toContainText("Correction fictive des faits.");
  const period = page.getByLabel("Période", { exact: true });
  await period.selectOption("7");
  await expect(page.getByText("Aucune observation enregistrée sur la période sélectionnée.")).toBeVisible();
  await period.selectOption("30");
  await page.getByRole("button", { name: "Filtres", exact: true }).click();
  await page.getByLabel("Étage", { exact: true }).selectOption("3");
  await expect(row).toHaveCount(0);
  await page.getByLabel("Étage", { exact: true }).selectOption("2");
  await page.getByLabel("Origine", { exact: true }).selectOption("staff");
  await expect(row).toHaveCount(1);
  await page.getByRole("button", { name: "Exporter en PDF" }).click();
  await expect(dialog.getByLabel("Période")).toHaveValue("30");
  await dialog.getByRole("button", { name: "Annuler" }).click();
  await page.goto("/occupation?chambre=210");
  await expect(page.getByText(/Dernière observation le/)).toBeVisible();
  await add.click();
  await expect(dialog.getByLabel(/^Chambre/)).toHaveValue("210");
  await dialog.getByRole("button", { name: "Annuler" }).click();
  await page.getByRole("button", { name: "Voir la synthèse", exact: true }).click();
  await expect(dialog.getByText(/un signalement d’un membre du personnel/)).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("vie-collective-fiche.png"), animations: "disabled" });
  await dialog.getByRole("button", { name: "Fermer", exact: true }).click();
  await page.getByRole("button", { name: "Voir l’historique", exact: true }).click();
  await dialog.getByRole("button", { name: "Supprimer" }).click();
  const confirm = page.getByRole("dialog", { name: "Supprimer cette observation ?" });
  await confirm.getByRole("button", { name: "Supprimer" }).click();
  await expect(page.getByText("Aucune observation enregistrée pour cette occupation.")).toBeVisible();
});

test("départ, accès aux archives et transfert vérifié vers une autre chambre", async ({ page, request }) => {
  test.setTimeout(90_000);
  const previous = await start(page, true);
  const stayId = previous("210");
  const search = page.getByLabel("Rechercher une chambre", { exact: true });
  const dialog = page.getByRole("dialog");
  await search.fill("210");
  await page.getByRole("button", { name: "Ajouter une observation" }).click();
  await dialog.getByLabel(/^Date et heure/).fill(earlier + "T19:00");
  await dialog.getByRole("button", { name: "Nuisances sonores" }).click();
  await dialog.getByRole("button", { name: "Enregistrer l’observation" }).click();
  await expect(page.getByRole("article")).toHaveCount(1);

  const move = await page.request.post("/api/occupancy/import", { data: {
    id: randomUUID(), date: day, actor: "Test", rows: [
      { room: "210", status: "occupied", guestName: "Séjour fictif C", stayUntil: day, expectedPreviousEventId: stayId },
      { room: "312", status: "occupied", guestName: "Séjour fictif A", stayUntil: day, expectedPreviousEventId: previous("312") },
    ],
  } });
  await expect(move).toBeOK();
  await page.reload();
  await search.fill("210");
  const empty = page.getByText("Aucune observation enregistrée pour cette occupation.");
  await expect(empty).toBeVisible();
  await page.getByRole("button", { name: "Ajouter une observation" }).click();
  await dialog.getByLabel(/^Date et heure/).fill(earlier + "T19:00");
  await expect(dialog.getByText(/ne correspondent pas au séjour sélectionné/)).toBeVisible();
  await dialog.getByRole("button", { name: "Annuler" }).click();
  const verify = page.getByRole("button", { name: /Vérifier l’occupation et consulter/ });
  await verify.click();
  await dialog.getByRole("button", { name: /^Du / }).click();
  await expect(dialog.getByRole("article")).toContainText("Nuisances sonores");
  await dialog.getByRole("button", { name: "Fermer" }).click();

  const archive = { type: "archive", stayId }, report = { type: "export", stayId, versions: [] };
  const create = { type: "create", id: randomUUID(), stayId, room: "210", occurredAt: earlier + "T19:05", categories: ["noise"],
    description: "", interventions: ["none"], status: "pending", origin: "direct" };
  for (const data of [archive, report, create])
    expect((await request.post("/api/collective", { data })).status()).toBe(401);
  expect((await request.post("/api/session", { data: { role: "employe", password: "test-employee" } })).ok()).toBe(true);
  for (const data of [archive, report, create])
    expect((await request.post("/api/collective", { data })).status()).toBe(403);

  // Matching labels alone must not join two stays.
  await search.fill("312");
  await expect(empty).toBeVisible();
  await verify.click();
  await dialog.getByLabel("Ancienne chambre").selectOption("210");
  await dialog.getByLabel("Occupation précédente").selectOption(stayId);
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: "Confirmer le transfert" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("article", { name: /Chambre 210/ })).toContainText("Nuisances sonores");
  await expect(page.getByRole("heading", { name: "Synthèse · Chambre 312" })).toBeVisible();
  await search.fill("210");
  await expect(empty).toBeVisible();
  await expect(page.getByRole("article")).toHaveCount(0);
});

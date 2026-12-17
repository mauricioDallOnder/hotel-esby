import { expect, test, type Page } from "./fixtures";
import { workEntrySchema, type WorkEntry, type WorkEvent } from "../../lib/rooms";
import { validateWorkEntry, validateWorkPredecessor } from "../../lib/work";
import { workReceipt as receipt } from "./helpers/receipts";

// Deliberately use another device timezone: follow-ups belong to the hotel's
// calendar day in Paris, including while a page remains open over midnight.
test.use({ timezoneId: "America/Los_Angeles" });

async function login(page: Page) {
  expect((await page.request.post("/api/session", { data: { role: "employe", password: "test-employee" } })).ok()).toBeTruthy();
}

function followup(room: string, status: WorkEntry["cafardStatus"], treatedOn: string | null): WorkEvent {
  const entry = workEntrySchema.parse({
    type: "createWorkEvent", id: crypto.randomUUID(), kind: "cafardFollowup", targetId: room, room,
    expectedRevision: 0, expectedPreviousEventId: null, date: "2025-06-04", actor: "Agent fictif", notes: "Suivi de démonstration.",
    occurredAt: "2025-06-04T09:00:00.000Z", cafardStatus: status, detectedOn: "2025-05-15",
    treatedOn, resolvedOn: status === "resolu" ? "2025-06-04" : null, product: treatedOn ? "Produit fictif" : "",
  });
  return receipt(entry);
}

function availability(room: string, roomType: string, state: "occupied" | "available" | "works"): WorkEvent {
  const entry = workEntrySchema.parse({
    type: "createWorkEvent", id: crypto.randomUUID(), kind: "roomAvailability", targetId: room, room,
    expectedRevision: 0, expectedPreviousEventId: null, date: "2025-06-07", actor: "Import", notes: "",
    occurredAt: "2025-06-07T08:00:00Z", free: state !== "occupied", vacancyReason: state === "occupied" ? undefined : state,
  });
  return { ...receipt(entry), roomType };
}

async function mockFollowups(page: Page, initial: WorkEvent[]) {
  const workEvents = [...initial];
  const submitted: WorkEntry[] = [];
  let reads = 0, freshReads = 0;
  await page.route("**/api/hotel*", async route => {
    if (route.request().method() !== "GET") return route.continue();
    reads++;
    if (new URL(route.request().url()).searchParams.get("fresh") === "1") freshReads++;
    await route.fulfill({ json: { mode: "local", issues: [], inspections: [], roomInspections: [], familyEvents: [], workEvents } });
  });
  await page.route("**/api/entries", async route => {
    if (route.request().method() !== "POST") return route.continue();
    const entry = workEntrySchema.parse(route.request().postDataJSON());
    expect(entry.kind).toBe("cafardFollowup");
    const error = validateWorkPredecessor(entry, workEvents, true) || validateWorkEntry(entry, workEvents, []);
    if (error) return route.fulfill({ status: 409, json: { error } });
    const record = receipt(entry);
    submitted.push(entry);
    workEvents.push(record);
    await route.fulfill({ json: { collection: "workEvents", record } });
  });
  return { submitted, reads: () => reads, freshReads: () => freshReads };
}

test("staff can filter every cafards state and act on seven-day treatment reminders", async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.setFixedTime(new Date("2025-06-08T10:00:00.000Z"));
  await login(page);
  const api = await mockFollowups(page, [
    followup("101", "traite", "2025-06-01"), // Due exactly today.
    followup("102", "traite", "2025-06-03"), // Not due until 10 June.
    followup("103", "resolu", "2025-05-25"),
    followup("104", "signale", "2025-05-20"), // Old treatment is historical.
    followup("105", "a_verifier", null),
    followup("106", "traite", "2025-05-30"), // Overdue.
    availability("101", "Double PMR", "occupied"), availability("102", "Double", "available"),
    availability("104", "Triple", "works"), availability("105", "Triple", "occupied"), availability("106", "Double", "available"),
  ]);
  await page.goto("/");
  await expect(page.getByText("Cafards : 2 chambres à vérifier après traitement", { exact: true })).toBeVisible();
  const dashboardLink = page.getByRole("link", { name: "Ouvrir le suivi des cafards", exact: true });
  await expect(dashboardLink).toHaveAttribute("href", "/cafards?etat=due");
  await dashboardLink.click();
  await expect(page).toHaveURL(/\/cafards\?etat=due$/);
  const filter = page.getByRole("combobox", { name: "État du suivi", exact: true });
  const search = page.getByLabel("Rechercher une chambre", { exact: true });
  const card = (room: string) => page.getByRole("article", { name: "Chambre " + room, exact: true });
  await expect(filter).toHaveValue("due");
  await expect(page.getByRole("article")).toHaveCount(2);
  await expect(page.getByRole("article").first()).toHaveAccessibleName("Chambre 106");
  await filter.selectOption("pending");
  await expect(page.getByRole("article")).toHaveCount(5);
  await expect(page.getByText("2 chambres à vérifier après traitement", { exact: true })).toBeVisible();
  await expect(card("101").getByText("Retour aujourd’hui", { exact: true })).toBeVisible();
  await expect(card("101").getByText("Vérification prévue", { exact: true })).toBeVisible();
  await expect(card("101").locator("dd").filter({ hasText: "08/06/2025" })).toHaveCount(1);
  await expect(card("102").getByText("Retour dans 2 j", { exact: true })).toBeVisible();
  await expect(card("102").locator("dd").filter({ hasText: "10/06/2025" })).toHaveCount(1);
  await expect(card("104").getByText("Vérification prévue", { exact: true })).toHaveCount(0);
  await expect(card("106").getByText("Retard de 2 j", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 980 });
  await page.mouse.move(0, 0);
  await page.screenshot({ path: test.info().outputPath("visites-cafards.png"), animations: "disabled", fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  const deadline = page.getByRole("combobox", { name: "Échéance", exact: true });
  for (const [value, room] of [["today", "101"], ["overdue", "106"], ["upcoming", "102"]]) {
    await deadline.selectOption(value);
    await expect(page.getByRole("article")).toHaveCount(1);
    await expect(card(room)).toBeVisible();
  }
  await deadline.selectOption("all");

  for (const [value, room] of [["a_verifier", "105"], ["signale", "104"], ["resolu", "103"]]) {
    await filter.selectOption(value);
    await expect(page.getByRole("article")).toHaveCount(1);
    await expect(card(room)).toBeVisible();
  }
  await expect(card("103").getByText("Vérification prévue", { exact: true })).toHaveCount(0);
  await filter.selectOption("all");
  await expect(page.getByRole("article")).toHaveCount(6);
  await filter.selectOption("traite");
  await expect(page.getByRole("article")).toHaveCount(3);
  await search.fill("102");
  await expect(page.getByRole("article")).toHaveCount(1);
  await expect(card("102")).toBeVisible();

  await page.getByRole("button", { name: "Voir les chambres à vérifier", exact: true }).click();
  await expect(filter).toHaveValue("due");
  await expect(search).toHaveValue("");
  await expect(page.getByRole("article")).toHaveCount(2);
  await expect(card("101")).toBeVisible();
  await expect(card("106")).toBeVisible();
  await expect(page.locator("body")).toHaveJSProperty("scrollWidth", 390);
  await page.screenshot({ path: test.info().outputPath("cafards-reminders-mobile.png"), fullPage: true, animations: "disabled" });

  await card("101").getByRole("button", { name: "Vérifier", exact: true }).click();
  const update = page.getByRole("dialog", { name: "Cafards · chambre 101", exact: true });
  await update.getByLabel(/^Intervenant/).fill("Lou");
  await update.getByRole("radio", { name: "À vérifier", exact: true }).click();
  await update.getByRole("radio", { name: "Produit appliqué", exact: true }).click();
  await expect(update.getByLabel(/^Date d’application du produit/)).toHaveValue("2025-06-01");
  await expect(update.getByLabel(/^Date d’application du produit/)).not.toBeEditable();
  await update.getByRole("button", { name: "Nouvelle application", exact: true }).click();
  await update.getByLabel(/^Date d’application du produit/).fill("2025-06-08");
  await update.getByLabel("Observations", { exact: true }).fill("Nouvelle application fictive.");
  await update.getByRole("button", { name: "Enregistrer le suivi", exact: true }).click();
  const confirmation = page.getByRole("dialog", { name: "Confirmer l’application", exact: true });
  await expect(confirmation).toContainText("Retour prévu le 15/06/2025");
  expect(api.submitted).toHaveLength(0);
  await confirmation.getByRole("button", { name: "Confirmer l’application", exact: true }).click();
  await expect(update).toHaveCount(0);
  await expect.poll(() => api.submitted.length).toBe(1);
  expect(api.submitted[0].treatedOn).toBe("2025-06-08");
  expect(api.submitted[0].expectedRevision).toBe(1);
  await expect(page.getByRole("article")).toHaveCount(1);
  await expect(card("101")).toHaveCount(0);
  await expect(page.getByText("1 chambre à vérifier après traitement", { exact: true })).toBeVisible();
  await filter.selectOption("traite");
  await expect(card("101").locator("dd").filter({ hasText: "15/06/2025" })).toHaveCount(1);
  await expect(card("101").getByText("Retour dans 7 j", { exact: true })).toBeVisible();

  await card("106").getByRole("button", { name: "Vérifier", exact: true }).click();
  const resolution = page.getByRole("dialog", { name: "Cafards · chambre 106", exact: true });
  await resolution.getByLabel(/^Intervenant/).fill("Sam");
  await resolution.getByRole("radiogroup", { name: "État du suivi", exact: true }).getByRole("radio", { name: "Résolu", exact: true }).click();
  await resolution.getByLabel("Observations", { exact: true }).fill("Vérification fictive terminée : aucun cafard.");
  await resolution.getByRole("button", { name: "Enregistrer le suivi", exact: true }).click();
  await expect(resolution).toHaveCount(0);
  await expect.poll(() => api.submitted.length).toBe(2);
  expect(api.submitted[1].cafardStatus).toBe("resolu");
  await expect(page.getByRole("button", { name: "Voir les chambres à vérifier", exact: true })).toHaveCount(0);
  await filter.selectOption("resolu");
  await expect(page.getByRole("article")).toHaveCount(2);
  await expect(card("106").getByText("Résolu", { exact: true })).toBeVisible();
  await expect(card("106").getByText("Vérification prévue", { exact: true })).toHaveCount(0);

  await page.reload();
  await expect(filter).toHaveValue("pending");
  await expect(page.getByRole("article")).toHaveCount(4);
  await expect(card("101").locator("dd").filter({ hasText: "15/06/2025" })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Vérifier", exact: true })).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.locator("body")).toHaveJSProperty("scrollWidth", 1280);
  await page.screenshot({ path: test.info().outputPath("cafards-reminders-desktop.png"), fullPage: true, animations: "disabled" });
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Ouvrir le suivi des cafards", exact: true })).toHaveCount(0);
});

test("the floor and recurrence filters find reopened rooms with their imported type, availability and history", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.setFixedTime(new Date("2025-06-08T10:00:00Z"));
  await login(page);
  const entries: WorkEvent[] = [];
  for (const [index, status] of (["resolu", "signale", "resolu", "signale"] as const).entries()) {
    const date = "2025-06-0" + (index + 2);
    entries.push(receipt({ ...followup("201", status, null), date, expectedRevision: index, occurredAt: date + "T12:00:00Z",
      expectedPreviousEventId: entries.at(-1)?.id ?? null, resolvedOn: status === "resolu" ? date : null }));
  }
  await mockFollowups(page, [...entries, availability("201", "Double PMR", "works"), followup("101", "a_verifier", null)]);
  await page.goto("/cafards");
  const cards = page.getByRole("article");
  await expect(cards).toHaveCount(2);
  await page.getByRole("combobox", { name: "Étage", exact: true }).selectOption("2e étage");
  await expect(cards).toHaveCount(1);
  await expect(cards).toHaveAccessibleName("Chambre 201");
  await expect(cards).toContainText("Double PMR");
  await expect(cards).toContainText("En travaux");
  await expect(cards).toContainText("Récidives fréquentes · 2");
  await expect(cards).toContainText("05/06/2025");
  await page.getByRole("button", { name: "Réinitialiser les filtres" }).click();
  await expect(cards).toHaveCount(2);
  await page.getByRole("combobox", { name: "État du suivi" }).selectOption("recurrent");
  await expect(cards).toHaveCount(1);
  await cards.getByRole("button", { name: /^Historique/ }).click();
  await expect(cards.getByRole("listitem")).toHaveCount(4);
  await expect(page.getByRole("link", { name: "Rapport", exact: true })).toHaveAttribute("href", "/relatorios?scope=cafards");
  await expect(page.locator("body")).toHaveJSProperty("scrollWidth", 390);
});

test("cancelling the first proposal cannot create a treatment, and a resolution cannot predate the last presence", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.setFixedTime(new Date("2025-06-08T10:00:00Z"));
  await login(page);
  const api = await mockFollowups(page, [followup("104", "signale", null)]);
  await page.goto("/cafards?chambre=104");
  await page.getByRole("article").getByRole("button", { name: "Mettre à jour" }).click();
  const dialog = page.getByRole("dialog", { name: "Cafards · chambre 104", exact: true });
  await dialog.getByLabel(/^Intervenant/).fill("Camille");
  await dialog.getByRole("radio", { name: "Résolu" }).click();
  await dialog.getByLabel(/^Date de résolution/).fill("2025-06-03");
  await expect(dialog.getByRole("button", { name: "Enregistrer le suivi" })).toBeDisabled();
  await dialog.getByRole("radio", { name: "Produit appliqué" }).click();
  await dialog.getByLabel(/^Produit utilisé/).fill("Essai");
  await dialog.getByRole("radio", { name: "À vérifier", exact: true }).click();
  await expect(dialog.getByLabel(/^Date d’application/)).toHaveCount(0);
  await dialog.getByRole("button", { name: "Enregistrer le suivi" }).click();
  await expect.poll(() => api.submitted.length).toBe(1);
  expect(api.submitted[0]).toMatchObject({ actor: "Camille", cafardStatus: "a_verifier", treatedOn: null, product: "" });
  await expect(page.getByRole("article")).not.toContainText("Vérification prévue");
});

test("a treatment reminder becomes due at Paris midnight without reloading the page", async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.install({ time: new Date("2025-06-07T21:00:00.000Z") });
  await login(page);
  const api = await mockFollowups(page, [followup("101", "traite", "2025-06-01")]);
  await page.goto("/cafards");
  const card = page.getByRole("article", { name: "Chambre 101", exact: true });
  await expect(card.getByText("Produit appliqué", { exact: true })).toBeVisible();
  await expect(card.locator("dd").filter({ hasText: "08/06/2025" })).toHaveCount(1);
  await page.clock.pauseAt(new Date("2025-06-07T21:59:30.000Z")); // 23:59 in Paris.
  await expect(card.getByText("Retour dans 1 j", { exact: true })).toBeVisible();
  const readsBeforeMidnight = api.reads();
  const freshReadsBeforeMidnight = api.freshReads();
  await page.clock.runFor(60_000); // 00:00:30 on 8 June in Paris; still 7 June on this device.
  await expect(card.getByText("Retour aujourd’hui", { exact: true })).toBeVisible();
  await expect(page.getByText("1 chambre à vérifier après traitement", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => new Date().getDate())).toBe(7);
  // Regular cached polling may read twice in this minute. The local day change
  // must not add a forced refresh or a write just to update the reminder.
  expect(api.reads() - readsBeforeMidnight).toBeLessThanOrEqual(2);
  expect(api.freshReads()).toBe(freshReadsBeforeMidnight);
  expect(api.submitted).toHaveLength(0);
  await page.clock.resume();
});

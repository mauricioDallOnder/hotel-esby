import { expect, test, type Page } from "./fixtures";
import { today, type Issue, type State } from "../../lib/domain";
import { cafardCases } from "../../lib/cafards";
import { roomChecks, roomGroups, rooms, type RoomInspection, type WorkEntry } from "../../lib/rooms";
import { roomReceipt, workReceipt } from "./helpers/receipts";

async function login(page: Page) {
  expect((await page.request.post("/api/session", { data: { role: "employe", password: "test-employee" } })).ok()).toBeTruthy();
}

async function state(page: Page): Promise<State> {
  return (await page.request.get("/api/hotel?fresh=1")).json();
}

test("chambre 323 · a repaired toilet and an obstructed radiator are confirmed in one mobile inspection", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });
  expect((await page.request.post("/api/session", { data: { role: "direction", password: "test-direction" } })).ok()).toBeTruthy();
  const toilet = crypto.randomUUID(), heater = crypto.randomUUID();
  for (const [id, title] of [[toilet, "Chasse d’eau cassée"], [heater, "Chauffage encombré"]]) {
    const response = await page.request.post("/api/hotel", { data: { type: "createIssue", id, date: today(), actor: "Réception",
      fields: { title, location: "Chambre 323", category: "Équipements", priority: "haute", description: title, assignee: "" } } });
    expect(response.status(), await response.text()).toBe(200);
  }
  await page.goto("/checklist");
  await page.getByRole("button", { name: "Contrôler la chambre 323", exact: true }).click();
  const dialog = page.getByRole("dialog");
  const answer = (label: string, name: string) => dialog.getByRole("radiogroup", { name: label, exact: true }).getByRole("radio", { name, exact: true }).click();
  await dialog.getByRole("button", { name: /les équipements restants sont OK/ }).click();
  await answer("État du mobilier et des équipements", "OK");
  await answer("Chauffage / radiateur", "Caché");
  await dialog.getByRole("button", { name: "Continuer · État et ménage" }).click();
  await answer("Chambre occupée", "Occupée");
  await answer("État général de la chambre", "Bon");
  await answer("Chambre encombrée d’affaires", "Non");
  await answer("Présence de cafards ou nuisibles", "Aucun");
  await answer("État de la moquette", "OK");
  await answer("Micro-ondes présent ?", "Non");
  await answer("Propreté du minibar", "Propre");
  await dialog.getByRole("button", { name: "Continuer · Résumé" }).click();
  await dialog.getByLabel(/^Inspecteur\s*\*?$/).fill("Mauricio test");
  await dialog.getByRole("combobox", { name: "Associer une réparation effectuée" }).click();
  await page.getByRole("option", { name: "État du mobilier et des équipements", exact: true }).click();
  await dialog.getByRole("combobox", { name: "Associer au problème existant · État du mobilier et des équipements" }).click();
  await page.getByRole("option", { name: /^Chasse d’eau cassée/ }).click();
  await dialog.getByLabel("Observation sur la fiche · État du mobilier et des équipements").fill("Mécanisme remis en place et testé.");
  await dialog.locator('input[type="file"][multiple]').setInputFiles({ name: "visite.png", mimeType: "image/png",
    buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII=", "base64") });
  await expect(dialog.getByAltText("Photo du contrôle 1")).toBeVisible();
  await expect(dialog.getByText("1 constat(s) lié(s) encore présent(s) · 1 résolu(s)")).toBeVisible();
  await expect(page.locator("body")).toHaveJSProperty("scrollWidth", 390);
  const sent = page.waitForResponse(r => r.url().endsWith("/api/entries") && r.request().method() === "POST");
  await dialog.getByRole("button", { name: "Enregistrer le contrôle", exact: true }).click();
  const response = await sent;
  expect(response.status(), await response.text()).toBe(200);
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("article", { name: "Chambre 323", exact: true })).toContainText("1 problème technique");
  const priorities = page.getByRole("alert", { name: "Priorités à contrôler" });
  await expect(priorities).toContainText("Chauffage encombré");
  await expect(priorities.getByRole("button", { name: "Chambre 323" })).toBeVisible();
  const after = await state(page);
  expect(after.issues).toHaveLength(2);
  expect(after.roomInspections).toHaveLength(1);
  expect(after.issues.find(issue => issue.id === toilet)?.status).toBe("resolu");
  expect(after.issues.find(issue => issue.id === heater)?.status).toBe("ouvert");
  expect(after.roomInspections![0].issueAssociations).toEqual(expect.arrayContaining([
    expect.objectContaining({ key: "damage", issueId: toilet, outcome: "resolved" }),
    expect.objectContaining({ key: "radiator_clear", issueId: heater, outcome: "present" }),
  ]));
  await page.goto("/anomalies");
  const pending = page.getByRole("article").filter({ hasText: "Chauffage encombré" });
  await pending.getByRole("button", { name: "Ouvrir le suivi" }).click();
  await dialog.getByRole("button", { name: "Historique (2)" }).click();
  await dialog.getByText(/Photos du contrôle du/).click();
  await expect(dialog.getByRole("img", { name: "Chambre 323 · photo 1 du contrôle" })).toBeVisible();
});

test("bulk OK includes smoke, minibar presence stays consistent and a new detection reuses the existing cafard follow-up", async ({ page }) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  const treatment: WorkEntry = {
    type: "createWorkEvent", id: crypto.randomUUID(), kind: "cafardFollowup", targetId: "125", room: "125",
    expectedRevision: 0, expectedPreviousEventId: null, date: today(), occurredAt: new Date().toISOString(), actor: "Test suivi existant",
    cafardStatus: "traite", detectedOn: today(), treatedOn: today(), resolvedOn: null,
    product: "Gel fictif", notes: "Traitement de test à conserver.", cafardObservationId: null,
  };
  expect((await page.request.post("/api/entries", { headers: { "X-Entry-Schema": "2" }, data: treatment })).ok()).toBeTruthy();
  const before = await state(page);
  await page.goto("/checklist");
  await page.getByRole("button", { name: "Contrôler la chambre 125", exact: true }).click();
  const dialog = page.getByRole("dialog");
  const group = (label: string) => dialog.getByRole("radiogroup", { name: label, exact: true });
  const choose = async (label: string, answer: string) => group(label).getByRole("radio", { name: answer, exact: true }).click();
  const bulk = dialog.getByRole("button", { name: "J’ai vérifié : les équipements restants sont OK", exact: true });
  await expect(dialog.getByText("Suivi des cafards déjà existant · Produit appliqué", { exact: true })).toBeVisible();
  await bulk.click();
  await expect(group("Détecteur de fumée fonctionnel").getByRole("radio", { name: "OK", exact: true })).toHaveAttribute("aria-checked", "true");
  await choose("Minibar fonctionnel", "Absent");
  await bulk.click();
  await expect(group("Minibar fonctionnel").getByRole("radio", { name: "Absent", exact: true })).toHaveAttribute("aria-checked", "true");
  await dialog.getByRole("button", { name: "Continuer · État et ménage", exact: true }).click();
  await expect(group("Minibar / réfrigérateur présent ?").getByRole("radio", { name: "Non", exact: true })).toHaveAttribute("aria-checked", "true");
  await expect(group("Propreté du minibar")).toHaveCount(0);
  await choose("Minibar / réfrigérateur présent ?", "Oui");
  // Presence alone must not assert that the appliance works.
  await expect(group("Minibar fonctionnel").getByRole("radio", { checked: true })).toHaveCount(0);
  await choose("Minibar fonctionnel", "Problème");
  await choose("Minibar / réfrigérateur présent ?", "Oui");
  await dialog.getByRole("button", { name: "1. Équipements", exact: true }).click();
  await expect(group("Minibar fonctionnel").getByRole("radio", { name: "Problème", exact: true })).toHaveAttribute("aria-checked", "true");
  await dialog.getByRole("button", { name: "Continuer · État et ménage", exact: true }).click();
  await choose("Minibar / réfrigérateur présent ?", "Non");
  await expect(group("Propreté du minibar")).toHaveCount(0);
  await choose("Chambre occupée", "Occupée");
  await choose("État général de la chambre", "Bon");
  await choose("Chambre encombrée d’affaires", "Non");
  await choose("Présence de cafards ou nuisibles", "Détectés");
  await expect(dialog.getByText("Cette détection sera ajoutée au suivi existant de cette chambre, sans créer de doublon.", { exact: true })).toBeVisible();
  await choose("État de la moquette", "OK");
  await choose("Micro-ondes présent ?", "Non");
  await dialog.getByRole("button", { name: "Continuer · Résumé", exact: true }).click();
  await dialog.getByLabel(/^Inspecteur\s*\*?$/).fill("Test minibar absent");
  await dialog.getByLabel("Observations et problèmes constatés", { exact: true }).fill("Nouvelle observation fictive dans la même chambre.");
  await expect(dialog.getByText("Cafards détectés : constat ajouté au suivi existant de cette chambre. Aucun doublon.", { exact: true })).toBeVisible();
  const saved = page.waitForResponse(response => response.url().endsWith("/api/entries") && response.request().method() === "POST");
  await dialog.getByRole("button", { name: "Enregistrer le contrôle", exact: true }).click();
  expect((await saved).ok()).toBeTruthy();
  await expect(dialog).toHaveCount(0);
  const after = await state(page);
  const inspection = after.roomInspections!.find(record => record.actor === "Test minibar absent")!;
  expect(inspection.checks.find(check => check.key === "smoke")?.result).toBe("ok");
  expect(inspection.checks.find(check => check.key === "fridge")?.result).toBe("absent");
  expect(inspection.fridgeCleaning).toBeNull();
  expect(inspection).not.toHaveProperty("fridgePresent");
  expect(after.issues.length).toBe(before.issues.length);
  expect(after.workEvents!.filter(event => event.kind === "cafardFollowup" && event.room === "125")).toHaveLength(1);
  const cases = cafardCases(after.roomInspections || [], after.workEvents || []).filter(record => record.room === "125");
  expect(cases).toHaveLength(1);
  expect(cases[0].status).toBe("traite");
  expect(cases[0].treatedOn).toBe(treatment.treatedOn);
  expect(cases[0].history.map(event => event.id)).toEqual(expect.arrayContaining([treatment.id, inspection.id]));
  const link = page.getByRole("link", { name: "Suivi cafards · chambre 125" });
  await expect(link).toHaveAttribute("href", "/cafards?chambre=125");
  await link.click();
  await expect(page.getByLabel("Rechercher une chambre", { exact: true })).toHaveValue("125");
  await expect(page.getByRole("article", { name: "Chambre 125", exact: true })).toHaveCount(1);
  await expect(page.getByRole("article").getByText("Produit appliqué", { exact: true })).toBeVisible();
  await expect(page.getByRole("article").getByText(/Cafards encore observés le/)).toBeVisible();
  await expect(page.getByRole("article").getByText("Produit : Gel fictif", { exact: true })).toBeVisible();
});

test("the dashboard keeps mixed and shared issues, and active cafard follow-ups stay accessible outside the tour", async ({ page }) => {
  await login(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const date = "2026-01-03", occurredAt = date + "T12:00:00.000Z";
  const legacy: Issue = {
    id: crypto.randomUUID(), room: "101", location: "Chambre 101", title: "Cafards près du lit", description: "Cafards détectés.",
    category: "Autre", status: "ouvert", priority: "normale", assignee: "", reportedBy: "Test", history: [],
    date, createdAt: occurredAt, updatedAt: occurredAt, version: 1, photoId: null,
  };
  const mixed: Issue = { ...legacy, id: crypto.randomUUID(), room: "102", location: "Chambre 102", title: "Cafards et fuite",
    roomFindings: [{ key: "bugs", label: "Cafards" }, { key: "leaks", label: "Fuite" }] };
  const shared: Issue = { ...legacy, id: crypto.randomUUID(), room: undefined, location: "Hall", title: "Cafards dans le hall" };
  const close = (room: string) => workReceipt({
    type: "createWorkEvent", id: crypto.randomUUID(), kind: "cafardFollowup", room, targetId: room, date, occurredAt,
    actor: "Test", notes: "", expectedRevision: 0, expectedPreviousEventId: null, cafardStatus: "resolu",
    detectedOn: "2026-01-01", treatedOn: "2026-01-02", resolvedOn: date,
  });
  const previous = close("103");
  const recurrence = workReceipt({ ...previous, id: crypto.randomUUID(), expectedRevision: 1, expectedPreviousEventId: previous.id,
    date: "2026-01-10", occurredAt: "2026-01-10T12:00:00.000Z", cafardStatus: "signale", resolvedOn: null });
  const vacant = (room: string, vacancyReason: "available" | "works") => workReceipt({
    type: "createWorkEvent", id: crypto.randomUUID(), kind: "roomAvailability", room, targetId: room,
    date, occurredAt, actor: "Test", notes: "", expectedRevision: 0, expectedPreviousEventId: null, free: true, vacancyReason,
  });
  await page.route("**/api/hotel*", route => route.fulfill({ json: {
    mode: "local", issues: [legacy, mixed, shared], inspections: [], roomInspections: [],
    workEvents: [close("101"), previous, recurrence, vacant("102", "works"), vacant("103", "available")],
  } }));
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Cafards · 2 suivis en cours" })).toHaveAttribute("href", "/cafards");
  await expect(page.getByRole("heading", { name: legacy.title })).toHaveCount(0);
  for (const issue of [mixed, shared]) await expect(page.getByRole("heading", { name: issue.title })).toBeVisible();
  await page.goto("/checklist");
  const card = (room: string) => page.getByRole("article", { name: "Chambre " + room, exact: true });
  const followup = (room: string) => card(room).getByRole("link", { name: "Suivi cafards · chambre " + room, exact: true });
  for (const [room, status] of [["102", "En travaux"], ["103", "Libre"]]) {
    await expect(card(room).getByText(status, { exact: true })).toBeVisible();
    await expect(followup(room)).toHaveText("Suivi cafards");
    await expect(followup(room)).toHaveAttribute("href", "/cafards?chambre=" + room);
    await expect(page.getByRole("button", { name: `Ouvrir la chambre ${room} dans la tournée`, exact: true })).toHaveCount(0);
  }
  await expect(card("101")).toBeVisible();
  await expect(followup("101")).toHaveCount(0);
  await page.getByLabel("Rechercher une chambre", { exact: true }).fill("103");
  await expect(card("102")).toHaveCount(0);
  await expect(followup("103")).toBeVisible();
  await card("103").getByRole("button", { name: "Contrôle manuel de la chambre 103", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Dernière détection le 10/01/2026")).toBeVisible();
  await expect(dialog.getByText("Ancien traitement du 02/01/2026")).toBeVisible();
  await expect(dialog.getByText(/Vérification après traitement/i)).toHaveCount(0);
});

test("room rotation cards keep equal dimensions on mobile and desktop and known smoke faults remain individual checks", async ({ page }, testInfo) => {
  test.setTimeout(90000);
  await login(page);
  const date = today(new Date(Date.now() - 8 * 86_400_000));
  const prior = (room: string, recordDate = date, condition: RoomInspection["condition"] = "mauvais"): RoomInspection => roomReceipt({
    type: "createRoomInspection", schemaVersion: 6, id: crypto.randomUUID(), room, date: recordDate,
    inspectedAt: `${recordDate}T08:00:00.000Z`, actor: "Test présentation", notes: "État fictif pour vérifier les cartes.",
    condition, occupied: true, cleaning: null, carpet: "ok", carpetNotes: "",
    microwave: "non", microwaveCleaning: null, fridgeCleaning: "propre", bugs: "non",
    checks: roomChecks.map(check => ({ key: check.key, result: "ok" })),
    photosData: [],
  }).record;
  const known: Issue = {
    id: crypto.randomUUID(), room: "107", title: "Détecteur de fumée en panne", description: "Détecteur déjà signalé.",
    location: "Chambre 107", category: "Équipements", status: "ouvert", priority: "normale", assignee: "Test",
    date, createdAt: `${date}T08:00:00.000Z`, updatedAt: `${date}T08:00:00.000Z`, version: 1,
    photoId: null, photoIds: [], reportedBy: "Test", history: [], roomFindings: [{ key: "smoke", label: "Détecteur de fumée fonctionnel : Problème" }],
  };
  const treatment = workReceipt({
    type: "createWorkEvent", id: crypto.randomUUID(), kind: "cafardFollowup", targetId: "107", room: "107",
    expectedRevision: 0, expectedPreviousEventId: null, date, occurredAt: `${date}T08:00:00.000Z`, actor: "Test suivi existant", notes: "Traitement fictif.",
    cafardStatus: "traite", detectedOn: date, treatedOn: date, resolvedOn: null, product: "Gel test",
  });
  const recent = today(new Date(Date.now() - 86_400_000));
  // Twenty-two unvisited rooms and four overdue rooms compete for twenty-five places.
  const unvisited = new Set<string>([
    ...roomGroups[0].rooms.slice(1, 12), ...roomGroups[1].rooms.slice(1, 8), ...roomGroups[2].rooms.slice(1, 5),
  ]);
  const followUps = ["101", "201", "302", "332"];
  const records = rooms.filter(room => !unvisited.has(room))
    .map(room => followUps.includes(room) ? prior(room) : prior(room, recent, "bon"));
  await page.route("**/api/hotel*", async route => {
    if (route.request().method() !== "GET") return route.continue();
    await route.fulfill({ json: { mode: "local", issues: [known], inspections: [], roomInspections: records, workEvents: [treatment] } });
  });
  await page.goto("/checklist");
  const tour = page.getByRole("group", { name: "Chambres de la tournée", exact: true });
  // The three overdue follow-ups stay after all first visits, even on a repeated floor.
  for (const [position, [index, count]] of [[0, 11], [1, 7], [2, 4], [0, 1], [1, 1], [2, 1]].entries()) {
    const floor = tour.getByRole("group").nth(position);
    await expect(floor).toHaveAccessibleName(roomGroups[index].label);
    const roomOnFloor = new RegExp(`^Ouvrir la chambre ${index + 1}\\d{2} dans la tournée$`);
    await expect(floor.getByRole("button", { name: roomOnFloor })).toHaveCount(count);
  }
  await expect(tour.getByRole("button", { name: "Ouvrir la chambre 332 dans la tournée", exact: true })).toHaveCount(0);
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    if (width === 390) await page.getByRole("button", { name: "Activer le mode sombre", exact: true }).click();
    const cards = tour.getByRole("button");
    await expect(cards).toHaveCount(25);
    const dimensions = await cards.evaluateAll(elements => elements.map(element => ({ width: element.getBoundingClientRect().width, height: element.getBoundingClientRect().height })));
    expect(Math.max(...dimensions.map(size => size.width)) - Math.min(...dimensions.map(size => size.width))).toBeLessThan(1);
    expect(Math.max(...dimensions.map(size => size.height)) - Math.min(...dimensions.map(size => size.height))).toBeLessThan(1);
    await expect(page.locator("body")).toHaveJSProperty("scrollWidth", width);
    await tour.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath(`checklist-uniform-${width}.png`), animations: "disabled" });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Contrôler la chambre 107", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Suivi des cafards déjà existant · Produit appliqué", { exact: true })).toBeVisible();
  await expect(dialog.getByText(/Vérification après traitement à faire depuis le/)).toBeVisible();
  await dialog.getByRole("button", { name: "J’ai vérifié : les équipements restants sont OK", exact: true }).click();
  await expect(dialog.getByRole("radiogroup", { name: "Détecteur de fumée fonctionnel", exact: true }).getByRole("radio", { checked: true })).toHaveCount(0);
  await expect(dialog.getByRole("radiogroup", { name: "Robinets fonctionnels", exact: true }).getByRole("radio", { name: "OK", exact: true })).toHaveAttribute("aria-checked", "true");
  await expect(page.locator("body")).toHaveJSProperty("scrollWidth", 390);
  await dialog.locator(".MuiDialogContent-root").evaluate(element => { element.scrollTop = 0; });
  await page.screenshot({ path: testInfo.outputPath("checklist-existing-followup-dark-mobile.png"), animations: "disabled" });
});

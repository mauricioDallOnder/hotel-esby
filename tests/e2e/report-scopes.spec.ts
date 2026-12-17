import { readFile } from "node:fs/promises";
import type { Issue } from "../../lib/domain";
import type { WorkEvent } from "../../lib/rooms";
import { expect, test, type Page } from "./fixtures";

const reportDay = "2025-10-20";
const openedAt = "2025-10-18T09:00:00.000Z";
const photo = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEklEQVR4nGP4z8DAAMIM/4EAAB/uBfsL2WiLAAAAAElFTkSuQmCC", "base64");

function issue(room: string, title: string, fields: Partial<Issue> = {}): Issue {
  const id = crypto.randomUUID();
  return {
    id, room, location: `Chambre ${room}`, title, description: title, category: "Autre",
    date: openedAt.slice(0, 10), createdAt: openedAt, updatedAt: openedAt, version: 1,
    reportedBy: "Camille", assignee: "Camille", priority: "normale", status: "ouvert",
    history: [{ at: openedAt, actor: "Camille", assignee: "Camille", priority: "normale", status: "ouvert", note: "Signalement" }],
    photoIds: [`photo-${id}`], photoId: null, ...fields,
  };
}

async function loadExamples(page: Page, path: string, additionalIssues: Issue[] = []) {
  const technical = issue("201", "Lampe en panne", { category: "Électricité" });
  const clutter = issue("202", "Chambre encombrée de valises", { problemType: "room_cluttered" });
  const pests = issue("203", "Présence de cafards");
  const repaired = issue("204", "Prise descellée");
  repaired.date = "2025-09-30";
  repaired.createdAt = repaired.date + "T14:10:00.000Z";
  repaired.history[0].at = repaired.createdAt;
  repaired.status = "resolu";
  repaired.updatedAt = reportDay + "T14:10:00.000Z";
  repaired.history.push({ ...repaired.history[0], actor: "Alex", at: repaired.updatedAt, status: "resolu", note: "Prise fixée et testée." });

  const followup: WorkEvent = {
    id: crypto.randomUUID(), type: "createWorkEvent", kind: "cafardFollowup", targetId: "203", room: "203",
    cafardStatus: "traite", date: reportDay, occurredAt: repaired.updatedAt, expectedRevision: 0,
    detectedOn: openedAt.slice(0, 10), treatedOn: reportDay, resolvedOn: null, product: "Gel", notes: "Gel appliqué.",
    actor: "Alex", version: 1, updatedAt: repaired.updatedAt, submissionHash: "test",
  };
  const resolvedCase: WorkEvent = {
    ...followup, id: crypto.randomUUID(), room: "205", targetId: "205", cafardStatus: "resolu",
    resolvedOn: reportDay, notes: "Aucun cafard observé.",
  };
  const occupancy: WorkEvent = {
    id: crypto.randomUUID(), type: "createWorkEvent", kind: "roomAvailability", targetId: "203", room: "203",
    roomType: "Double PMR", free: false, date: reportDay, occurredAt: repaired.updatedAt, expectedRevision: 0,
    actor: "Alex", notes: "", version: 1, updatedAt: repaired.updatedAt, submissionHash: "test",
  };

  const session = await page.request.post("/api/session", { data: { role: "employe", password: "test-employee" } });
  expect(session.ok()).toBeTruthy();
  await page.route("**/api/hotel*", route => route.fulfill({
    json: { issues: [technical, clutter, pests, repaired, ...additionalIssues], inspections: [], workEvents: [followup, resolvedCase, occupancy], roomInspections: [], mode: "local" },
  }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(path);
  return { technical, clutter, pests, repaired };
}

test("daily report downloads include the photos of exactly the requested issues", async ({ page }) => {
  const { technical, clutter, pests, repaired } = await loadExamples(page, "/relatorios");
  const photoRequests: string[] = [];
  await page.route("**/api/photos/**", route => {
    photoRequests.push(new URL(route.request().url()).pathname.split("/").pop()!);
    return route.fulfill({ contentType: "image/png", body: photo });
  });
  await page.getByLabel("Date", { exact: true }).fill(reportDay);
  await expect(page.getByText(technical.title, { exact: true })).toBeVisible();

  const scopes = [
    { label: "Tous les problèmes à traiter", prefix: "rapport-quotidien", issues: [technical, clutter, pests] },
    { label: "Problèmes techniques", prefix: "problemes-techniques", issues: [technical] },
    { label: "Suivi de la maintenance", prefix: "suivi-maintenance", issues: [technical, repaired] },
    { label: "Chambres encombrées", prefix: "chambres-encombrees", issues: [clutter] },
    { label: "Suivi des cafards", prefix: "suivi-cafards", issues: [] },
    { label: "Problèmes résolus", prefix: "problemes-resolus", issues: [repaired] },
    { label: "Rapport complet", prefix: "rapport-complet", issues: [technical, clutter, pests, repaired] },
  ];
  for (const scope of scopes) {
    await test.step(scope.label, async () => {
      await page.getByRole("combobox", { name: "Contenu", exact: true }).click();
      await page.getByRole("option", { name: scope.label, exact: true }).click();
      const includesResolvedCase = ["rapport-complet", "problemes-resolus", "suivi-cafards"].includes(scope.prefix);
      await expect(page.getByText(scope.prefix === "suivi-cafards" ? "Chambre 205" : "Cafards · Chambre 205", { exact: true })).toHaveCount(includesResolvedCase ? 1 : 0);
      photoRequests.length = 0;
      const downloading = page.waitForEvent("download");
      await page.getByRole("button", { name: "Télécharger le PDF", exact: true }).click();
      const download = await downloading;
      expect(download.suggestedFilename()).toBe(`${scope.prefix}-${reportDay}.pdf`);
      const document = await readFile((await download.path())!);
      expect(document.subarray(0, 5).toString()).toBe("%PDF-");
      expect([...photoRequests].sort()).toEqual(scope.issues.map(item => item.id).sort());
    });
  }
  await expect(page.locator("body")).toHaveJSProperty("scrollWidth", 390);
});

test("the maintenance report bookmark opens the as-of preview and monthly PDF", async ({ page }) => {
  const planned = issue("206", "Poignée cassée", { technician: "Sam", priority: "haute", repairBy: "2025-10-22" });
  const { repaired, clutter } = await loadExamples(page, "/relatorios?scope=maintenance", [planned]);
  await expect(page.getByRole("combobox", { name: "Contenu", exact: true })).toHaveText("Suivi de la maintenance");
  await page.getByLabel("Date", { exact: true }).fill(reportDay);
  const preview = page.getByRole("region", { name: "Aperçu du PDF" });
  await expect(preview.getByRole("article")).toHaveCount(3);
  await expect(preview).not.toContainText(/technicien|échéance|en retard|Sam/i);
  await expect(preview).toContainText("Signalé par · Camille");
  await expect(preview).toContainText("Priorités en attente · Critique 0 · Haute 1 · Normale 1");
  await expect(preview).toContainText(repaired.title);
  await expect(preview).not.toContainText(clutter.title);
  await expect(preview).not.toContainText("Cafards");
  await page.getByRole("combobox", { name: "Type de rapport", exact: true }).click();
  await page.getByRole("option", { name: "Bilan mensuel", exact: true }).click();
  await page.getByLabel("Mois", { exact: true }).fill("2025-10");
  await expect(preview).not.toContainText(/technicien|échéance|en retard|Sam/i);
  await expect(page.locator("body")).toHaveJSProperty("scrollWidth", 390);
  await page.route("**/api/photos/**", route => route.fulfill({ contentType: "image/png", body: photo }));
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Télécharger le PDF", exact: true }).click();
  expect((await downloading).suggestedFilename()).toBe("suivi-maintenance-2025-10.pdf");
});

test("the Cafards report bookmark includes resolved rooms and the monthly verification schedule by default", async ({ page }) => {
  const { technical } = await loadExamples(page, "/relatorios?scope=cafards");
  await expect(page.getByRole("combobox", { name: "Contenu", exact: true })).toHaveText("Suivi des cafards");
  await page.getByLabel("Date", { exact: true }).fill(reportDay);
  const preview = page.getByRole("region", { name: "Aperçu du PDF" });
  await expect(preview.getByRole("article")).toHaveCount(2);
  await expect(preview).toContainText("Vérification prévue le 27/10/2025");
  await expect(preview).not.toContainText(/photo/i);
  const room = preview.getByRole("article", { name: "Chambre 203" });
  await expect(room).toContainText("18/10/2025");
  await expect(room).toContainText("20/10/2025");
  await expect(room).toContainText("Gel");
  await expect(room).toContainText("Alex");
  await expect(preview).not.toContainText(technical.title);
  await page.getByRole("combobox", { name: "Type de rapport", exact: true }).click();
  await page.getByRole("option", { name: "Bilan mensuel", exact: true }).click();
  await page.getByLabel("Mois", { exact: true }).fill("2025-10");
  await expect(preview).toContainText("Vérification à faire depuis le 27/10/2025");
  await expect(preview.getByRole("article", { name: "Chambre 205" })).toContainText("Aucun cafard observé.");
  await page.getByLabel("Mois", { exact: true }).fill("2025-11");
  await expect(preview.getByRole("article", { name: "Chambre 205" })).toContainText("20/10/2025");
  await page.getByLabel("Mois", { exact: true }).fill("2025-10");
  await expect(page.locator("body")).toHaveJSProperty("scrollWidth", 390);
  await page.route("**/api/photos/**", route => route.fulfill({ contentType: "image/png", body: photo }));
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Télécharger le PDF", exact: true }).click();
  expect((await downloading).suggestedFilename()).toBe("suivi-cafards-2025-10.pdf");
});

test("Rapports filters the Cafards preview and download to unresolved rooms without changing other reports", async ({ page }, testInfo) => {
  const { technical, repaired } = await loadExamples(page, "/cafards", [issue("206", "Cafards près du lavabo")]);
  await expect(page.getByRole("heading", { name: "Suivi des cafards", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Ouvrir le menu", exact: true }).click();
  await page.getByRole("link", { name: "Rapports", exact: true }).click();
  await expect(page).toHaveURL(/\/relatorios$/);
  const select = async (label: string, value: string) => {
    await page.getByRole("combobox", { name: label, exact: true }).click();
    await page.getByRole("option", { name: value, exact: true }).click();
  };
  const status = page.getByRole("combobox", { name: "État du suivi", exact: true });
  const preview = page.getByRole("region", { name: "Aperçu du PDF" });
  const cards = preview.getByRole("article");
  await page.getByLabel("Date", { exact: true }).fill(reportDay);
  await expect(status).toHaveCount(0);
  await select("Contenu", "Suivi des cafards");
  await expect(status).toHaveText("Tous les suivis");
  await expect(cards).toHaveCount(3);
  const resolved = preview.getByRole("article", { name: "Chambre 205", exact: true });
  await expect(resolved).toContainText("Aucun cafard observé.");
  const treated = preview.getByRole("article", { name: "Chambre 203", exact: true });
  await expect(treated).not.toContainText(/Dernier signalement|Dernier traitement|Double PMR/);

  await select("État du suivi", "En cours (non résolus)");
  await expect(cards).toHaveCount(2);
  await expect(treated).toContainText("2e étage · Double PMR");
  await expect(treated).toContainText("Occupée");
  await expect(treated).toContainText(/Dernier signalement\s*18\/10\/2025/);
  await expect(treated).toContainText(/Dernier traitement\s*20\/10\/2025/);
  await expect(treated).toContainText("Gel");
  await expect(treated).toContainText(/Historique \(2\)[\s\S]*20\/10\/2025[\s\S]*Alex[\s\S]*18\/10\/2025[\s\S]*Camille/);
  const untreated = preview.getByRole("article", { name: "Chambre 206", exact: true });
  await expect(untreated).toContainText("Occupation non renseignée");
  await expect(untreated).toContainText("Historique (1)");
  await expect(untreated).toContainText(/Dernier traitement\s*Non renseigné/);
  await expect(resolved).toHaveCount(0);
  await expect(preview).not.toContainText("Suivis résolus");
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await expect(page.locator("body")).toHaveJSProperty("scrollWidth", width);
    await expect(status).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: testInfo.outputPath(`suivi-cafards-en-cours-${width}.png`), fullPage: true, animations: "disabled" });
  }
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Télécharger le PDF", exact: true }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe(`suivi-cafards-en-cours-${reportDay}.pdf`);
  const pdf = (await readFile((await download.path())!)).toString("latin1");
  expect(pdf.startsWith("%PDF-")).toBeTruthy();
  expect(pdf.match(/\/Type\s*\/Page\b/g)).toHaveLength(2);
  const widths = [...pdf.matchAll(/\/MediaBox\s*\[\s*0(?:\.0*)?\s+0(?:\.0*)?\s+([\d.]+)/g)];
  expect(widths).toHaveLength(2);
  for (const [, width] of widths) expect(Number(width)).toBeCloseTo(402, 2);

  await select("État du suivi", "Tous les suivis");
  await expect(resolved).toBeVisible();
  await expect(treated).not.toContainText(/Dernier signalement|Dernier traitement|Double PMR/);
  await expect(treated).toContainText(/18\/10\/2025[\s\S]*Camille[\s\S]*20\/10\/2025[\s\S]*Alex/);
  await select("État du suivi", "En cours (non résolus)");
  await select("Contenu", "Suivi de la maintenance");
  await expect(status).toHaveCount(0);
  await expect(cards).toHaveCount(2);
  await expect(preview).toContainText(technical.title);
  await expect(preview).toContainText(repaired.title);
  await select("Contenu", "Rapport complet");
  await expect(status).toHaveCount(0);
  await expect(preview.getByText("Cafards · Chambre 205", { exact: true })).toBeVisible();
});

test("mobile navigation separates technical problems and clutter, including after resetting filters", async ({ page }) => {
  const { technical, clutter, repaired } = await loadExamples(page, "/anomalies");
  const types = page.getByRole("group", { name: "Filtrer par type de problème", exact: true });
  const cards = page.getByRole("article");
  await expect(cards).toHaveCount(1);
  await expect(cards).toHaveAccessibleName(`${technical.location} · ${technical.title}`);
  await expect(types).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Cafards", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Ouvrir le menu" }).click();
  await page.getByRole("link", { name: "Suivi des cafards", exact: true }).click();
  await expect(page).toHaveURL(/\/cafards$/);
  await expect(cards).toHaveCount(1);
  await expect(cards).toHaveAccessibleName("Chambre 203");
  await expect(cards.getByText("Produit appliqué", { exact: true })).toBeVisible();
  await page.getByRole("combobox", { name: "État du suivi", exact: true }).selectOption("resolu");
  await expect(cards).toHaveCount(1);
  await expect(cards).toHaveAccessibleName("Chambre 205");

  await page.getByRole("button", { name: "Ouvrir le menu" }).click();
  await page.getByRole("link", { name: "Problèmes techniques", exact: true }).click();
  await page.getByRole("group", { name: "Filtrer par état" }).getByRole("button", { name: "Résolu", exact: true }).click();
  await expect(cards).toHaveCount(1);
  await expect(cards).toHaveAccessibleName(`${repaired.location} · ${repaired.title}`);
  await page.getByRole("button", { name: "Ouvrir le menu" }).click();
  await page.getByRole("link", { name: "Chambres encombrées", exact: true }).click();
  await expect(page).toHaveURL(/\/etat-general-de-chambre$/);
  await expect(page.getByRole("heading", { name: "Chambres encombrées", exact: true })).toBeVisible();
  await expect(cards).toHaveCount(1);
  await expect(cards).toHaveAccessibleName(`${clutter.location} · ${clutter.title}`);
  await page.getByRole("group", { name: "Filtrer par état" }).getByRole("button", { name: "Résolu", exact: true }).click();
  await expect(cards).toHaveCount(0);
  await page.getByRole("button", { name: "Réinitialiser les filtres", exact: true }).click();
  await expect(cards).toHaveAccessibleName(`${clutter.location} · ${clutter.title}`);
  await expect(page.locator("body")).toHaveJSProperty("scrollWidth", 390);
});

test("legacy remarks and mixed inspections appear under the relevant room condition and status", async ({ page }) => {
  const legacy = issue("207", "Chambre encombrée de bagages");
  const mixed = issue("208", "Contrôle de la chambre 208", { status: "en_cours", roomFindings: [
    { key: "room_clutter", label: "Chambre encombrée d’affaires", status: "resolu" },
    { key: "radiator_clear", label: "Radiateur encombré", status: "ouvert" },
  ] });
  await loadExamples(page, "/etat-general-de-chambre", [legacy, mixed]);
  const cards = page.getByRole("article");
  await expect(cards).toHaveCount(2);
  await expect(cards.filter({ hasText: legacy.title })).toBeVisible();
  await page.getByRole("group", { name: "Filtrer par état" }).getByRole("button", { name: "Résolu", exact: true }).click();
  await expect(cards).toHaveAccessibleName("Chambre 208 · Chambre encombrée d’affaires");
  await page.goto("/anomalies");
  const radiator = page.getByRole("article", { name: "Chambre 208 · Radiateur encombré", exact: true });
  await expect(radiator).toBeVisible();
  await expect(radiator).not.toContainText("Chambre encombrée d’affaires");
  await expect(cards.filter({ hasText: legacy.title })).toHaveCount(0);
});

test("the monthly resolved report follows the resolution month and requires a valid period", async ({ page }) => {
  const { repaired, technical } = await loadExamples(page, "/relatorios");
  await page.getByRole("combobox", { name: "Type de rapport", exact: true }).click();
  await page.getByRole("option", { name: "Bilan mensuel", exact: true }).click();
  await page.getByRole("combobox", { name: "Contenu", exact: true }).click();
  await page.getByRole("option", { name: "Problèmes résolus", exact: true }).click();
  const month = page.getByLabel("Mois", { exact: true });
  const downloadButton = page.getByRole("button", { name: "Télécharger le PDF", exact: true });
  await month.fill("");
  await expect(downloadButton).toBeDisabled();
  await month.fill("2025-10");
  await expect(page.getByText(repaired.title, { exact: true })).toBeVisible();
  await expect(page.getByText(technical.title, { exact: true })).toHaveCount(0);
  await page.route("**/api/photos/**", route => route.fulfill({ contentType: "image/png", body: photo }));
  const downloading = page.waitForEvent("download");
  await downloadButton.click();
  expect((await downloading).suggestedFilename()).toBe("problemes-resolus-2025-10.pdf");
  await month.fill("2025-11");
  await expect(page.getByText(repaired.title, { exact: true })).toHaveCount(0);
  await expect(page.getByText("Aucun problème résolu sur la période.", { exact: true })).toBeVisible();
});

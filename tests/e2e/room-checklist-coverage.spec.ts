import { expect, test, type Page } from "./fixtures";
import { today, type State } from "../../lib/domain";
import { roomChecks, type RoomEntry } from "../../lib/rooms";
import { roomReceipt, workReceipt } from "./helpers/receipts";

function obstructedRadiator(date: string): RoomEntry {
  return { type: "createRoomInspection", id: crypto.randomUUID(), schemaVersion: 6, room: "114", date,
    inspectedAt: date + "T08:00:00.000Z", actor: "Test tournée", notes: "", occupied: true,
    condition: "bon", cleaning: null, carpet: "ok", carpetNotes: "", microwave: "non",
    microwaveCleaning: null, fridgeCleaning: "propre", bugs: "non", photosData: [],
    checks: roomChecks.map(check => ({ key: check.key, result: check.key === "radiator_clear" ? "probleme" : "ok" })) };
}

async function login(page: Page) {
  expect((await page.request.post("/api/session", { data: { role: "employe", password: "test-employee" } })).ok()).toBeTruthy();
}

test("the floor filter selects all room cards for printing without changing the mobile tour", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  const inspection = obstructedRadiator(today());
  const save = await page.request.post("/api/entries", { headers: { "X-Entry-Schema": "2" }, data: inspection });
  expect(save.status(), await save.text()).toBe(200);
  await page.goto("/checklist");
  await expect(page.getByText("1 / 25", { exact: true })).toBeVisible();
  await expect(page.getByText("Couverture par étage")).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Filtrer les contrôles" })).toHaveCount(0);
  await expect(page.getByText(/Contrôle complet à prévoir ·|Visites partielles du jour ·|Faits aujourd’hui ·/)).toHaveCount(0);
  const floor = page.getByRole("region", { name: "1er étage", exact: true });
  const card = floor.getByRole("article", { name: "Chambre 114", exact: true });
  await expect(card.getByText("Fait", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Continuer la tournée · chambre 101" })).toBeVisible();
  await page.getByRole("group", { name: "Filtrer par étage" }).getByRole("button", { name: "1er étage" }).click();
  await expect(card).toBeVisible();
  await expect(floor.getByRole("article")).toHaveCount(23);
  await expect(page.getByRole("button", { name: "Toutes : 23", exact: true })).toBeVisible();
  await expect(page.locator("#room-results").getByRole("status")).toHaveText("23 chambres sur 85");
  await expect(page.getByRole("article", { name: "Chambre 201", exact: true })).toHaveCount(0);
  await expect(page.locator("body")).toHaveJSProperty("scrollWidth", 390);
  await page.getByRole("button", {name: "Imprimer le checklist (PDF)"}).click();
  const print = page.getByRole("dialog", {name: "Imprimer le checklist des chambres"});
  await expect(print.getByRole("radio", { name: "Derniers contrôles des chambres affichées (23)", exact: true })).toBeEnabled();
  await print.getByRole("radio", {name: "Feuille de tournée du jour (24)"}).check();
  const download = page.waitForEvent("download");
  await print.getByRole("button", {name: "Télécharger le PDF"}).click();
  expect((await download).suggestedFilename()).toBe(`tournee-chambres-${inspection.date}.pdf`);
  const data: State = await (await page.request.get("/api/hotel?fresh=1")).json();
  expect(data.issues.find(issue => issue.id === inspection.id)?.status).toBe("ouvert");
});

test("a works room stays outside the tour and can be inspected manually by number", async ({ page }) => {
  const day = today();
  const inspection = roomReceipt(obstructedRadiator(day));
  await login(page);
  await page.route("**/api/hotel*", route => route.fulfill({ json: {
    mode: "local", inspections: [], familyEvents: [], roomInspections: [inspection.record], issues: [inspection.issue!],
    workEvents: [workReceipt({ type: "createWorkEvent", id: crypto.randomUUID(), kind: "roomAvailability",
      targetId: "114", room: "114", expectedRevision: 0, expectedPreviousEventId: null, free: true,
      vacancyReason: "works", notes: "", actor: "Test", date: day, occurredAt: day + "T10:00:00.000Z" })],
  } }));
  await page.goto("/checklist");
  await expect(page.getByRole("button", { name: "En travaux : 1", exact: true })).toBeVisible();
  const card = page.getByRole("region", { name: "1er étage", exact: true }).getByRole("article", { name: "Chambre 114", exact: true });
  await expect(card).toContainText("Risque d’incendie");
  await expect(card.getByText("En travaux", { exact: true })).toBeVisible();
  await expect(card.getByRole("checkbox", { name: "Chambre 114 occupée" })).not.toBeChecked();
  await expect(card.getByRole("link", { name: "1 problème technique · chambre 114" })).toHaveAttribute("href", "/anomalies?chambre=114");
  await expect(page.getByText("0 / 25", { exact: true })).toBeVisible();
  await expect(page.getByRole("group", { name: "Chambres de la tournée" }).getByRole("button")).toHaveCount(25);
  await expect(page.getByRole("button", { name: "Ouvrir la chambre 114 dans la tournée" })).toHaveCount(0);
  await page.getByLabel("Rechercher une chambre", { exact: true }).fill("114");
  await expect(page.getByRole("article")).toHaveCount(1);
  await card.getByRole("button", { name: "Contrôle manuel de la chambre 114", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Chambre 114");
  await expect(dialog.getByRole("button", { name: "Reporter à demain", exact: true })).toHaveCount(0);
  await expect(dialog.getByRole("radiogroup", { name: "Chauffage / radiateur", exact: true })).toBeVisible();
});

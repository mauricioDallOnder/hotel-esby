import { expect, test, type Page } from "./fixtures";
import { today, type State } from "../../lib/domain";
import { roomChecks, type RoomEntry } from "../../lib/rooms";

async function login(page: Page) {
  expect((await page.request.post("/api/session", { data: { role: "employe", password: "test-employee" } })).ok()).toBeTruthy();
}
async function state(page: Page): Promise<State> {
  return (await page.request.get("/api/hotel?fresh=1")).json();
}
async function confirmFree(page: Page, room: string) {
  const dialog = page.getByRole("dialog", { name: `Disponibilité · chambre ${room}`, exact: true });
  await expect(dialog.getByRole("radio", { name: "Libre", exact: true })).toBeChecked();
  await dialog.getByRole("button", { name: "Enregistrer", exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

test("a free room leaves the tour but keeps its floor card, alerts and history when occupancy changes", async ({ page }) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  const inspection: RoomEntry = {
    type: "createRoomInspection", schemaVersion: 6, id: crypto.randomUUID(), room: "106", date: "2026-10-01",
    inspectedAt: "2026-10-01T09:00:00.000Z", actor: "Test historique occupation", notes: "Observation fictive à conserver.",
    condition: "mauvais", occupied: true, cleaning: null, carpet: "ok", carpetNotes: "",
    microwave: "non", microwaveCleaning: null, fridgeCleaning: "propre", bugs: "non", photosData: [],
    checks: roomChecks.map(check => ({ key: check.key, result: "ok" })),
  };
  expect((await page.request.post("/api/entries", { headers: { "X-Entry-Schema": "2" }, data: inspection })).ok()).toBeTruthy();
  const original = (await state(page)).roomInspections!.find(record => record.id === inspection.id);
  await page.goto("/checklist");
  const floor = page.getByRole("region", { name: "1er étage", exact: true });
  const card = floor.getByRole("article", { name: "Chambre 106", exact: true });
  const inspect = card.getByRole("button", { name: "Contrôler la chambre 106", exact: true });
  const manual = card.getByRole("button", { name: "Contrôle manuel de la chambre 106", exact: true });
  await expect(inspect).toBeVisible();
  await expect(card).toContainText("Contrôle complet en retard");
  await page.goto("/occupation");
  const occupied = page.getByRole("checkbox", { name: "Chambre 106 occupée", exact: true });
  await expect(occupied).toBeChecked();
  await occupied.click();
  await confirmFree(page, "106");
  await expect(occupied).not.toBeChecked();
  await expect.poll(async () => (await state(page)).workEvents?.filter(event => event.kind === "roomAvailability" && event.room === "106").map(event => event.free)).toEqual([true]);

  await page.goto("/checklist");
  await expect(manual).toBeVisible();
  await expect(inspect).toHaveCount(0);
  await expect(occupied).not.toBeChecked();
  await expect(card.getByText("Libre", { exact: true })).toBeVisible();
  await expect(card.getByText("Mauvais état", { exact: true })).toBeVisible();
  await expect(page.getByRole("article")).toHaveCount(85);
  await expect(page.getByRole("group", { name: "Filtrer les contrôles" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Hors tournée" })).toHaveCount(0);
  await expect(page.getByText(/hors tournée/i)).toHaveCount(0);
  await expect(page.getByText(/Suivis à vérifier ·|Contrôle manuel · chambres libres ou en travaux/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Ouvrir la chambre 106 dans la tournée", exact: true })).toHaveCount(0);
  await expect(page.getByText(/sur 84 chambres contrôlées en 7 j/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Toutes : 85", exact: true })).toBeVisible();
  await expect(page.getByRole("article", { name: "Chambre 107", exact: true }).getByRole("checkbox")).toHaveAttribute("aria-checked", "mixed");
  await page.getByRole("button", { name: "Libres : 1", exact: true }).click();
  await expect(page.getByRole("article")).toHaveCount(1);
  await expect(manual).toBeVisible();
  await page.getByLabel("Rechercher une chambre", { exact: true }).fill("106");
  await expect(card).toBeVisible();
  await expect(page.getByRole("button", { name: "Toutes : 1", exact: true })).toBeVisible();
  await card.getByRole("button", { name: "Historique de la chambre 106", exact: true }).click();
  await expect(page.getByRole("button", { name: /Test historique occupation/ })).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Fermer", exact: true }).click();
  await page.getByRole("button", { name: "Réinitialiser les filtres", exact: true }).click();
  await expect(page.getByRole("article")).toHaveCount(85);
  await page.getByRole("button", { name: "Imprimer le checklist (PDF)", exact: true }).click();
  await expect(page.getByRole("radio", { name: "Derniers contrôles des chambres affichées (85)", exact: true })).toBeEnabled();
  await page.getByRole("dialog").getByRole("button", { name: "Fermer", exact: true }).click();
  await page.getByRole("button", { name: "Historique de tous les contrôles", exact: true }).click();
  await expect(page.getByRole("button", { name: /Test historique occupation/ })).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Fermer", exact: true }).click();
  await expect(page.locator("body")).toHaveJSProperty("scrollWidth", 390);

  await expect(occupied).not.toBeChecked();
  await occupied.click();
  await expect(occupied).toBeChecked();
  await expect(inspect).toBeVisible();
  await expect(manual).toHaveCount(0);
  await expect.poll(async () => (await state(page)).workEvents?.filter(event => event.kind === "roomAvailability" && event.room === "106").map(event => event.free)).toEqual([true, false]);
  await page.reload();
  await expect(inspect).toBeVisible();
  await expect(card).toContainText("Contrôle complet en retard");
  await expect(page.getByText(/sur 85 chambres contrôlées en 7 j/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Toutes : 85", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Historique de la chambre 106", exact: true }).click();
  await expect(page.getByRole("button", { name: /Test historique occupation/ })).toBeVisible();
  expect((await state(page)).roomInspections!.find(record => record.id === inspection.id)).toEqual(original);
});

test("an offline free room stays usable manually while a blocked change keeps its last accepted occupation", async ({ page, context }) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  await page.goto("/checklist");
  const offlineRoom = page.getByRole("article", { name: "Chambre 107", exact: true });
  await expect(offlineRoom.getByRole("checkbox")).toHaveAttribute("aria-checked", "mixed");
  const markFree = offlineRoom.getByRole("button", { name: "Marquer libre", exact: true });
  await markFree.scrollIntoViewIfNeeded();
  await expect(markFree).toBeVisible();
  await context.setOffline(true);
  await markFree.click({ timeout: 10000 });
  await confirmFree(page, "107");
  await expect(offlineRoom.getByText("Libre", { exact: true })).toBeVisible();
  await expect(offlineRoom).toContainText("En attente d’envoi");
  await expect(offlineRoom.getByRole("checkbox")).not.toBeChecked();
  await expect(page.getByRole("button", { name: "Ouvrir la chambre 107 dans la tournée", exact: true })).toHaveCount(0);
  await expect(page.getByText(/sur 84 chambres contrôlées en 7 j/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Libres : 1", exact: true })).toBeVisible();
  await expect(page.getByRole("article")).toHaveCount(85);
  await offlineRoom.getByRole("button", { name: "Contrôle manuel de la chambre 107", exact: true }).click();
  const control = page.getByRole("dialog", { name: /^Chambre 107/ });
  await expect(control.getByRole("radiogroup", { name: "Robinets fonctionnels", exact: true })).toBeVisible();
  await expect(control.getByRole("button", { name: "Reporter à demain", exact: true })).toHaveCount(0);
  await control.getByRole("button", { name: "Fermer", exact: true }).click();
  await context.setOffline(false);
  await expect.poll(async () => (await state(page)).workEvents?.filter(event => event.kind === "roomAvailability" && event.room === "107").map(event => event.free)).toEqual([true]);

  await page.route("**/api/entries", async route => {
    const entry = route.request().postDataJSON();
    if (entry.kind === "roomAvailability" && entry.room === "108") return route.fulfill({ status: 409, json: { error: "Conflit simulé pour ce test." } });
    return route.continue();
  });
  const blockedRoom = page.getByRole("article", { name: "Chambre 108", exact: true });
  const rejected = page.waitForResponse(response => response.url().endsWith("/api/entries") && response.status() === 409);
  await blockedRoom.getByRole("button", { name: "Marquer libre", exact: true }).click();
  await confirmFree(page, "108");
  await rejected;
  await expect(blockedRoom).toBeVisible();
  await expect(blockedRoom.getByRole("checkbox")).toHaveAttribute("aria-checked", "mixed");
  await expect(blockedRoom.getByRole("button", { name: "Contrôler la chambre 108", exact: true })).toBeVisible();
  await expect(blockedRoom.getByRole("button", { name: "Vérifier la modification", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Voir tous les envois (1)", exact: true }).click();
  const pending = page.getByRole("dialog", { name: "Envois de cet appareil · 1", exact: true });
  await expect(pending).toContainText("Occupation · Ch. 108");
  await expect(pending).toContainText("Conflit simulé pour ce test.");
  await pending.getByRole("button", { name: "Fermer", exact: true }).click();
  await expect(page.getByRole("button", { name: "Libres : 1", exact: true })).toBeVisible();
  expect((await state(page)).workEvents?.filter(event => event.kind === "roomAvailability" && event.room === "108") || []).toEqual([]);

  // The E2E server is shared across tests; restore eligibility for later flows.
  const previous = (await state(page)).workEvents!.find(event => event.kind === "roomAvailability" && event.room === "107")!;
  expect((await page.request.post("/api/entries", { headers: { "X-Entry-Schema": "2" }, data: {
    type: "createWorkEvent", id: crypto.randomUUID(), kind: "roomAvailability", targetId: "107", room: "107",
    expectedRevision: 1, expectedPreviousEventId: previous.id, date: today(), actor: "Test occupation", notes: "", free: false, occurredAt: new Date().toISOString(),
  } })).ok()).toBeTruthy();
});

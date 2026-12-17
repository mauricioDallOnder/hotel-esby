import { expect, test, type Page } from "./fixtures";
import { today, type State } from "../../lib/domain";
import { roomGroups, rooms, type WorkEvent } from "../../lib/rooms";
import { workReceipt } from "./helpers/receipts";

async function login(page: Page) {
  const response = await page.request.post("/api/session", { data: { role: "employe", password: "test-employee" } });
  expect(response.ok()).toBeTruthy();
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

test("the mobile occupancy menu keeps unknown rooms separate and synchronizes the occupied checkbox with the checklist", async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  const before = await state(page);
  await page.goto("/occupation");
  await expect(page.getByRole("checkbox", { name: /^Chambre \d+ occupée$/ })).toHaveCount(85);
  const card = page.getByRole("article", { name: "Chambre 101", exact: true });
  const checkbox = card.getByRole("checkbox", { name: "Chambre 101 occupée", exact: true });
  await expect(checkbox).toHaveAttribute("aria-checked", "mixed");
  await expect(card.getByText("Occupation non renseignée", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: /^Libres :/ }).click();
  await expect(card).toHaveCount(0);
  await page.getByRole("button", { name: /^Toutes :/ }).click();
  await expect(checkbox).toHaveAttribute("aria-checked", "mixed");

  await context.setOffline(true);
  await checkbox.click();
  await expect(checkbox).toBeChecked();
  await expect(card.getByText("Occupée", { exact: true })).toBeVisible();
  await expect(card.getByText(/En attente d’envoi/)).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await context.setOffline(false);
  await expect.poll(async () => (await state(page)).workEvents?.filter(event => event.kind === "roomAvailability" && event.room === "101").map(event => event.free)).toEqual([false]);
  await page.reload();
  await expect(checkbox).toBeChecked();
  await expect(card.getByText(/^Enregistré ·/)).toBeVisible();

  await page.goto("/checklist");
  await expect(page.getByRole("checkbox", { name: "Chambre 101 occupée", exact: true })).toBeChecked();
  await page.goto("/occupation");
  await expect(checkbox).toBeChecked();
  await checkbox.click();
  await confirmFree(page, "101");
  await expect(checkbox).not.toBeChecked();
  await expect(checkbox).toHaveAttribute("data-indeterminate", "false");
  await expect.poll(async () => (await state(page)).workEvents?.filter(event => event.kind === "roomAvailability" && event.room === "101").map(event => event.free)).toEqual([false, true]);
  await page.reload();
  await expect(checkbox).not.toBeChecked();
  await expect(card.getByText("Libre", { exact: true })).toBeVisible();
  await expect(card.getByText(/^Enregistré ·/)).toBeVisible();
  await expect(page.locator("body")).toHaveJSProperty("scrollWidth", 390);
  await page.goto("/checklist");
  await expect(card.getByText("Libre", { exact: true })).toBeVisible();
  await expect(card.getByRole("button", { name: "Contrôle manuel de la chambre 101", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Ouvrir la chambre 101 dans la tournée", exact: true })).toHaveCount(0);
  await expect(page.getByRole("article", { name: "Chambre 103", exact: true })).toBeVisible();

  const after = await state(page);
  expect(after.roomInspections?.length || 0).toBe(before.roomInspections?.length || 0);
  expect(after.issues.length).toBe(before.issues.length);
});

test("an unknown room can be marked free directly without recording a temporary occupied state", async ({ page }) => {
  await login(page);
  await page.goto("/occupation");
  const card = page.getByRole("article", { name: "Chambre 110", exact: true });
  await expect(card.getByRole("checkbox")).toHaveAttribute("aria-checked", "mixed");
  await card.getByRole("button", { name: "Marquer libre", exact: true }).click();
  await confirmFree(page, "110");
  await expect.poll(async () => (await state(page)).workEvents?.filter(event => event.kind === "roomAvailability" && event.room === "110").map(event => event.free)).toEqual([true]);
  await expect(card.getByRole("checkbox")).not.toBeChecked();
  await expect(card.getByRole("checkbox")).toHaveAttribute("data-indeterminate", "false");
  await expect(card.getByText("Libre", { exact: true })).toBeVisible();
  await expect(card.getByRole("button", { name: "Marquer libre", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: /^Libres :/ }).click();
  await expect(card).toBeVisible();
  await page.getByLabel("Rechercher une chambre", { exact: true }).fill("110");
  await expect(page.getByRole("article")).toHaveCount(1);
});

test("occupancy and checklist share room filters and floor cards while the tour excludes free rooms", async ({ page }) => {
  test.setTimeout(90_000);
  await login(page);
  const availability = (room: string, free: boolean, previous?: WorkEvent): WorkEvent => workReceipt({
    type: "createWorkEvent", id: crypto.randomUUID(), kind: "roomAvailability", targetId: room, room,
    expectedRevision: previous ? previous.expectedRevision + 1 : 0, expectedPreviousEventId: previous?.id || null,
    date: today(), actor: "Test occupation", notes: "", free, occurredAt: `${today()}T08:00:00.000Z`,
  });
  const data = { mode: "local", issues: [], inspections: [], roomInspections: [], workEvents: [
    { ...availability("101", false), roomType: "Triple" }, { ...availability("102", true), roomType: "Double" },
    availability("201", false), { ...availability("202", true), roomType: "Double" }, availability("302", true),
  ] };
  await page.route("**/api/hotel*", async route => {
    if (route.request().method() !== "GET") return route.continue();
    await route.fulfill({ json: data });
  });

  for (const path of ["/occupation", "/checklist"]) {
    await page.goto(path);
    const checklist = path === "/checklist";
    const total = 85, floorTotal = 23, searchTotal = 10;
    const filters = page.getByRole("group", { name: "Filtrer par occupation", exact: true });
    const floors = page.getByRole("group", { name: "Filtrer par étage", exact: true });
    const search = page.getByLabel("Rechercher une chambre", { exact: true });
    const type = page.getByRole("combobox", { name: "Type de chambre", exact: true });
    const reset = page.getByRole("button", { name: "Réinitialiser les filtres", exact: true });
    await expect(filters.getByRole("button", { name: `Toutes : ${total}`, exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(filters.getByRole("button", { name: "Occupées : 2", exact: true })).toBeVisible();
    await expect(filters.getByRole("button", { name: "Libres : 3", exact: true })).toBeVisible();
    await expect(filters.getByRole("button", { name: "Non renseignées : 80", exact: true })).toBeVisible();
    await expect(reset).toBeDisabled();
    await expect(page.getByRole("region", { name: "Hors tournée", exact: true })).toHaveCount(0);
    await expect(page.getByRole("group", { name: "Filtrer les contrôles", exact: true })).toHaveCount(0);

    await floors.getByRole("button", { name: "1er étage", exact: true }).click();
    await expect(filters.getByRole("button", { name: `Toutes : ${floorTotal}`, exact: true })).toBeVisible();
    await search.fill("10");
    await expect(filters.getByRole("button", { name: `Toutes : ${searchTotal}`, exact: true })).toBeVisible();
    await expect(filters.getByRole("button", { name: "Occupées : 1", exact: true })).toBeVisible();
    await expect(filters.getByRole("button", { name: "Libres : 1", exact: true })).toBeVisible();
    await expect(filters.getByRole("button", { name: "Non renseignées : 8", exact: true })).toBeVisible();

    for (const [selected, room] of [["Occupées : 1", "101"], ["Libres : 1", "102"]]) {
      const option = filters.getByRole("button", { name: selected, exact: true });
      await option.click();
      await expect(option).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByRole("article")).toHaveCount(1);
      await expect(page.getByRole("article", { name: `Chambre ${room}`, exact: true })).toBeVisible();
      await expect(filters.getByRole("button", { name: `Toutes : ${searchTotal}`, exact: true })).toBeVisible();
    }
    await type.selectOption({ label: "Double" });
    await expect(filters.getByRole("button", { name: "Toutes : 1", exact: true })).toBeVisible();
    const freeCard = page.getByRole("region", { name: "1er étage", exact: true }).getByRole("article", { name: "Chambre 102", exact: true });
    await expect(freeCard.getByText("Double", { exact: true })).toBeVisible();
    if (checklist) await expect(freeCard.getByRole("button", { name: "Contrôle manuel de la chambre 102", exact: true })).toBeVisible();
    await type.selectOption({ label: "Tous les types" });
    await filters.getByRole("button", { name: "Non renseignées : 8", exact: true }).click();
    await expect(page.getByRole("article")).toHaveCount(8);
    await expect(filters.getByRole("button", { name: "Libres : 1", exact: true })).toBeVisible();

    await type.selectOption({ label: "Triple" });
    await search.fill("999");
    await expect(filters.getByRole("button", { name: "Toutes : 0", exact: true })).toBeVisible();
    await expect(filters.getByRole("button", { name: "Occupées : 0", exact: true })).toBeVisible();
    await expect(filters.getByRole("button", { name: "Libres : 0", exact: true })).toBeVisible();
    await expect(filters.getByRole("button", { name: "Non renseignées : 0", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("article")).toHaveCount(0);
    await reset.click();
    await expect(search).toHaveValue("");
    await expect(type).toHaveValue("");
    await expect(floors.getByRole("button", { name: "Tous les étages", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(filters.getByRole("button", { name: `Toutes : ${total}`, exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("article")).toHaveCount(total);
    for (const floor of roomGroups) {
      const cards = page.getByRole("region", { name: floor.label, exact: true }).getByRole("article");
      await expect(cards.getByRole("heading", { level: 3 })).toHaveText([...floor.rooms]);
    }
    if (checklist) for (const room of ["102", "202", "302"]) {
      const card = page.getByRole("article", { name: `Chambre ${room}`, exact: true });
      await expect(card.getByRole("button", { name: `Contrôle manuel de la chambre ${room}`, exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: `Ouvrir la chambre ${room} dans la tournée`, exact: true, includeHidden: true })).toHaveCount(0);
    }
    await expect(reset).toBeDisabled();
  }

  data.workEvents = [...data.workEvents, ...rooms.map(room => availability(room, true, data.workEvents.find(event => event.room === room)))];
  await page.reload();
  await expect(page.getByText("Toutes les chambres sont marquées libres. Aucune tournée à prévoir.", { exact: true })).toBeVisible();
  await expect(page.getByRole("article")).toHaveCount(85);
  await expect(page.getByRole("article").getByRole("button", { name: /^Contrôle manuel de la chambre \d+$/ })).toHaveCount(85);
  await expect(page.getByText("0 / 0", { exact: true })).toBeVisible();
  await expect(page.getByRole("progressbar", { name: "Objectif du jour", exact: true })).toHaveAttribute("aria-valuenow", "0");
  await expect(page.getByRole("button", { name: /^Continuer la tournée/ })).toHaveCount(0);
  await expect(page.getByText(/NaN/)).toHaveCount(0);
  const print = page.getByRole("button", { name: "Imprimer le checklist (PDF)", exact: true });
  const dialog = page.getByRole("dialog", { name: "Imprimer le checklist des chambres", exact: true });
  await print.click();
  await expect(dialog.getByRole("radio", { name: "Feuille de tournée du jour (0)", exact: true })).toBeDisabled();
  await expect(dialog.getByRole("radio", { name: "Derniers contrôles des chambres affichées (85)", exact: true })).toBeEnabled();
  await dialog.getByRole("button", { name: "Fermer", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByLabel("Rechercher une chambre", { exact: true }).fill("999");
  await expect(page.getByRole("article")).toHaveCount(0);
  await print.click();
  await expect(dialog.getByRole("radio", { name: "Derniers contrôles des chambres affichées (0)", exact: true })).toBeDisabled();
});

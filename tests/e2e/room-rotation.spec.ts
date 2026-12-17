import { expect, test, type Page } from "./fixtures";
import { roomChecks, rooms, type RoomInspection } from "../../lib/rooms";
import { roomReceipt } from "./helpers/receipts";

const day = "2026-11-11";

function control(room: string, date: string, condition: RoomInspection["condition"] = "bon"): RoomInspection {
  return roomReceipt({
    type: "createRoomInspection", id: crypto.randomUUID(), schemaVersion: 6, room, date,
    inspectedAt: date + "T08:00:00.000Z", actor: "Test tournée", notes: "Contrôle fictif de rotation.",
    occupied: true, condition, cleaning: null, carpet: "ok", carpetNotes: "",
    microwave: "non", microwaveCleaning: null, fridgeCleaning: "propre", bugs: "non",
    checks: roomChecks.map(check => ({ key: check.key, result: "ok" })),
    photosData: [],
  }).record;
}

async function fixture(page: Page, completed = 0, withPartial = false) {
  await page.clock.setFixedTime(new Date(day + "T12:00:00.000Z"));
  await page.setViewportSize({ width: 390, height: 844 });
  expect((await page.request.post("/api/session", { data: { role: "employe", password: "test-employee" } })).ok()).toBeTruthy();
  const data = {
    records: rooms.filter(room => room !== "101").map(room => control(room,
      room === "102" ? "2026-11-01" : room === "103" ? "2026-11-05" : room === "104" ? "2026-11-04" : "2026-11-10",
      ["103", "104"].includes(room) ? "mauvais" : "bon")),
    writes: 0,
  };
  data.records.push(...rooms.slice(rooms.length - completed).map(room => control(room, day)));
  if (withPartial) {
    const partial = control("101", day);
    partial.checks[0].result = "non_verifie";
    data.records = [...data.records.filter(item => item.room !== "302"), partial, control("302", "2026-10-28")];
  }
  await page.route("**/api/hotel*", route => route.fulfill({ json: {
    mode: "local", issues: [], inspections: [], familyEvents: [], workEvents: [], roomInspections: data.records,
  } }));
  await page.route("**/api/entries", route => {
    const receipt = roomReceipt(route.request().postDataJSON());
    data.records.push(receipt.record);
    data.writes++;
    return route.fulfill({ json: receipt });
  });
  await page.goto("/checklist");
  await expect(page.getByRole("heading", { name: "Contrôle des chambres", exact: true })).toBeVisible();
  await page.evaluate(async value => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("hotel-work", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("records");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction("records", "readwrite");
        transaction.objectStore("records").put(value, "room-rotation-preferences");
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
      });
    } finally { db.close(); }
  }, { version: 2, dailyGoal: 2, intervalDays: 1, extendedDay: day, extendedGoal: 40, deferredDay: day, deferred: [] });
  await page.reload();
  return data;
}

async function plannedRooms(page: Page) {
  return page.getByRole("group", { name: "Chambres de la tournée", exact: true }).getByRole("button")
    .evaluateAll(buttons => buttons.map(button => button.getAttribute("aria-label")!.match(/\d+/)![0]));
}

test("the checklist and dashboard ignore saved goals, extensions and intervals", async ({ page }) => {
  await fixture(page);
  await expect.poll(() => plannedRooms(page)).toEqual(["101", "102", "104"]);
  await expect(page.getByText("0 / 25", { exact: true })).toBeVisible();
  await expect(page.getByText(/25 chambres par jour .*7 jours/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Régler", exact: true })).toHaveCount(0);
  await expect(page.getByLabel("Objectif quotidien", { exact: true })).toHaveCount(0);
  await expect(page.getByLabel("Intervalle cible (jours)", { exact: true })).toHaveCount(0);
  await page.goto("/");
  await expect(page.getByText("0 / 25", { exact: true })).toBeVisible();
});

test("les reprises suivent les premiers passages, même à un autre étage", async ({ page }) => {
  const data = await fixture(page, 0, true);
  await expect.poll(() => plannedRooms(page)).toEqual(["102", "104", "302", "101"]);
  await expect(page.getByRole("button", { name: "Continuer la tournée · chambre 102" })).toBeVisible();
  await expect(page.getByRole("group", { name: "À reprendre · 1er étage" })).toContainText("101");
  const partial = page.getByRole("article", { name: "Chambre 101", exact: true });
  await expect(partial.getByText("À reprendre", { exact: true })).toBeVisible();
  await expect(partial.getByText("Reprendre", { exact: true })).toBeVisible();
  await expect(page.getByRole("article").getByText("À reprendre", { exact: true })).toHaveCount(1);
  await expect(page.getByRole("article", { name: "Chambre 302", exact: true }).getByText("Tournée", { exact: true })).toBeVisible();
  expect(data.writes).toBe(0);
});

async function completeManualVisit(page: Page, room: string, condition = "Bon") {
  await page.getByRole("button", { name: `Contrôler la chambre ${room}`, exact: true }).click();
  const dialog = page.getByRole("dialog");
  const choose = (label: string, value: string) => dialog.getByRole("radiogroup", { name: label, exact: true })
    .getByRole("radio", { name: value, exact: true }).click();
  await dialog.getByRole("button", { name: "J’ai vérifié : les équipements restants sont OK" }).click();
  await dialog.getByRole("button", { name: "Continuer · État et ménage" }).click();
  await choose("Chambre occupée", "Occupée");
  await choose("État général de la chambre", condition);
  await expect(dialog).not.toContainText(/(?:quatre|4) jours/);
  await choose("Chambre encombrée d’affaires", "Non");
  await choose("Présence de cafards ou nuisibles", "Aucun");
  await choose("État de la moquette", "OK");
  await choose("Micro-ondes présent ?", "Non");
  await choose("Propreté du minibar", "Propre");
  await dialog.getByRole("button", { name: "Continuer · Résumé" }).click();
  await dialog.getByLabel(/^Inspecteur/).fill("Test tournée");
  await expect(dialog.getByRole("button", { name: "Enregistrer le contrôle", exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: /^Enregistrer et passer à/ })).toHaveCount(0);
  await expect(dialog).not.toContainText(/(?:quatre|4) jours/);
  const saved = page.waitForResponse(response => response.url().endsWith("/api/entries") && response.request().method() === "POST");
  await dialog.getByRole("button", { name: "Enregistrer le contrôle", exact: true }).click();
  expect((await saved).ok()).toBeTruthy();
  await expect(dialog).toHaveCount(0);
}

test("un contrôle complet hors de la sélection ne propose pas de dépasser l’objectif", async ({ page }) => {
  const data = await fixture(page, 24);
  await expect.poll(() => plannedRooms(page)).toEqual(["101"]);
  await expect(page.getByText("24 / 25", { exact: true })).toBeVisible();
  await completeManualVisit(page, "102");
  await expect.poll(() => data.writes).toBe(1);
  await expect(page.getByText("25 / 25", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Continuer la tournée/ })).toHaveCount(0);
});

test("a poor room waits seven days and manual visits remain possible without extending the tour", async ({ page }) => {
  test.setTimeout(60_000);
  const data = await fixture(page, 23);
  await expect.poll(() => plannedRooms(page)).toEqual(["101", "102"]);
  const waiting = page.getByRole("article", { name: "Chambre 103", exact: true });
  await expect(waiting).toContainText("Mauvais état");
  await expect(waiting).toContainText("Prochain contrôle · 12/11/2026");
  await expect(page.getByRole("article", { name: "Chambre 104", exact: true })).toContainText("Contrôle prévu aujourd’hui");
  await expect(page.getByRole("article", { name: "Chambre 101", exact: true })).toContainText("Sans contrôle complet");
  await page.getByLabel("Rechercher une chambre", { exact: true }).fill("999");
  await page.getByRole("group", { name: "Filtrer par étage", exact: true }).getByRole("button", { name: "3e étage", exact: true }).click();
  await expect(page.getByRole("article")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Voir toutes les chambres à contrôler/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Réinitialiser les filtres", exact: true }).click();
  await expect(page.getByLabel("Rechercher une chambre", { exact: true })).toHaveValue("");
  await expect(page.getByRole("group", { name: "Filtrer par étage", exact: true }).getByRole("button", { name: "Tous les étages", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("article", { name: "Chambre 104", exact: true })).toBeVisible();
  await expect(waiting).toBeVisible();
  await expect(page.getByRole("article")).toHaveCount(rooms.length);
  await expect.poll(() => plannedRooms(page)).toEqual(["101", "102"]);

  // Other operators' confirmed full controls update coverage without a local write.
  data.records.push(control("101", day), control("102", day));
  await page.getByRole("region", { name: "État des enregistrements", exact: true }).getByRole("button", { name: "Actualiser", exact: true }).click();
  await expect(page.getByText("25 / 25", { exact: true })).toBeVisible();
  await expect(page.getByText(/Objectif du jour atteint/)).toBeVisible();
  await expect(page.getByRole("button", { name: /^Ajouter .* à la tournée/ })).toHaveCount(0);
  await expect.poll(() => plannedRooms(page)).toEqual([]);
  expect(data.writes).toBe(0);
  await completeManualVisit(page, "104", "Mauvais");
  await expect.poll(() => data.writes).toBe(1);
  expect(data.records.at(-1)?.room).toBe("104");
  await page.reload();
  await expect(page.getByText("26 / 25", { exact: true })).toBeVisible();
  await expect(page.getByRole("article", { name: "Chambre 104", exact: true })).toContainText("Prochain contrôle · 18/11/2026");
  await expect(page.getByRole("progressbar", { name: "Objectif du jour" })).toHaveAttribute("aria-valuenow", "100");
  await expect(page.locator("body")).toHaveJSProperty("scrollWidth", 390);

  // The room in poor condition reaches seven days, and today's manual visit resets its own interval.
  await page.clock.setFixedTime(new Date("2026-11-12T12:00:00.000Z"));
  await page.reload();
  await expect.poll(() => plannedRooms(page)).toEqual(["103"]);
  await expect(page.getByText("0 / 25", { exact: true })).toBeVisible();
});

test("postponing the only planned room selects the next due room and preserves the draft until tomorrow", async ({ page }) => {
  const data = await fixture(page, 24);
  await expect.poll(() => plannedRooms(page)).toEqual(["101"]);
  await page.getByRole("button", { name: "Continuer la tournée · chambre 101", exact: true }).click();
  const dialog = page.getByRole("dialog");
  const taps = dialog.getByRole("radiogroup", { name: "Robinets fonctionnels", exact: true });
  await taps.getByRole("radio", { name: "Problème", exact: true }).click();
  await dialog.getByRole("button", { name: "Reporter à demain", exact: true }).click();
  await expect(dialog).toContainText("Chambre 102");
  await dialog.getByRole("button", { name: "Fermer", exact: true }).click();
  await expect.poll(() => plannedRooms(page)).toEqual(["102"]);
  await page.reload();
  await expect.poll(() => plannedRooms(page)).toEqual(["102"]);
  await expect(page.getByRole("article", { name: "Chambre 101", exact: true })).toContainText("Reportée à demain");

  await page.clock.setFixedTime(new Date("2026-11-12T12:00:00.000Z"));
  await page.reload();
  await expect.poll(() => plannedRooms(page)).toEqual(["101", "102", "104", "103"]);
  await page.getByRole("button", { name: "Continuer la tournée · chambre 101", exact: true }).click();
  await expect(taps.getByRole("radio", { name: "Problème", exact: true })).toHaveAttribute("aria-checked", "true");
  expect(data.writes).toBe(0);
});

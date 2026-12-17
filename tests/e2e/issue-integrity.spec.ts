import { expect, test, type Page } from "./fixtures";
import { applyCommand, commandSchema, DomainError, today, type Command, type Issue, type State } from "../../lib/domain";
import { commandOperation, isCommandReplay, stampCommandReceipt } from "../../lib/commandReceipt";
import { errorResponse } from "../../lib/http";
import { freshIssueDraft, issueDraftKey, type IssueDraft } from "../../lib/issueDraft";

function issue(): Issue {
  const now = new Date().toISOString();
  return { id: crypto.randomUUID(), version: 1, title: "Robinet et éclairage", location: "Chambre 101", room: "101",
    description: "Robinet du lavabo bloqué. Éclairage du chevet en panne.", category: "Équipements", priority: "normale", status: "ouvert",
    assignee: "Agent test", reportedBy: "Agent test", date: today(), createdAt: now, updatedAt: now, photoId: null, photoIds: [], history: [],
    roomFindings: [{ key: "taps", label: "Robinet du lavabo", problemType: "tap_fault", description: "Robinet du lavabo bloqué." },
      { key: "lights", label: "Éclairage du chevet", problemType: "lighting_fault", description: "Éclairage du chevet en panne." }] };
}

async function changeDeviceRecord(page: Page, key: string, value?: IssueDraft) {
  await page.evaluate(({ key, value }) => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open("hotel-work", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("records");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction("records", "readwrite");
      const records = tx.objectStore("records");
      if (value) records.put(value, key);
      else records.delete(key);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  }), { key, value });
}

async function fixture(page: Page, original: Issue, options: { loseFirst?: boolean; draft?: IssueDraft } = {}) {
  await page.setViewportSize({ width: 390, height: 844 });
  expect((await page.request.post("/api/session", { data: { role: "direction", password: "test-direction" } })).ok()).toBeTruthy();
  const data: State & { mode: "local" } = { mode: "local", issues: [original], inspections: [], roomInspections: [], workEvents: [], familyEvents: [] };
  const commands: Command[] = [];
  let writes = 0, freshReads = 0, loseResponse = options.loseFirst;
  await page.route("**/api/hotel*", async route => {
    if (route.request().method() === "GET") {
      if (new URL(route.request().url()).searchParams.get("fresh") === "1") freshReads++;
      return route.fulfill({ json: data });
    }
    const command = commandSchema.parse(route.request().postDataJSON());
    commands.push(command);
    const operation = commandOperation(command);
    if (!isCommandReplay(data, command, operation)) {
      try {
        const change = applyCommand(data, command);
        stampCommandReceipt(change, operation);
        if (change.collection === "issues") data.issues = [...data.issues.filter(item => item.id !== change.record.id), change.record];
        writes++;
      } catch (error) {
        if (!(error instanceof DomainError)) throw error;
        const response = errorResponse(error);
        return route.fulfill({ status: response.status, json: await response.json() });
      }
    }
    if (loseResponse) { loseResponse = false; return route.abort("failed"); }
    return route.fulfill({ json: data });
  });
  await page.goto("/anomalies");
  if (options.draft) await changeDeviceRecord(page, issueDraftKey(original), options.draft);
  await page.getByRole("button", { name: "Ouvrir le suivi", exact: true }).click();
  return { data, commands, writes: () => writes, freshReads: () => freshReads, dialog: page.getByRole("dialog", { name: /^Suivi de l’anomalie/ }) };
}

test("a partial repair keeps its resolved item and completing all findings is an explicit action", async ({ page }) => {
  const initial = issue();
  initial.history = [{ at: initial.createdAt, actor: initial.reportedBy, assignee: initial.assignee, note: "Signalement",
    status: initial.status, priority: initial.priority, findingDetails: initial.roomFindings }];
  const api = await fixture(page, initial);
  await api.dialog.getByRole("radiogroup", { name: "État · Robinet du lavabo", exact: true }).getByRole("radio", { name: "Résolu", exact: true }).click();
  await expect(api.dialog.getByText("1 / 2 problème(s) restant(s)", { exact: true })).toBeVisible();
  await expect(api.dialog.getByRole("radiogroup", { name: /^État ·/ })).toHaveCount(2);
  await expect(api.dialog.getByRole("radiogroup", { name: "État de tous les problèmes", exact: true })).toHaveCount(0);
  await api.dialog.getByText("État global : En cours", { exact: true }).click();
  await expect(api.dialog.getByRole("radiogroup", { name: "État · Robinet du lavabo", exact: true }).getByRole("radio", { name: "Résolu", exact: true })).toHaveAttribute("aria-checked", "true");
  await expect(api.dialog.getByRole("radiogroup", { name: "État · Éclairage du chevet", exact: true }).getByRole("radio", { name: "À traiter", exact: true })).toHaveAttribute("aria-checked", "true");
  await api.dialog.getByLabel(/^Intervention saisie par\s*\*?$/).fill("Direction test");
  await api.dialog.getByLabel(/^Intervention ou modification effectuée\s*\*?$/).fill("Robinet réparé ; la lampe reste à remplacer.");
  await api.dialog.getByRole("button", { name: "Enregistrer le suivi", exact: true }).click();
  await expect(api.dialog).toHaveCount(0);
  expect(api.data.issues[0].status).toBe("en_cours");
  expect(api.data.issues[0].roomFindings?.map(item => item.status)).toEqual(["resolu", "ouvert"]);
  await expect(page.getByText("1 / 2 problème(s) restant(s) · 1 résolu(s)", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Ouvrir le suivi", exact: true }).click();
  await api.dialog.getByRole("button", { name: "Historique (2)" }).click();
  const historyFilter = api.dialog.getByRole("combobox", { name: "Historique par problème" });
  await historyFilter.click();
  await page.getByRole("option", { name: "Éclairage du chevet" }).click();
  await expect(api.dialog.getByText("Direction test · À traiter", { exact: true })).toHaveCount(0);
  await historyFilter.click();
  await page.getByRole("option", { name: "Robinet du lavabo" }).click();
  await expect(api.dialog.getByText("Direction test · Résolu", { exact: true })).toBeVisible();
  await api.dialog.getByRole("button", { name: "Marquer tous les problèmes résolus", exact: true }).click();
  const confirm = page.getByRole("dialog", { name: "Résoudre les problèmes restants ?" });
  await expect(confirm.getByRole("listitem")).toHaveCount(1);
  await expect(confirm.getByRole("listitem")).toContainText("Éclairage du chevet");
  await confirm.getByRole("button", { name: "Revenir au suivi" }).click();
  await expect(api.dialog.getByText("État global : En cours", { exact: true })).toBeVisible();
  await api.dialog.getByRole("button", { name: "Marquer tous les problèmes résolus", exact: true }).click();
  await confirm.getByRole("button", { name: "Confirmer la résolution" }).click();
  await expect(api.dialog.getByText("État global : Résolu", { exact: true })).toBeVisible();
  await expect(api.dialog.getByRole("button", { name: "Marquer tous les problèmes résolus", exact: true })).toBeDisabled();
  await api.dialog.getByLabel(/^Intervention saisie par\s*\*?$/).fill("Direction test");
  await api.dialog.getByLabel(/^Travaux effectués \/ résolution\s*\*?$/).fill("Ampoule remplacée et fonctionnement vérifié.");
  await api.dialog.getByRole("button", { name: "Enregistrer le suivi", exact: true }).click();
  await expect(api.dialog).toHaveCount(0);
  expect(api.data.issues[0].status).toBe("resolu");
  expect(api.data.issues[0].roomFindings?.every(item => item.status === "resolu")).toBe(true);
  expect(api.data.issues[0].history.map(event => event.status)).toEqual(["ouvert", "en_cours", "resolu"]);
});

test("one finding has one resolution control and saves the same state on the item", async ({ page }) => {
  const original = issue();
  original.roomFindings = original.roomFindings!.slice(0, 1);
  const api = await fixture(page, original);
  await expect(api.dialog.getByRole("radiogroup", { name: /^État/ })).toHaveCount(1);
  const resolution = api.dialog.getByRole("radiogroup", { name: "État de résolution", exact: true });
  await expect(resolution).toBeVisible();
  await expect(api.dialog.getByRole("button", { name: "Marquer tous les problèmes résolus", exact: true })).toHaveCount(0);
  await resolution.getByRole("radio", { name: "Résolu", exact: true }).click();
  await api.dialog.getByLabel(/^Intervention saisie par\s*\*?$/).fill("Direction test");
  await api.dialog.getByLabel(/^Travaux effectués \/ résolution\s*\*?$/).fill("Robinet réparé et vérifié.");
  await api.dialog.getByRole("button", { name: "Enregistrer le suivi", exact: true }).click();
  await expect(api.dialog).toHaveCount(0);
  expect(api.data.issues[0].status).toBe("resolu");
  expect(api.data.issues[0].roomFindings?.map(item => item.status)).toEqual(["resolu"]);
});

test("an accepted intervention with a lost response retries the frozen request after reload exactly once", async ({ page }) => {
  const original = { ...issue(), roomFindings: undefined };
  const api = await fixture(page, original, { loseFirst: true });
  await api.dialog.getByLabel(/^Intervention saisie par\s*\*?$/).fill("Direction test");
  await api.dialog.getByLabel(/^Intervention ou modification effectuée\s*\*?$/).fill("Vérification effectuée ; pièce commandée.");
  await api.dialog.getByRole("button", { name: "Enregistrer le suivi", exact: true }).click();
  await expect(api.dialog.getByRole("button", { name: "Réessayer le même envoi", exact: true })).toBeEnabled();
  await expect(api.dialog.getByLabel(/^Intervention ou modification effectuée\s*\*?$/)).toBeDisabled();
  expect(api.writes()).toBe(1);
  expect(api.commands[0].type).toBe("updateIssue");
  await page.reload();
  await page.getByRole("button", { name: "Reprendre le brouillon", exact: true }).click();
  await expect(api.dialog.getByLabel(/^Intervention ou modification effectuée\s*\*?$/)).toHaveValue("Vérification effectuée ; pièce commandée.");
  await api.dialog.getByRole("button", { name: "Réessayer le même envoi", exact: true }).click();
  await expect(api.dialog).toHaveCount(0);
  expect(api.commands).toHaveLength(2);
  expect(api.commands[1]).toEqual(api.commands[0]);
  expect(api.writes()).toBe(1);
  expect(api.data.issues[0].version).toBe(2);
  expect(api.data.issues[0].history).toHaveLength(1);
  await expect(page.getByRole("button", { name: "Reprendre le brouillon", exact: true })).toHaveCount(0);
});

function room325Issue(): Issue {
  return { ...issue(), room: "325", location: "Chambre 325", title: "Chambre 325 · Problème constaté", roomFindings: undefined };
}

test("a confirmed missing issue keeps the resolution note and photo recoverable without the active pointer", async ({ page }) => {
  const original = room325Issue();
  const other = { ...original, id: crypto.randomUUID() };
  const unchangedOther = structuredClone(other);
  const note = "Le meuble a été réparé et contrôlé.";
  const photo = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEklEQVR4nGP4z8DAAMIM/4EAAB/uBfsL2WiLAAAAAElFTkSuQmCC";
  const api = await fixture(page, original, { draft: { ...freshIssueDraft(original), photos: [photo] } });
  api.data.issues = [other];
  const readsBeforeSave = api.freshReads();
  await api.dialog.getByRole("radio", { name: "Résolu", exact: true }).click();
  await api.dialog.getByLabel(/^Intervention saisie par/).fill("Direction test");
  await api.dialog.getByLabel(/^Travaux effectués \/ résolution/).fill(note);
  const rejection = page.waitForResponse(response => response.request().method() === "PATCH" && new URL(response.url()).pathname === "/api/hotel");
  await api.dialog.getByRole("button", { name: "Enregistrer le suivi", exact: true }).click();
  const response = await rejection;
  expect(response.status()).toBe(404);
  expect(await response.json()).toMatchObject({ reason: "issue_not_found" });
  const missing = api.dialog.getByRole("alert").filter({ hasText: "Cette anomalie est absente des données actuelles." });
  await expect(missing).toBeVisible();
  expect(api.freshReads()).toBeGreaterThan(readsBeforeSave);
  await expect(api.dialog.getByRole("button", { name: "Réessayer le même envoi", exact: true })).toHaveCount(0);
  await expect(api.dialog.getByLabel("Note d’intervention conservée")).toHaveValue(note);
  await expect(api.dialog.getByRole("img", { name: "Photo du brouillon 1" })).toHaveAttribute("src", photo);
  await api.dialog.getByRole("button", { name: "Fermer", exact: true }).click();

  await changeDeviceRecord(page, "active-issue-draft");
  await page.reload();
  await page.getByRole("alert").filter({ hasText: "Intervention conservée sur cet appareil" })
    .getByRole("button", { name: "Reprendre le brouillon", exact: true }).click();
  await expect(missing).toBeVisible();
  await expect(api.dialog.getByLabel("Note d’intervention conservée")).toHaveValue(note);
  await expect(api.dialog.getByRole("img", { name: "Photo du brouillon 1" })).toHaveAttribute("src", photo);
  await api.dialog.getByRole("button", { name: "Supprimer le brouillon", exact: true }).click();
  await api.dialog.getByRole("button", { name: "Conserver le brouillon", exact: true }).click();
  await expect(api.dialog.getByLabel("Note d’intervention conservée")).toHaveValue(note);
  expect(api.commands).toHaveLength(1);
  expect(api.commands[0]).toMatchObject({ type: "updateIssue", id: original.id, status: "resolu", note });
  expect(api.writes()).toBe(0);
  expect(api.data.issues).toEqual([unchangedOther]);
});

test("restoring the exact missing issue lets the saved resolution be confirmed once", async ({ page }) => {
  const original = room325Issue();
  const other = { ...original, id: crypto.randomUUID() };
  const unchangedOther = structuredClone(other);
  const note = "Réparation vérifiée sur place.";
  const api = await fixture(page, original);
  api.data.issues = [other];
  await api.dialog.getByRole("radio", { name: "Résolu", exact: true }).click();
  await api.dialog.getByLabel(/^Intervention saisie par/).fill("Direction test");
  await api.dialog.getByLabel(/^Travaux effectués \/ résolution/).fill(note);
  await api.dialog.getByRole("button", { name: "Enregistrer le suivi", exact: true }).click();
  await expect(api.dialog.getByLabel("Note d’intervention conservée")).toHaveValue(note);
  api.data.issues.push(original);
  await api.dialog.getByRole("button", { name: "Vérifier la fiche", exact: true }).click();
  await expect(api.dialog.getByLabel(/^Travaux effectués \/ résolution/)).toHaveValue(note);
  await expect(api.dialog.getByRole("radio", { name: "Résolu", exact: true })).toHaveAttribute("aria-checked", "true");
  expect(api.writes()).toBe(0);
  await api.dialog.getByRole("button", { name: "Enregistrer le suivi", exact: true }).click();
  await expect(api.dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Reprendre le brouillon", exact: true })).toHaveCount(0);
  expect(api.writes()).toBe(1);
  expect(api.commands).toHaveLength(2);
  for (const command of api.commands) expect(command).toMatchObject({ type: "updateIssue", id: original.id, status: "resolu", note });
  expect(api.data.issues.find(item => item.id === original.id)).toMatchObject({ version: 2, status: "resolu", history: [{ note }] });
  expect(api.data.issues.find(item => item.id === other.id)).toEqual(unchangedOther);
});

test("a generic HTTP 404 keeps the exact request available for retry", async ({ page }) => {
  const original = room325Issue();
  const api = await fixture(page, original);
  const attempts: Command[] = [];
  await page.route("**/api/hotel*", route => {
    if (route.request().method() !== "PATCH") return route.fallback();
    attempts.push(route.request().postDataJSON());
    if (attempts.length === 1) return route.fulfill({ status: 404, json: { error: "Ressource indisponible." } });
    return route.fallback();
  });
  const note = "État du meuble vérifié.";
  await api.dialog.getByLabel(/^Intervention saisie par/).fill("Direction test");
  await api.dialog.getByLabel(/^Intervention ou modification effectuée/).fill(note);
  await api.dialog.getByRole("button", { name: "Enregistrer le suivi", exact: true }).click();
  await expect(api.dialog.getByRole("alert").filter({ hasText: "L’envoi reste à confirmer." })).toBeVisible();
  await expect(api.dialog.getByLabel(/^Intervention ou modification effectuée/)).toBeDisabled();
  await expect(api.dialog.getByRole("button", { name: "Supprimer le brouillon", exact: true })).toHaveCount(0);
  await api.dialog.getByRole("button", { name: "Réessayer le même envoi", exact: true }).click();
  await expect(api.dialog).toHaveCount(0);
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toEqual(attempts[0]);
  expect(api.writes()).toBe(1);
  expect(api.data.issues[0].history).toHaveLength(1);
});

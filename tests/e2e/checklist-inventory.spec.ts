import { expect, test } from "./fixtures";
import type { State } from "../../lib/domain";
import type { InventoryItem } from "../../lib/inventory";

test("the checklist creates a separate issue for each faulty appliance and each stays searchable after a move", async ({ page }) => {
  test.setTimeout(120_000);
  const session = await page.request.post("/api/session", { data: { role: "employe", password: "test-employee" } });
  expect(session.ok()).toBeTruthy();
  const items: InventoryItem[] = [];
  for (const [kind, room] of [["microwave", "101"], ["fridge", "101"], ["microwave", "reception"]]) {
    const response = await page.request.post("/api/inventory", { data: {
      action: "create", id: crypto.randomUUID(), kind, room, photoData: "data:image/jpeg;base64,/9j/2Q==", actor: "Camille",
    } });
    expect(response.status(), await response.text()).toBe(200);
    items.push((await response.json()).item);
  }
  const [microwave, fridge, reception] = items;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/checklist");
  await page.getByLabel("Rechercher une chambre", { exact: true }).fill("101");
  await page.getByRole("button", { name: "Contrôler la chambre 101", exact: true }).click();
  const dialog = page.getByRole("dialog");
  const inventory = dialog.getByRole("region", { name: "Inventaire de la chambre" });
  await expect(inventory).toContainText(microwave.number);
  await expect(inventory).toContainText(fridge.number);
  await expect(inventory).not.toContainText(reception.number);
  const answer = (label: string, value: string) => dialog.getByRole("radiogroup", { name: label, exact: true })
    .getByRole("radio", { name: value, exact: true }).click();
  await answer("Micro-ondes fonctionnel", "Problème");
  await answer("Minibar fonctionnel", "Problème");
  await dialog.getByRole("button", { name: /les équipements restants sont OK/ }).click();
  await dialog.getByRole("button", { name: "Continuer · État et ménage" }).click();
  await answer("Chambre occupée", "Occupée");
  await answer("État général de la chambre", "Bon");
  await answer("Chambre encombrée d’affaires", "Non");
  await answer("Présence de cafards ou nuisibles", "Aucun");
  await answer("État de la moquette", "OK");
  await answer("Micro-ondes présent ?", "Oui");
  await answer("Propreté du micro-ondes", "Propre");
  await answer("Propreté du minibar", "Propre");
  await dialog.getByRole("button", { name: "Continuer · Résumé" }).click();
  await dialog.getByLabel(/^Inspecteur/).fill("Camille");
  await dialog.getByRole("button", { name: "Enregistrer le contrôle", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const state = async (): Promise<State> => (await page.request.get("/api/hotel?fresh=1")).json();
  await expect.poll(async () => (await state()).issues.length).toBe(2);
  const saved = await state();
  const links = saved.roomInspections![0].issueAssociations!;
  expect(links).toHaveLength(2);
  expect(new Set(links.map(link => link.issueId)).size).toBe(2);
  for (const [key, item] of [["microwave_function", microwave], ["fridge", fridge]] as const) {
    const link = links.find(association => association.key === key);
    const issue = saved.issues.find(record => record.id === link?.issueId);
    expect(issue?.roomFindings).toEqual([expect.objectContaining({ key, inventoryItem: { id: item.id, number: item.number } })]);
  }
  const move = await page.request.post("/api/inventory", { data: {
    action: "move", id: fridge.id, operationId: crypto.randomUUID(), expectedVersion: fridge.version, room: "reception", actor: "Camille",
  } });
  expect(move.ok()).toBeTruthy();
  await page.goto("/anomalies");
  const card = page.getByRole("article");
  for (const [item, other] of [[microwave, fridge], [fridge, microwave]]) {
    await page.getByLabel("Rechercher une anomalie").fill(item.number);
    await expect(card).toHaveCount(1);
    await expect(card).toContainText("Chambre 101");
    await expect(card.getByRole("link", { name: item.number, exact: true })).toHaveAttribute("href", "/inventaire/" + item.id);
    await expect(card).not.toContainText(other.number);
    await expect(card).not.toContainText(reception.number);
    await card.getByRole("button", { name: "Consulter" }).click();
    await expect(dialog.getByRole("link", { name: item.number, exact: true })).toBeVisible();
    await expect(dialog).not.toContainText(other.number);
    await dialog.getByRole("button", { name: "Fermer", exact: true }).click();
    await expect(dialog).toHaveCount(0);
  }
});

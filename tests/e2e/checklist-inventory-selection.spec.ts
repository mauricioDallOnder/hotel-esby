import { expect, test } from "./fixtures";
import type { InventoryItem } from "../../lib/inventory";

test("an ambiguous appliance is selected from its label and its draft survives a later move and an offline reopen", async ({ page }) => {
  test.setTimeout(120_000);
  expect((await page.request.post("/api/session", { data: { role: "employe", password: "test-employee" } })).ok()).toBeTruthy();
  const items: InventoryItem[] = [];
  for (let i = 0; i < 2; i++) {
    const create = await page.request.post("/api/inventory", { data: {
      action: "create", id: crypto.randomUUID(), kind: "microwave", room: "101",
      actor: "Camille", photoData: "data:image/jpeg;base64,/9j/2Q==",
    } });
    expect(create.status(), await create.text()).toBe(200);
    items.push((await create.json()).item);
  }
  const [first, second] = items;
  await page.goto("/checklist");
  await page.getByLabel("Rechercher une chambre", { exact: true }).fill("101");
  const open = page.getByRole("button", { name: "Contrôler la chambre 101", exact: true });
  await open.click();
  const dialog = page.getByRole("dialog");
  const choose = dialog.getByLabel("Micro-ondes contrôlé");
  const fault = dialog.getByRole("radiogroup", { name: "Micro-ondes fonctionnel" }).getByRole("radio", { name: "Problème" });
  await expect(choose).toHaveValue("");
  await choose.selectOption(first.id);
  await fault.click();
  await choose.selectOption(second.id);
  await expect(fault).toHaveAttribute("aria-checked", "false");
  await fault.click();
  await dialog.getByRole("button", { name: "Fermer", exact: true }).click();
  const move = await page.request.post("/api/inventory", { data: {
    action: "move", id: second.id, operationId: crypto.randomUUID(), expectedVersion: second.version, room: "reception", actor: "Jean",
  } });
  expect(move.status(), await move.text()).toBe(200);
  await page.route("**/api/inventory", route => route.abort("internetdisconnected"));
  await open.click();
  await expect(choose).toHaveValue(second.id);
  await expect(fault).toHaveAttribute("aria-checked", "true");
  await dialog.getByRole("button", { name: "3. Résumé", exact: true }).click();
  await expect(dialog).toContainText(`Micro-ondes en panne · ${second.number}`);
  await expect(dialog).not.toContainText(first.number);
});

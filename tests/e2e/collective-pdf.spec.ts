import { readFile } from "node:fs/promises";
import { expect, test } from "./fixtures";
import { displayDate, today } from "../../lib/domain";
import { type CollectiveData, parisNow } from "../../lib/collective";

test("le rapport individuel conserve les filtres et partage uniquement le PDF prévisualisé", async ({ page }) => {
  test.setTimeout(90_000);
  const post = async (path: string, data: object) => {
    const response = await page.request.post(path, { data });
    expect(response.ok()).toBeTruthy();
    return response.json();
  };
  await post("/api/session", { role: "employe", password: "test-employee" });
  const room = "305";
  const now = parisNow(), date = now.slice(0, 10);
  await post("/api/occupancy/import", {
    id: crypto.randomUUID(), date, actor: "Test", rows: [
      { room, status: "occupied", guestName: "Séjour fictif", stayUntil: date, expectedPreviousEventId: null },
    ],
  });
  const data: CollectiveData = await post("/api/collective", { type: "list" });
  const stay = data.stays.find(s => s.rooms.includes(room));
  expect(stay).toBeTruthy();
  await post("/api/collective", {
    type: "create", id: crypto.randomUUID(), room, stayId: stay!.id, occurredAt: parisNow(), categories: ["noise"],
    description: "Simulation de ronde", origin: "direct", interventions: ["verbal"], status: "pending",
  });

  // Simulate only the OS share sheet. The file, authorization, roster and observation use the real app.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "canShare", { value: ({ files }: ShareData) =>
      files?.length === 1 && files[0].type === "application/pdf" });
    Object.defineProperty(navigator, "share", { value: async ({ files }: ShareData) => {
      const file = files![0];
      const bytes = [...new Uint8Array(await file.arrayBuffer())];
      Object.assign(window, { sharedPdf: { name: file.name, bytes } });
    } });
  });
  await page.goto("/vie-collective");
  await page.getByLabel("Rechercher une chambre", { exact: true }).fill(room);
  const exportButton = page.getByRole("button", { name: "Exporter en PDF", exact: true });
  await expect(exportButton).toBeVisible();
  await page.getByRole("combobox", { name: "Période", exact: true }).selectOption("7");
  await exportButton.click();
  const dialog = page.getByRole("dialog", { name: /Exporter en PDF/ });
  await expect(dialog.getByRole("combobox", { name: "Période" })).toHaveValue("7");
  await expect(dialog.getByRole("radio", { name: "Synthèse et historique complet" })).toBeChecked();
  const preview = dialog.getByRole("link", { name: "Aperçu" });
  const download = dialog.getByRole("link", { name: "Télécharger le PDF" });
  await expect(preview).toHaveAttribute("href", /^blob:/);
  await expect(preview).toHaveAttribute("target", "_blank");
  const url = await preview.getAttribute("href");
  await expect(download).toHaveAttribute("href", url!);
  const expected = await preview.evaluate(async a => [...new Uint8Array(await (await fetch((a as HTMLAnchorElement).href)).arrayBuffer())]);
  expect(Buffer.from(expected.slice(0, 5)).toString()).toBe("%PDF-");
  const [file] = await Promise.all([page.waitForEvent("download"), download.click()]);
  expect(file.suggestedFilename()).toBe("Suivi_vie_collective_Chambre_" + room + "_" + displayDate(today()).replaceAll("/", "-") + ".pdf");
  expect((await readFile(await file.path())).equals(Buffer.from(expected))).toBe(true);

  await page.setViewportSize({ width: 390, height: 844 });
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  const shared = () => page.evaluate(() => (window as Window & { sharedPdf?: { name: string; bytes: number[] } }).sharedPdf);
  expect(await shared()).toBeUndefined();
  await dialog.getByRole("button", { name: "Partager le PDF" }).click();
  await expect.poll(async () => (await shared())?.name).toBe(file.suggestedFilename());
  expect(Buffer.from((await shared())!.bytes).equals(Buffer.from(expected))).toBe(true);
  await dialog.getByRole("radio", { name: "Historique uniquement" }).check();
  await expect(preview).toHaveAttribute("href", /^blob:/);
  expect(await preview.getAttribute("href")).not.toBe(url);
  await dialog.getByRole("button", { name: "Annuler" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Période", exact: true })).toHaveValue("7");
});

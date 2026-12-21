import { expect, test } from "./fixtures";
import { today, type Issue } from "../../lib/domain";
import { roomChecks, type RoomEntry } from "../../lib/rooms";

test("one room shares a gallery across reports while repairs remain independent", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  expect((await page.request.post("/api/session", { data: { role: "direction", password: "test-direction" } })).ok()).toBeTruthy();
  const [shared, followUp] = await page.evaluate(() => [12, 24].map(size => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    return canvas.toDataURL("image/jpeg");
  }));
  const readIssues = async (): Promise<Issue[]> => (await (await page.request.get("/api/hotel?fresh=1")).json()).issues;
  async function visit(photo: string, light?: Issue) {
    const problemDetails: RoomEntry["problemDetails"] = [{ key: "lights", problemType: "lighting_fault" }];
    if (!light) problemDetails.push({ key: "leaks", problemType: "water_leak" });
    const data: RoomEntry = {
      type: "createRoomInspection", schemaVersion: 9, room: "204", id: crypto.randomUUID(), date: today(),
      actor: "Réception test", condition: "bon", occupied: true, microwave: "non", microwaveCleaning: null,
      fridgeCleaning: "propre", bugs: "non", photosData: [photo], carpet: "ok", carpetNotes: "", notes: "",
      problemDetails,
      checks: roomChecks.map(({ key }) => ({ key, result: problemDetails.some(item => item.key === key) ? "probleme" : "ok" })),
      issueLinks: light ? [{ key: "lights", issueId: light.id, findingKey: "lights", expectedVersion: light.version, outcome: "present" }] : [],
    };
    const response = await page.request.post("/api/entries", { data });
    expect(response.status(), await response.text()).toBe(200);
  }
  await visit(shared);
  const initial = await readIssues();
  expect(initial).toHaveLength(2);
  const leak = initial.find(issue => issue.problemType === "water_leak")!;
  const light = initial.find(issue => issue.problemType === "lighting_fault")!;
  expect(leak.id).not.toBe(light.id);
  expect(leak.photoIds).toEqual(light.photoIds);
  await visit(followUp, light);
  const unchanged = (await readIssues()).find(issue => issue.id === light.id)!;

  await page.goto("/anomalies");
  const room = page.getByRole("article");
  await expect(room).toHaveCount(1);
  await expect(room).toHaveAccessibleName(/Chambre 204/);
  const open = (issue: Issue) => room.getByRole("group", { name: issue.title, exact: true })
    .getByRole("button", { name: "Ouvrir le suivi", exact: true });
  await expect(open(leak)).toBeVisible();
  await expect(open(light)).toBeVisible();
  await expect(page.locator("body")).toHaveJSProperty("scrollWidth", 390);
  await room.screenshot({ path: testInfo.outputPath("problemes-chambre-390.png"), animations: "disabled" });

  const photos = room.getByRole("button", { name: /^Voir les photos/ });
  await expect(photos).toHaveCount(1);
  await expect(photos).toHaveAccessibleName("Voir les photos (2)");
  await photos.click();
  const enlarge = room.getByRole("button", { name: /^Agrandir/ });
  await expect(enlarge).toHaveCount(2);
  await enlarge.first().scrollIntoViewIfNeeded();
  await enlarge.first().click();
  const gallery = page.getByRole("dialog");
  await expect(gallery.getByText("Photo 1 sur 2")).toBeVisible();
  const width = () => gallery.getByRole("img").evaluate(image => (image as HTMLImageElement).naturalWidth);
  await expect.poll(width).toBeGreaterThan(0);
  const first = await width();
  await gallery.getByRole("button", { name: "Photo suivante" }).click();
  await expect.poll(async () => [first, await width()].sort((a, b) => a - b)).toEqual([12, 24]);
  await gallery.getByRole("button", { name: "Fermer", exact: true }).click();
  await expect(gallery).toHaveCount(0);

  await open(leak).click();
  const dialog = page.getByRole("dialog", { name: /^Suivi de l’anomalie/ });
  await dialog.getByRole("radio", { name: "Résolu", exact: true }).click();
  await dialog.getByLabel(/^Intervention saisie par/).fill("Direction test");
  await dialog.getByLabel(/^Travaux effectués \/ résolution/).fill("Fuite réparée et vérifiée.");
  await dialog.getByRole("button", { name: "Enregistrer le suivi", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const saved = await readIssues();
  expect(saved).toHaveLength(2);
  expect(saved.find(issue => issue.id === leak.id)).toMatchObject({ status: "resolu", version: leak.version + 1 });
  expect(saved.find(issue => issue.id === light.id)).toEqual(unchanged);
  await page.reload();
  await expect(room).toContainText(light.title);
  await expect(room).not.toContainText(leak.title);
  await expect(photos).toHaveAccessibleName("Voir les photos (2)");
  await page.getByRole("group", { name: "Filtrer par état" }).getByRole("button", { name: "Résolu", exact: true }).click();
  await expect(room).toContainText(leak.title);
  await expect(room).not.toContainText(light.title);
  await expect(photos).toHaveAccessibleName("Voir les photos (1)");
});

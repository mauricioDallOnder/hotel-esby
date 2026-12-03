import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { inflateSync } from "node:zlib";
import { createId, today } from "../lib/domain";
import { parseEntry, roomChecks, roomEntrySchema, type RoomEntry, type RoomInspection, type WorkEntry } from "../lib/rooms";
import { buildFreeRoomsReport, freeRoomRecords, freeRoomRows } from "../lib/roomPdfExport";
import { execute, executeEntry, readState } from "../lib/storage";

const entry = (): RoomEntry => ({ type: "createRoomInspection", schemaVersion: 6, id: createId(), room: "114", date: today(), actor: "Marie", bugs: "non", notes: "", condition: "bon", occupied: false, cleaning: "faite", carpet: "ok", carpetNotes: "", microwave: "oui", microwaveCleaning: "propre", fridgeCleaning: "sale", photosData: [], checks: roomChecks.map(c => ({ key: c.key, result: "ok" })) });
const saved = (overrides: Partial<RoomInspection> = {}): RoomInspection => ({ ...entry(), version: 1, updatedAt: "2026-10-01T10:00:00Z", submissionHash: "hash", photoIds: [], photoId: null, ...overrides });

// NOTA: Adicionada a palavra-chave 'async'
test("PDF selects the latest checklist, excludes occupied/unknown rooms, and labels missing and pending answers", async () => {
  const oldFree = saved({ date: "2026-09-29" });
  const nowOccupied = saved({ occupied: true, date: "2026-09-30" });
  const unknown = saved({ room: "115", occupied: null });
  const legacy = saved({ room: "116", fridgeCleaning: undefined, microwaveCleaning: undefined });
  const absent = saved({ room: "118", microwave: "non", checks: roomChecks.map(c => ({ key: c.key, result: c.key === "fridge" ? "absent" : "ok" })) });
  const pending = { ...entry(), room: "117" };
  const history = [oldFree, nowOccupied, unknown, legacy, pending, absent];
  const rows = freeRoomRows(history);
  
  // Tipagem forte para `r` ser `string[]` e parar o TS7006
  assert.deepEqual(rows.map((r: string[]) => r[0]), ["116", "117", "118"]);
  assert.match(rows[0][4], /Non renseignée/);
  assert.match(rows[1][1], /En attente d’envoi/);
  assert.match(rows[1][5], /Sale/);
  assert.equal(rows[2][4], "Absent"); assert.equal(rows[2][5], "Absent");
  
  // NOTA: Adicionado o `await`
  const doc = await buildFreeRoomsReport({ hotelName: "Hôtel test", history });
  assert.match(doc.output(), /^%PDF/);
  const stream = doc.output().match(/stream\n([\s\S]*?)\nendstream/)![1];
  assert.match(inflateSync(Buffer.from(stream, "binary")).toString("latin1"), /Minibar/);
  assert.ok(doc.output("arraybuffer").byteLength > 1000);
});

// NOTA: Adicionada a palavra-chave 'async'
test("PDF paginates a full hotel and long observations", async () => {
  const history = roomChecks.flatMap((_, index) => [saved({ room: String(101 + index), notes: "Observation longue. ".repeat(100) })]);
  
  // NOTA: Adicionado o `await`
  const doc = await buildFreeRoomsReport({ hotelName: "Test", history });
  assert.ok(doc.getNumberOfPages() > 1);
});

test("a corrupt room photo is labelled without preventing the other rooms from printing", async () => {
  const broken = { ...entry(), room: "114", photosData: ["data:image/jpeg;base64,YnJva2Vu"] };
  const healthy = { ...entry(), room: "115", notes: "CHAMBRE_SUIVANTE" };
  const doc = await buildFreeRoomsReport({ hotelName: "Test", history: [broken, healthy] });
  const streams = [...doc.output().matchAll(/stream\n([\s\S]*?)\nendstream/g)];
  const text = streams.map(match => inflateSync(Buffer.from(match[1], "binary")).toString("latin1")).join(" ");
  assert.match(text, /Photo indisponible/);
  assert.match(text, /CHAMBRE_SUIVANTE/);
});

test("the available-room PDF requests the photo of a legacy single-photo inspection", async t => {
  const inspection = saved({ photoId: "legacy-photo" });
  const legacy = Object.fromEntries(Object.entries(inspection).filter(([key]) => key !== "photoIds" && key !== "photosData")) as RoomInspection;
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (source: string) => {
    requests.push(source);
    return new Response(null, { status: 404 });
  });
  await buildFreeRoomsReport({ hotelName: "Test", history: [legacy] });
  assert.equal(requests.length, 1);
  const url = new URL(requests[0], "http://localhost");
  assert.equal(url.pathname, "/api/photos/" + inspection.id);
  assert.equal(url.searchParams.get("collection"), "roomInspections");
});

test("v2 pending payloads keep their original hash and cleaning answers", () => {
  const v2 = { type: "createRoomInspection", id: createId(), room: "114", date: today(), actor: "Marie", notes: "", condition: "bon", cleaning: "faite", checks: entry().checks.filter(c => !["door_closer", "radiator_clear", "room_clutter"].includes(c.key)), carpet: "ok", carpetNotes: "", microwave: "oui", photosData: [], occupied: true, schemaVersion: 2 };
  assert.deepEqual(parseEntry(v2), v2);
  assert.equal(createHash("sha256").update(JSON.stringify(parseEntry(v2))).digest("hex"), createHash("sha256").update(JSON.stringify(v2)).digest("hex"));
  assert.equal(roomEntrySchema.safeParse(v2).success, false);
});

test("eligible room problems create one editable anomaly and retries preserve its resolution", async () => {
  process.env.STORAGE_DRIVER = "local";
  process.env.LOCAL_DATA_DIR = mkdtempSync(path.join(tmpdir(), "hotel-room-issues-"));
  const input = entry();
  input.checks.find(c => c.key === "taps")!.result = "probleme";
  const receipt = await executeEntry(input);
  assert.equal(receipt.collection, "roomInspections");
  assert.ok(receipt.collection === "roomInspections" && receipt.issue);
  const issue = (await readState()).issues[0];
  assert.match(issue.description, /Robinets fonctionnels : Problème/);
  assert.doesNotMatch(issue.description, /Minibar sale/);
  await execute({ type: "updateIssue", id: issue.id, version: 1, actor: "Direction", note: "Robinet réparé", status: "resolu", fields: issue });
  await executeEntry(input);
  const state = await readState();
  assert.equal(state.issues.length, 1); assert.equal(state.issues[0].status, "resolu");
  await executeEntry({ ...entry(), id: createId(), fridgeCleaning: "propre" });
  assert.equal((await readState()).issues.length, 1);
});

test("manual availability overrides inspection occupancy without changing the historical inspection", () => {
  const old = saved({ room: "114", occupied: true });
  const work = { type: "createWorkEvent" as const, id: createId(), kind: "roomAvailability" as const, targetId: "114", room: "114", expectedRevision: 0, free: true, date: today(), actor: "Marie", notes: "", occurredAt: new Date().toISOString() };
  assert.equal(freeRoomRows([old], [work])[0][0], "114");
  assert.equal(old.occupied, true);
  assert.equal(freeRoomRows([saved()], [{ ...work, free: false }]).length, 0);
});

test("available-room PDF excludes works and prints availability notes even without a room inspection", async () => {
  const availability = (room: string, vacancyReason?: WorkEntry["vacancyReason"], notes = ""): WorkEntry => ({
    type: "createWorkEvent", id: createId(), kind: "roomAvailability", targetId: room, room,
    expectedRevision: 0, expectedPreviousEventId: null, free: true,
    ...(vacancyReason ? { vacancyReason } : {}),
    date: today(), actor: "Agent", notes, occurredAt: new Date().toISOString(),
  });
  const history = [saved({ room: "114", occupied: true }), saved({ room: "115" }), saved({ room: "116" })];
  const workEvents = [
    availability("114", "available", "CLE_DISPONIBLE"),
    availability("115", "works", "TRAVAUX_EN_COURS"),
    availability("116"),
    availability("117", "available", "PRETE_SANS_CONTROLE"),
  ];
  const rows = freeRoomRows(history, workEvents);
  assert.deepEqual(rows.map(row => row[0]), ["114", "116", "117"]);
  assert.deepEqual(freeRoomRecords(history, workEvents).map(record => record.room), ["114", "116"]);
  assert.match(rows[0][6], /CLE_DISPONIBLE/);
  assert.equal(rows[2][1], "Aucun contrôle");
  assert.match(rows[2][6], /PRETE_SANS_CONTROLE/);
  assert.equal(history[0].occupied, true);

  const doc = await buildFreeRoomsReport({ hotelName: "Test", history, workEvents });
  const text = [...doc.output().matchAll(/stream\n([\s\S]*?)\nendstream/g)]
    .map(match => inflateSync(Buffer.from(match[1], "binary")).toString("latin1")).join(" ");
  assert.match(text, /CLE_DISPONIBLE/);
  assert.match(text, /PRETE_SANS_CONTROLE/);
  assert.doesNotMatch(text, /TRAVAUX_EN_COURS/);
});

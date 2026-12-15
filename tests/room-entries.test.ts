import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import vm from "node:vm";
import { mergeHotel } from "../lib/mergeHotel";
import { wasInRoomOnDate, findDuplicateOpenIssue, hasObstructedHeater } from "../lib/roomIssueMatching";
import { reportPhotos, reportRows } from "../lib/reportData";
import { hasInspectionCreations, hasInspectionUpdates } from "../lib/roomInspectionReceipt";
import { updatedIssueFindings } from "../lib/issueFindings";
import { entrySchema, roomChecks, roomGroups, rooms, parseEntry, roomEntrySchema, roomIssue, normalizeRoomDraft, countRoomsOnDate, cleaningText, type RoomEntry, type RoomInspection, type FamilyEntry } from "../lib/rooms";
import { createId, today, type Issue, type State } from "../lib/domain";
import { deleteAbsence, execute, executeEntry, executeInventory, listInventory, readPhoto, readState } from "../lib/storage";

const roomEntry = (): RoomEntry => ({ type: "createRoomInspection", id: createId(), room: "114", date: today(), actor: "Marie", bugs: "non", condition: "bon", occupied: true, cleaning: "faite", carpet: "ok", carpetNotes: "", microwave: "oui", microwaveCleaning: "propre", fridgeCleaning: "propre", notes: "", photosData: [], checks: roomChecks.map(c => ({ key: c.key, result: "ok" })) });
const familyEntry = (): FamilyEntry => ({ type: "createFamilyEvent", id: createId(), room: "332", date: today(), actor: "Marie", family: "Famille test", notes: "", kind: "absence", returnDate: "" });

test("exactly the 85 requested rooms", () => {
  assert.equal(rooms.length, 85); assert.equal(new Set(rooms).size, 85);
  assert.deepEqual(roomGroups.map(g => g.rooms.length), [23, 32, 30]);
  const expected = "101 102 103 104 105 106 107 108 109 110 114 115 116 117 118 119 120 121 122 123 124 125 126 201 202 203 204 205 206 207 208 209 210 211 212 214 215 216 217 218 219 220 221 222 223 224 225 226 227 228 229 230 231 232 233 302 303 304 305 306 307 308 309 310 311 312 314 315 316 317 318 319 320 321 322 323 324 325 326 327 328 329 330 331 332".split(" ");
  assert.deepEqual(rooms, expected);
  for (const room of ["111", "112", "113", "213", "301", "313"]) {
    assert.equal(rooms.includes(room), false);
    assert.equal(entrySchema.safeParse({ ...roomEntry(), room }).success, false);
    assert.equal(entrySchema.safeParse({ ...familyEntry(), room }).success, false);
  }
  assert.equal(entrySchema.safeParse({ ...roomEntry(), room: "233" }).success, true);
});
test("free rooms require cleaning, occupied rooms clear it, and all equipment must be checked", () => {
  for (const occupied of [null, undefined]) assert.equal(roomEntrySchema.safeParse({ ...roomEntry(), occupied }).success, false);
  for (const cleaning of [null, undefined, "faite", "non_faite"]) assert.equal(roomEntrySchema.safeParse({ ...roomEntry(), cleaning }).success, true);
  for (const cleaning of [null, undefined]) assert.equal(roomEntrySchema.safeParse({ ...roomEntry(), occupied: false, cleaning }).success, false);
  for (const cleaning of ["faite", "non_faite"]) assert.equal(roomEntrySchema.parse({ ...roomEntry(), occupied: false, cleaning }).cleaning, cleaning);
  assert.equal(roomEntrySchema.parse(roomEntry()).cleaning, null);
  for (const field of ["microwaveCleaning", "fridgeCleaning"]) for (const value of [null, undefined, "non_verifie"]) assert.equal(roomEntrySchema.safeParse({ ...roomEntry(), [field]: value }).success, false);
  for (const check of roomChecks) {
    const entry = roomEntry(); entry.checks.find(c => c.key === check.key)!.result = "non_verifie";
    assert.equal(roomEntrySchema.safeParse(entry).success, false, check.key);
    entry.checks.find(c => c.key === check.key)!.result = "absent";
    assert.equal(roomEntrySchema.safeParse(entry).success, !["radiator_clear", "room_clutter"].includes(check.key));
  }
  assert.equal(roomChecks.at(-1)?.key, "room_clutter");
  for (const key of ["door_handle_clear", "door_closer", "radiator_clear", "room_clutter"])
    assert.equal(roomEntrySchema.safeParse({ ...roomEntry(), checks: roomEntry().checks.filter(c => c.key !== key) }).success, false);
  assert.equal(roomEntrySchema.safeParse({ ...roomEntry(), microwave: "non_verifie" }).success, false);
  for (const carpet of ["sale", "tachee"]) assert.equal(roomEntrySchema.safeParse({ ...roomEntry(), carpet }).success, true);
  for (const condition of ["a_revoir", "mauvais"]) assert.equal(roomEntrySchema.safeParse({ ...roomEntry(), condition }).success, true);
  assert.equal(cleaningText({ occupied: true }), "Non applicable");
  assert.equal(cleaningText({ occupied: false, cleaning: "faite" }), "Faite");
  assert.equal(cleaningText({ cleaning: "faite" }), "Faite");
});
test("legacy drafts gain unanswered fields without changing existing values or photos", () => {
  const draft = { ...roomEntry(), occupied: undefined, photosData: ["data:image/jpeg;base64,YQ=="], checks: roomEntry().checks.filter(c => !["door_handle_clear", "door_closer", "radiator_clear", "room_clutter"].includes(c.key)) };
  const normalized = normalizeRoomDraft(draft);
  assert.equal(normalized.occupied, null);
  assert.equal(normalized.checks.at(-1)?.result, "non_verifie");
  assert.deepEqual(normalized.checks.filter(c => !["door_handle_clear", "door_closer", "radiator_clear", "room_clutter"].includes(c.key)), draft.checks);
  assert.equal(normalized.checks.find(c => c.key === "door_closer")?.result, "non_verifie");
  assert.equal(normalized.checks.find(c => c.key === "radiator_clear")?.result, "non_verifie");
  assert.equal(normalized.checks.find(c => c.key === "room_clutter")?.result, "non_verifie");
  assert.equal(normalized.schemaVersion, 6);
  assert.deepEqual(normalized.photosData, draft.photosData);
  assert.equal(normalized.id, draft.id);
  assert.equal(draft.checks.length, 10);
});
test("daily counter deduplicates rooms including pending and resets at Paris midnight", () => {
  const history = [{ room: "114", date: "2026-09-29" }, { room: "115", date: "2026-09-30" }, { room: "115", date: "2026-09-30" }, { room: "116", date: "2026-09-30" }, { room: "112", date: "2026-09-30" }];
  assert.equal(countRoomsOnDate(history, today(new Date("2026-09-30T21:59:59Z"))), 2);
  assert.equal(countRoomsOnDate(history, today(new Date("2026-09-30T22:00:00Z"))), 0);
  assert.equal(history.length, 5);
});
test("v1 queue preserves the old hash, IDs and removed rooms across retries", async () => {
  process.env.STORAGE_DRIVER = "local";
  process.env.LOCAL_DATA_DIR = mkdtempSync(path.join(tmpdir(), "hotel-legacy-"));
  // The precise original Zod output order is part of the v1 hash contract.
  const legacy = { type: "createRoomInspection" as const, id: createId(), room: "112", date: today(), actor: "Marie", notes: "", condition: "bon" as const, cleaning: "faite" as const, checks: roomEntry().checks.filter(c => !["door_handle_clear", "door_closer", "radiator_clear", "room_clutter"].includes(c.key)), carpet: "ok" as const, carpetNotes: "", microwave: "non_verifie" as const, photosData: ["data:image/jpeg;base64,YQ=="] };
  assert.deepEqual(parseEntry(legacy, true), legacy);
  const first = await executeEntry(legacy, true);
  assert.equal(first.record.submissionHash, createHash("sha256").update(JSON.stringify(legacy)).digest("hex"));
  assert.deepEqual(await executeEntry(legacy, true), first);
  assert.equal("occupied" in first.record, false);
  assert.equal((await readState()).roomInspections?.[0].room, "112");
  assert.throws(() => parseEntry(legacy));
  assert.throws(() => parseEntry({ ...legacy, occupied: true, schemaVersion: 2 }, true));
});
test("room checks and family date validation reject incomplete or inconsistent records", () => {
  assert.equal(entrySchema.safeParse({ ...roomEntry(), carpet: "sale" }).success, true);
  assert.equal(entrySchema.safeParse({ ...roomEntry(), carpet: "sale", carpetNotes: "Boue près de la porte" }).success, true);
  const duplicate = roomEntry(); duplicate.checks[1] = duplicate.checks[0];
  assert.equal(entrySchema.safeParse(duplicate).success, false);
  const problem = roomEntry(); problem.checks[0].result = "probleme";
  assert.equal(entrySchema.safeParse(problem).success, true);
  assert.equal(entrySchema.safeParse({ ...problem, notes: "Robinet bloqué" }).success, true);
  assert.equal(entrySchema.safeParse({ ...familyEntry(), date: "2026-10-03", returnDate: "2026-10-02" }).success, false);
  assert.equal(entrySchema.safeParse({ ...familyEntry(), kind: "depart", returnDate: "2026-12-01" }).success, false);
  assert.equal(entrySchema.safeParse({ ...familyEntry(), family: " " }).success, false);
});
test("local entries persist, retries are idempotent, changed retries conflict and photos remain accessible", async () => {
  process.env.STORAGE_DRIVER = "local";
  process.env.LOCAL_DATA_DIR = mkdtempSync(path.join(tmpdir(), "hotel-entries-"));
  const entry = roomEntry(); entry.photosData = ["data:image/jpeg;base64,YQ==", "data:image/jpeg;base64,Yg=="];
  entry.checks.find(c => c.key === "taps")!.result = "probleme";
  const first = await executeEntry(entry);
  assert.deepEqual(await executeEntry(entry), first);
  await assert.rejects(executeEntry({ ...entry, notes: "different" }), { code: 409 });
  assert.equal((await readState()).roomInspections?.length, 1);
  assert.equal((await readPhoto(entry.id, 1, "roomInspections")).toString(), "b");
  assert.equal((await readPhoto(entry.id, 0)).toString(), "a");
  assert.equal((await readState()).issues.length, 1);
  assert.deepEqual((await readState()).issues[0].photoIds, (await readState()).roomInspections?.[0].photoIds);
  const family = familyEntry();
  await executeEntry(family); await executeEntry(family);
  assert.equal((await readState()).familyEvents?.length, 1);
  await assert.rejects(executeEntry({ ...roomEntry(), date: "2099-01-01" }), { code: 400 });
});

function googleWorkbook() {
  type Cell = string | number;
  const tables = new Map<string, Cell[][]>();
  const files = new Map<string, Buffer>();
  const properties = new Map([["API_TOKEN", "test-token"], ["PHOTO_FOLDER_ID", "folder"]]);
  let batchFailure: "reject" | "loseReply" | undefined;
  function sheet(name: string) {
    const rows = tables.get(name)!;
    return {
      getSheetId: () => [...tables.keys()].indexOf(name),
      getMaxColumns: () => 26, insertColumnsAfter() {}, setFrozenRows() {}, hideColumns() {},
      getLastRow: () => rows.length,
      deleteRow: (n: number) => { rows.splice(n - 1, 1); },
      getRange: (r: number, c: number, h: number, w: number) => {
        const range = {
          getValues: () => Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => rows[r - 1 + y]?.[c - 1 + x] ?? "")),
          getFormulas: () => range.getValues().map(row => row.map(cell => String(cell).startsWith("=") ? cell : "")),
          setValues: (values: Cell[][]) => { values.forEach((row, y) => row.forEach((v, x) => { (rows[r - 1 + y] ||= [])[c - 1 + x] = v; })); return range; },
          clearContent: () => { for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (rows[r - 1 + y]) rows[r - 1 + y][c - 1 + x] = ""; while (rows.length && rows.at(-1)!.every(v => v === "")) rows.pop(); return range; },
          setFontWeight: () => range, setBackground: () => range, setFontColor: () => range, setNumberFormat: () => range,
        };
        return range;
      },
    };
  }
  const book = { getSheetByName: (name: string) => tables.has(name) ? sheet(name) : null, insertSheet: (name: string) => { tables.set(name, []); return sheet(name); } };
  function file(name: string) { return { getId: () => name, getBlob: () => ({ getBytes: () => files.get(name) }) }; }
  const context = vm.createContext({
    ContentService: { MimeType: { JSON: "json" }, createTextOutput: (s: string) => ({ setMimeType: () => JSON.parse(s) }) },
    SpreadsheetApp: { openById: () => book, flush() {} },
    ScriptApp: { getProjectTriggers: () => [{ getHandlerFunction: () => "cleanResolvedIssuePhotos" }] },
    Sheets: { Spreadsheets: { batchUpdate: (batch: { requests: unknown[] }) => {
      type Cells = { rows: { values: { userEnteredValue: { stringValue: string } }[] }[] };
      type Request = { appendCells?: Cells & { sheetId: number }; updateCells?: Cells & { start: { sheetId: number; rowIndex: number; columnIndex: number } } };
      const requests = batch.requests as Request[];
      const failure = batchFailure;
      batchFailure = undefined;
      if (failure === "reject") throw new Error("Batch rejected");
      for (const request of requests) {
        const cells = request.appendCells || request.updateCells!;
        const index = request.appendCells?.sheetId ?? request.updateCells!.start.sheetId;
        const table = [...tables.values()][index];
        cells.rows.forEach((data, offset) => {
          const row = data.values.map(cell => cell.userEnteredValue.stringValue);
          if (request.appendCells) table.push(row);
          else {
            const start = request.updateCells!.start;
            table[start.rowIndex + offset].splice(start.columnIndex, row.length, ...row);
          }
        });
      }
      if (failure === "loseReply") throw new Error("Connection lost after commit");
      return { replies: requests.map(() => ({})) };
    } } },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (name: string) => properties.get(name), setProperty: (name: string, value: string) => properties.set(name, value) }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, hasLock: () => true, releaseLock() {} }) },
    Utilities: { getUuid: createId, base64Encode: (v: Buffer) => v.toString("base64"), base64Decode: (v: string) => Buffer.from(v, "base64"), newBlob: (bytes: Buffer, _mime: string, name: string) => ({ bytes, name }) },
    DriveApp: { getFileById: file, getFolderById: () => ({ getFilesByName: (name: string) => ({ hasNext: () => files.has(name), next: () => file(name) }), createFile: ({ bytes, name }: { bytes: Buffer; name: string }) => { files.set(name, bytes); return file(name); } }) },
  });
  vm.runInContext(readFileSync("google-apps-script/Code.gs", "utf8"), context);
  context.setup();
  const call = (input: object) => context.doPost({ postData: { contents: JSON.stringify({ ...input, token: "test-token" }) } });
  return { context, tables, files, call, failNextBatch(failure: "reject" | "loseReply") { batchFailure = failure; } };
}

for (const driver of ["local", "sheets"]) {
  test(`recover a missing original room 325 issue from a v5 checklist (${driver})`, async t => {
    const settings = ["STORAGE_DRIVER", "LOCAL_DATA_DIR", "GOOGLE_SCRIPT_URL", "GOOGLE_API_TOKEN"].map(key => [key, process.env[key]] as const);
    t.after(() => settings.forEach(([key, value]) => { if (value === undefined) delete process.env[key]; else process.env[key] = value; }));
    process.env.STORAGE_DRIVER = driver;
    const book = driver === "sheets" ? googleWorkbook() : undefined;
    const directory = mkdtempSync(path.join(tmpdir(), "hotel-missing-issue-"));
    let beforeRecovery: (() => void) | undefined;
    let rejectOldAction = false;
    if (book) {
      process.env.GOOGLE_SCRIPT_URL = "https://script.google.com/macros/s/room-recovery-test/exec";
      process.env.GOOGLE_API_TOKEN = "test-token";
      t.mock.method(globalThis, "fetch", async (_url: unknown, options: RequestInit) => {
        const request = JSON.parse(String(options.body));
        if (request.action === "recoverRoomIssueV1") {
          if (rejectOldAction) return Response.json({ ok: false, code: 400, error: "Action invalide." });
          beforeRecovery?.();
        }
        return Response.json(book.call(request));
      });
    } else process.env.LOCAL_DATA_DIR = directory;

    const entry: RoomEntry = { ...roomEntry(), room: "325", date: "2026-11-11", schemaVersion: 5,
      notes: "Pied de chaise cassé", photosData: ["data:image/jpeg;base64,YQ=="] };
    entry.checks = entry.checks.filter(check => check.key !== "room_clutter");
    entry.checks.find(check => check.key === "damage")!.result = "probleme";
    const { photosData, ...checklist } = entry;
    const source: RoomInspection = { ...checklist, version: 1, updatedAt: "2026-11-11T09:00:00.000Z",
      submissionHash: createHash("sha256").update(JSON.stringify({ ...checklist, photosData })).digest("hex"),
      photoIds: ["photo-originale"], photoId: "photo-originale", issueSyncVersion: 2, createdIssue: true, newIssueFindingKeys: ["damage"] };
    const original = { ...roomIssue(source)!, description: "Rien de cassé : Problème\nPied de chaise cassé",
      roomFindings: [{ key: "damage", label: "Rien de cassé : Problème" }] };
    const other: Issue = { ...original, id: createId(), title: "Encombrement", description: "Chambre encombrée",
      roomFindings: [{ key: "room_clutter", label: "Chambre encombrée" }] };
    function seed(roomInspections: RoomInspection[], issues = [other]) {
      if (book) {
        book.tables.get("Contrôles chambres")!.splice(1);
        book.tables.get("Anomalies")!.splice(1);
        for (const record of roomInspections) book.context.writeRecord_("roomInspections", record, true, null);
        for (const record of issues) book.context.writeRecord_("issues", record, false, null);
      } else {
        writeFileSync(path.join(directory, "hotel.json"), JSON.stringify({ issues, inspections: [], roomInspections }));
      }
    }
    const { title, location, category, priority, description, assignee } = original;
    const command = { type: "updateIssue" as const, id: source.id, commandId: createId(), version: 1, actor: "Léa",
      note: "Pied réparé", status: "resolu" as const, fields: { title, location, category, priority, description, assignee } };
    const missing = { code: 404, reason: "issue_not_found" };
    for (const inspections of [
      [], [{ ...source, createdIssue: false }], [{ ...source, issueSyncVersion: undefined }], [{ ...source, submissionHash: "" }],
      [{ ...source, newIssueFindingKeys: ["damage", "taps"] }], [{ ...source, issueAssociations: [] }], [source, source],
      [{ ...source, updatedAt: "2026-11-21T09:00:00.000Z" }],
      [source, { ...source, id: createId(), issueLinks: [{ key: "damage" as const, issueId: source.id, expectedVersion: 1, outcome: "present" as const }] }],
    ]) {
      seed(inspections);
      await assert.rejects(execute(command), missing);
      assert.deepEqual((await readState({ fresh: true })).issues, [other]);
    }
    const currentControl: RoomInspection = { ...source, updatedAt: "2026-11-29T09:00:00.000Z",
      issueAssociations: [{ key: "damage", issueId: source.id, findingKey: "damage", label: "Libellé conservé dans le contrôle",
        source: "created", status: "ouvert", outcome: "present" }] };
    seed([currentControl]);
    const currentDescription = "Libellé conservé dans le contrôle\nPied de chaise cassé";
    const fromReceipt = await execute({ ...command, fields: { ...command.fields, description: currentDescription } });
    const updated = fromReceipt.issues.find(issue => issue.id === source.id)!;
    assert.equal(updated.roomFindings?.[0].label, currentControl.issueAssociations![0].label);
    assert.notEqual(updated.roomFindingsActive, false);
    seed([source]);
    await assert.rejects(execute({ ...command, version: 2 }), missing);
    await assert.rejects(execute({ ...command, id: createId() }), missing);
    await assert.rejects(execute({ ...command, commandId: undefined }), missing);
    await assert.rejects(execute({ ...command, status: "ouvert" }), missing);
    if (book) {
      rejectOldAction = true;
      await assert.rejects(execute(command), { code: 503 });
      rejectOldAction = false;
      beforeRecovery = () => seed([{ ...source, notes: "Le contrôle a changé." }]);
      await assert.rejects(execute(command), missing);
      assert.deepEqual((await readState({ fresh: true })).issues, [other]);
      seed([source]);
      beforeRecovery = () => seed([source], [other, { ...original, title: "Fiche déjà rétablie" }]);
      await assert.rejects(execute(command), { code: 409 });
      assert.equal((await readState({ fresh: true })).issues.find(issue => issue.id === source.id)?.title, "Fiche déjà rétablie");
      beforeRecovery = undefined;
      seed([source]);
    }
    const conflict = { ...command, commandId: createId(), note: "Autre intervention" };
    const attempts = await Promise.allSettled([execute(command), execute(conflict)]);
    const winner = attempts.findIndex(result => result.status === "fulfilled");
    assert.ok(winner >= 0);
    const loser = attempts[1 - winner];
    assert.ok(loser.status === "rejected" && loser.reason.code === 409);
    const accepted = winner === 0 ? command : conflict;
    const state: State = await execute(accepted); // Receipt replay after a lost response.
    const repaired = state.issues.find(issue => issue.id === source.id)!;
    assert.equal(state.issues.length, 2);
    assert.deepEqual(state.issues.find(issue => issue.id === other.id), other);
    assert.deepEqual(state.roomInspections, [source]);
    assert.deepEqual(repaired.history[0], original.history[0]);
    assert.equal(repaired.history.length, 2);
    assert.equal(repaired.history[1].commandId, accepted.commandId);
    assert.equal(repaired.history[1].note, accepted.note);
    assert.equal(repaired.version, 2);
    assert.equal(repaired.status, "resolu");
    assert.deepEqual(repaired.roomFindings, [{ key: "damage", label: "Rien de cassé : Problème", status: "resolu" }]);
    assert.equal(repaired.description, original.description);
    assert.notEqual(repaired.roomFindingsActive, false);
    assert.deepEqual(repaired.photoIds, source.photoIds);
    assert.equal(repaired.photoId, source.photoId);
    await assert.rejects(execute({ ...accepted, note: "Modifié" }), { code: 409 });
    assert.deepEqual((await readState({ fresh: true })).issues, state.issues);
  });

  test(`inventory (${driver}) keeps numbered items, private photos and guarded placement history`, async t => {
    const settings = ["STORAGE_DRIVER", "LOCAL_DATA_DIR", "GOOGLE_SCRIPT_URL", "GOOGLE_API_TOKEN"].map(key => [key, process.env[key]] as const);
    t.after(() => settings.forEach(([key, value]) => { if (value === undefined) delete process.env[key]; else process.env[key] = value; }));
    process.env.STORAGE_DRIVER = driver;
    const book = driver === "sheets" ? googleWorkbook() : undefined;
    if (book) {
      // Simulate the tab deployed before the commissioning column was added.
      book.tables.get("Inventaire")![0].pop();
      process.env.GOOGLE_SCRIPT_URL = "https://script.google.com/macros/s/inventory-test/exec";
      process.env.GOOGLE_API_TOKEN = "test-token";
      t.mock.method(globalThis, "fetch", async (_url: unknown, options: RequestInit) =>
        Response.json(book.call(JSON.parse(String(options.body)))));
    } else process.env.LOCAL_DATA_DIR = mkdtempSync(path.join(tmpdir(), "hotel-inventory-"));

    assert.deepEqual(await listInventory(), []);
    const create = { action: "create", id: createId(), actor: "Marie", room: null, kind: "fridge", photoData: "data:image/jpeg;base64,YQ==" };
    await assert.rejects(executeInventory({ ...create, room: "999" }));
    await assert.rejects(executeInventory({ ...create, notes: "a".repeat(1001) }));
    await assert.rejects(executeInventory({ ...create, photoData: "" }));
    const [fridge, microwave] = await Promise.all([
      executeInventory(create), executeInventory({ ...create, id: createId(), kind: "microwave", room: "101" }),
    ]);
    assert.equal(fridge.number, "INV-0001");
    assert.equal(microwave.number, "INV-0002");
    assert.deepEqual(await executeInventory(create), fridge);
    assert.deepEqual(await executeInventory({ ...create, notes: " " }), fridge);
    await assert.rejects(executeInventory({ ...create, kind: "microwave" }), { code: 409 });

    const move = { action: "move", id: fridge.id, operationId: createId(), expectedVersion: 1, room: "101", actor: "Paul", notes: " Livré avec bac à glaçons. " };
    const placed = await executeInventory(move);
    assert.deepEqual(await executeInventory(move), placed);
    await assert.rejects(executeInventory({ ...move, notes: "Autre observation" }), { code: 409 });
    await assert.rejects(executeInventory({ ...move, room: "102" }), { code: 409 });
    await assert.rejects(executeInventory({ ...move, operationId: createId(), room: "103" }), { code: 409 });
    assert.equal((await listInventory()).filter(item => item.room === "101").length, 2);
    const back = await executeInventory({ ...move, operationId: createId(), expectedVersion: 2, room: "reception", notes: "" });
    assert.equal(back.number, fridge.number);
    assert.deepEqual(back.history.map(event => [event.room, event.actor, event.notes]), [
      [null, "Marie", undefined], ["101", "Paul", "Livré avec bac à glaçons."], ["reception", "Paul", undefined],
    ]);
    assert.deepEqual((await listInventory()).find(item => item.room === "reception"), back);
    assert.deepEqual(await executeInventory(move), back);
    assert.equal((await readPhoto(fridge.id, 0, "inventory")).toString(), "a");
    await assert.rejects(readPhoto(fridge.id, 1, "inventory"), { code: 404 });
    await assert.rejects(readPhoto(fridge.id, 0, "issues"), { code: 404 });
    assert.equal((await listInventory()).length, 2);

    // A pre-upgrade item has no service date. A stock item can explicitly wait for first use.
    assert.equal(Object.hasOwn(back, "commissionedOn"), false);
    const stock = await executeInventory({ ...create, id: createId(), commissionedOn: null });
    assert.equal(stock.commissionedOn, null);
    const inUse = await executeInventory({ ...create, id: createId(), commissionedOn: "2020-02-29" });
    assert.equal(inUse.commissionedOn, "2020-02-29");
    const register = { action: "setCommissionedOn", id: back.id, expectedVersion: back.version, actor: "Léa",
      operationId: createId(), commissionedOn: "2024-02-29" };
    for (const invalid of ["2025-02-29", "9999-12-31", "", "2025-02-01T22:00:00Z"]) {
      await assert.rejects(executeInventory({ ...register, commissionedOn: invalid }));
    }
    const started = await executeInventory(register);
    assert.equal(started.commissionedOn, "2024-02-29");
    assert.deepEqual(started.history, back.history);
    assert.equal(started.version, back.version + 1);
    const changeDate = { ...register, commissionedOn: "2024-03-01", operationId: createId() };
    await assert.rejects(executeInventory(changeDate), { code: 409 });
    await assert.rejects(executeInventory({ ...register, commissionedOn: "2024-03-01" }), { code: 409 });
    const corrected = await executeInventory({ ...changeDate, expectedVersion: started.version });
    const transferred = await executeInventory({ ...move, operationId: createId(), room: "102", expectedVersion: corrected.version });
    assert.equal(transferred.commissionedOn, "2024-03-01");
    assert.equal(transferred.history.length, back.history.length + 1);
    assert.deepEqual(await executeInventory(register), transferred);
    assert.deepEqual((await listInventory()).find(item => item.id === back.id), transferred);
    if (book) {
      const sheet = book.tables.get("Inventaire")!;
      assert.equal(sheet[0][22], "Date de mise en service");
      assert.equal(sheet.find(row => row[0] === back.id)?.[22], "2024-03-01");
      assert.equal(sheet.find(row => row[0] === stock.id)?.[22], "Pas encore mis en service");
    }
  });
}

test("room assignments end at the next movement, including Paris midnight", () => {
  const history = [
    { room: "101", at: "2026-07-07T18:00:00.000Z", actor: "Marie" },
    { room: "reception", at: "2026-07-07T22:00:00.000Z", actor: "Sara" },
  ];
  assert.ok(wasInRoomOnDate({ history }, "101", "2026-07-07"));
  assert.equal(wasInRoomOnDate({ history }, "101", "2026-07-08"), false);
  assert.ok(wasInRoomOnDate({ history }, "reception", "2026-07-08"));
});

for (const driver of ["local", "sheets"]) {
  test(`room checklist (${driver}) preserves each appliance's identity through a move, replacement and replay`, async t => {
    const settings = ["STORAGE_DRIVER", "LOCAL_DATA_DIR", "GOOGLE_SCRIPT_URL", "GOOGLE_API_TOKEN"].map(key => [key, process.env[key]] as const);
    t.after(() => settings.forEach(([key, value]) => { if (value === undefined) delete process.env[key]; else process.env[key] = value; }));
    process.env.STORAGE_DRIVER = driver;
    if (driver === "sheets") {
      const book = googleWorkbook();
      process.env.GOOGLE_SCRIPT_URL = "https://script.google.com/macros/s/test/exec";
      process.env.GOOGLE_API_TOKEN = "test-token";
      t.mock.method(globalThis, "fetch", async (_url: unknown, options: RequestInit) => Response.json(book.call(JSON.parse(String(options.body)))));
    } else process.env.LOCAL_DATA_DIR = mkdtempSync(path.join(tmpdir(), "hotel-room-inventory-"));

    const entry = roomEntry();
    const create = (kind: string) => executeInventory({ action: "create", id: createId(), room: entry.room, actor: "Marie", kind, photoData: "data:image/jpeg;base64,YQ==" });
    const oven = await create("microwave"), refrigerator = await create("fridge");
    const ref = ({ id, number }: { id: string; number: string }) => ({ id, number });
    entry.inventoryEquipment = { microwave: ref(oven), fridge: ref(refrigerator) };
    entry.checks.push({ key: "microwave_function", result: "probleme" });
    entry.checks.find(check => check.key === "fridge")!.result = "probleme";
    entry.checks.find(check => check.key === "taps")!.result = "probleme";
    await assert.rejects(executeEntry({ ...entry, room: "101" }), { code: 409 });
    await assert.rejects(executeEntry({ ...entry, inventoryEquipment: { microwave: ref(refrigerator) } }), { code: 409 });
    const result = await executeEntry(entry);
    assert.ok(result.collection === "roomInspections" && result.issue);
    assert.equal(result.record.schemaVersion, 8);
    const original = result.issue;
    assert.deepEqual(original.roomFindings?.map(f => [f.key, f.inventoryItem]), [
      ["taps", undefined], ["fridge", ref(refrigerator)], ["microwave_function", ref(oven)],
    ]);
    const edited = updatedIssueFindings(original, "ouvert", undefined, original.roomFindings?.map(({ key, label }) => ({ key, label: label + " vérifié" })));
    assert.deepEqual(edited.roomFindings?.map(f => f.inventoryItem), original.roomFindings?.map(f => f.inventoryItem));
    await executeInventory({ action: "move", id: refrigerator.id, operationId: createId(), expectedVersion: 1, room: "reception", actor: "Sara" });
    assert.deepEqual((await executeEntry(entry)).record, result.record);
    const replacement = await create("fridge");
    const next = roomEntry();
    next.inventoryEquipment = { fridge: ref(replacement) };
    next.checks.find(check => check.key === "fridge")!.result = "probleme";
    await assert.rejects(executeEntry({ ...next, issueLinks: [{ key: "fridge", issueId: original.id, findingKey: "fridge", outcome: "present", expectedVersion: 1 }] }), { code: 409 });
    const second = await executeEntry(next);
    assert.ok(second.collection === "roomInspections" && second.issue);
    assert.deepEqual(second.issue.roomFindings?.map(f => f.inventoryItem), [ref(replacement)]);
    assert.equal(findDuplicateOpenIssue(second.issue, [original]), undefined);
  });
}

test("Apps Script setup preserves old sheets; new tabs, photos and idempotent receipts work", () => {
  const { context, tables, files, call } = googleWorkbook();
  assert.equal(tables.get("Chambres")?.length, 86);
  tables.get("Chambres")!.push(["112", "ancien"], ["313", "ancien"]);
  context.setup(); context.setup();
  assert.deepEqual(tables.get("Chambres")!.slice(1).map(r => r[0]), rooms);
  assert.equal(new Set(tables.get("Chambres")!.slice(1).map(r => r[0])).size, 85);
  // Upgrade every historical room header without moving existing data columns.
  const roomTable = tables.get("Contrôles chambres")!;
  const roomHeader = [...roomTable[0]];
  roomTable.push(["old-history", "1", "old-date"]);
  for (const missingColumns of [1, 2, 3, 4]) {
    roomTable[0] = roomHeader.slice(0, -missingColumns);
    context.setup(); context.setup();
    assert.deepEqual(roomTable[0], roomHeader);
    assert.deepEqual(roomTable[1], ["old-history", "1", "old-date"]);
  }
  assert.equal(roomTable[0].at(-1), "Chambre encombrée d’affaires");
  roomTable.pop();
  const legacy = { id: createId(), version: 1, title: "Old issue" };
  assert.equal(call({ action: "commit", collection: "issues", expectedVersion: 0, record: legacy }).ok, true);
  const old = JSON.stringify(tables.get("Anomalies"));
  context.setup(); assert.equal(JSON.stringify(tables.get("Anomalies")), old);
  const entry = roomEntry();
  entry.checks.find(c => c.key === "taps")!.result = "probleme";
  const record = { ...entry, photosData: undefined, version: 1, updatedAt: new Date().toISOString(), submissionHash: "a".repeat(64), photoIds: [], photoId: null };
  const input = { action: "commitRoomInspectionV4", collection: "roomInspections", expectedVersion: 0, record, issue: roomIssue(record), photosData: ["data:image/jpeg;base64,YQ=="] };
  const result = call(input);
  assert.equal(result.ok, true, result.error);
  assert.equal(roomTable[1].at(-2), "Libre");
  assert.equal(roomTable[1].at(-1), "Non");
  assert.deepEqual(call(input), result);
  assert.equal(files.size, 1);
  assert.equal(call({ action: "photo", collection: "issues", issueId: entry.id, index: 0 }).data.base64, "YQ==");
  // A missing anomaly after an interrupted write is repaired by the same retry.
  tables.get("Anomalies")!.pop();
  assert.deepEqual(call(input), result);
  assert.equal(files.size, 1);
  assert.equal(call({ ...input, record: { ...input.record, submissionHash: "b".repeat(64) } }).code, 409);
  assert.equal(call({ action: "photo", collection: "roomInspections", issueId: entry.id, index: 0 }).data.base64, "YQ==");
  const fam = familyEntry(); fam.notes = "=IMPORTXML(test)";
  assert.equal(call({ action: "commitEntry", collection: "familyEvents", expectedVersion: 0, record: { ...fam, version: 1, submissionHash: "c".repeat(64) } }).ok, true);
  assert.equal(tables.get("Absences et départs")?.[1][7], "'=IMPORTXML(test)");
  const state = call({ action: "list" }).data;
  assert.equal(state.issues.length, 2); assert.equal(state.roomInspections.length, 1); assert.equal(state.familyEvents.length, 1);
  assert.equal(state.familyEvents[0].notes, fam.notes);
  assert.equal(state.roomInspections[0].occupied, true);
  assert.equal(state.roomInspections[0].checks.at(-1).key, "room_clutter");
  for (const collection of ["issues", "inspections", "roomInspections"]) assert.equal(call({ action: "deleteEntry", collection, id: fam.id }).ok, false);
  assert.equal(call({ action: "deleteEntry", collection: "familyEvents", id: "invalid" }).ok, false);
  assert.equal(call({ action: "deleteEntry", collection: "familyEvents", id: createId() }).code, 404);
  const departure = { ...familyEntry(), kind: "depart" };
  assert.equal(call({ action: "commitEntry", collection: "familyEvents", expectedVersion: 0, record: { ...departure, version: 1, submissionHash: "d".repeat(64) } }).ok, true);
  assert.equal(call({ action: "deleteEntry", collection: "familyEvents", id: departure.id }).ok, false);
  assert.equal(call({ action: "deleteEntry", collection: "familyEvents", id: fam.id }).data.deleted, true);
  assert.equal(call({ action: "deleteEntry", collection: "familyEvents", id: fam.id }).data.deleted, true);
  const after = call({ action: "list" }).data;
  assert.equal(after.familyEvents.length, 1);
  assert.equal(after.familyEvents[0].id, departure.id);
  assert.equal(after.deletedFamilyEventIds[0], fam.id);
  assert.equal(call({ action: "commitEntry", collection: "familyEvents", expectedVersion: 0, record: { ...fam, version: 1, submissionHash: "c".repeat(64) } }).code, 409);
  assert.equal(after.roomInspections.length, 1);
  assert.equal(JSON.stringify(tables.get("Anomalies")!.slice(0, 2)), old);
  // Work events share the durable receipt contract and enforce revisions under the script lock.
  const work = { type: "createWorkEvent", id: createId(), targetId: createId(), kind: "dailyTask", expectedRevision: 0, expectedPreviousEventId: null, date: today(), actor: "Marie", room: "", notes: "=clé", done: false, deleted: false, occurredAt: new Date().toISOString(), version: 1, submissionHash: "f".repeat(64), updatedAt: new Date().toISOString() };
  const saveWork = (record: object) => call({ action: "commitWorkEventV2", collection: "workEvents", expectedVersion: 0, record });
  const firstWork = saveWork(work);
  assert.equal(firstWork.ok, true, firstWork.error);
  assert.equal(tables.get("Suivi quotidien")?.[1][4], "'=clé");
  const completedWork = { ...work, id: createId(), expectedRevision: 1, expectedPreviousEventId: work.id, done: true };
  assert.equal(saveWork(completedWork).ok, true);
  assert.equal(saveWork({ ...work, id: createId(), expectedRevision: 1 }).code, 409);
  assert.deepEqual(saveWork(work), firstWork);
  assert.equal(saveWork({ ...work, submissionHash: "e".repeat(64) }).code, 409);
  const deletedWork = { ...completedWork, id: createId(), expectedRevision: 2, expectedPreviousEventId: completedWork.id, deleted: true };
  assert.equal(saveWork(deletedWork).ok, true);
  assert.equal(saveWork({ ...deletedWork, id: createId(), expectedRevision: 3, deleted: false }).code, 409);
  const familyComment = { ...work, id: createId(), targetId: departure.id, kind: "familyComment", room: departure.room, familyEventId: departure.id, done: undefined, deleted: undefined };
  assert.equal(saveWork(familyComment).ok, true);
  assert.equal(saveWork({ ...familyComment, id: createId(), targetId: createId(), familyEventId: fam.id }).code, 409);
  const availability = { ...work, id: createId(), targetId: "101", room: "101", kind: "roomAvailability", free: true, done: undefined, deleted: undefined };
  assert.equal(saveWork(availability).ok, true);
  context.setup();
  assert.equal(call({ action: "list" }).data.workEvents.length, 5);
  // The room-specific action deduplicates against manually reported anomalies under the same lock.
  const manualIssue = { id: createId(), version: 1, date: today(), title: "Robinet 120", description: "Mitigeur cassé", location: "Chambre 120", status: "en_cours", assignee: "Technicien", priority: "haute", photoIds: [], photoId: null };
  assert.equal(call({ action: "commit", collection: "issues", expectedVersion: 0, record: manualIssue }).ok, true);
  const duplicateEntry = { ...roomEntry(), room: "120", notes: "", checks: roomEntry().checks.map(c => ({ ...c, result: c.key === "taps" ? "probleme" as const : "ok" as const })) };
  const duplicateRecord = { ...duplicateEntry, version: 1, updatedAt: new Date().toISOString(), submissionHash: "e".repeat(64), photoIds: [], photoId: null };
  const duplicateInput = { action: "commitRoomInspectionV4", collection: "roomInspections", expectedVersion: 0, record: duplicateRecord, issue: roomIssue(duplicateRecord) };
  const duplicateReceipt = call(duplicateInput);
  assert.equal(duplicateReceipt.ok, true, duplicateReceipt.error);
  assert.equal(duplicateReceipt.data.issue, undefined);
  assert.deepEqual(duplicateReceipt.data.record.relatedIssueIds, [manualIssue.id]);
  assert.equal(duplicateReceipt.data.record.issueSyncVersion, 2);
  assert.deepEqual(call(duplicateInput), duplicateReceipt);
  assert.equal(call({ action: "list" }).data.issues.filter((i: { location: string }) => i.location === "Chambre 120").length, 1);
  // Preserve the recorded association even if the manual anomaly is resolved before a replay.
  assert.equal(call({ action: "commit", collection: "issues", expectedVersion: 1, record: { ...manualIssue, version: 2, status: "resolu" } }).ok, true);
  assert.deepEqual(call(duplicateInput), duplicateReceipt);
  assert.equal(call({ action: "list" }).data.issues.find((i: { id: string }) => i.id === manualIssue.id).status, "resolu");
});

test("Sheets commits room 323 and its issue updates together, and recovers a lost receipt", async t => {
  const book = googleWorkbook();
  const settings = ["STORAGE_DRIVER", "GOOGLE_SCRIPT_URL", "GOOGLE_API_TOKEN"].map(key => [key, process.env[key]] as const);
  t.after(() => settings.forEach(([key, value]) => { if (value === undefined) delete process.env[key]; else process.env[key] = value; }));
  process.env.STORAGE_DRIVER = "sheets";
  process.env.GOOGLE_SCRIPT_URL = "https://script.google.com/macros/s/atomic-test/exec";
  process.env.GOOGLE_API_TOKEN = "test-token";
  let incompleteReceipt = false;
  const actions: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string | URL | Request, options?: RequestInit) => {
    const request = JSON.parse(String(options?.body));
    actions.push(request.action);
    if (request.action === "list") return Response.json(book.call(request));
    assert.equal(request.action, "commitRoomInspectionV5");
    const reply = book.call(request);
    if (reply.ok && incompleteReceipt) delete reply.data.updatedIssues;
    return Response.json(reply);
  });
  const signal = (title: string) => {
    const id = createId();
    const issue = { id, version: 1, date: today(), title, description: title, location: "Chambre 323", status: "ouvert",
      assignee: "Marie", priority: "normale", photoIds: [] };
    assert.equal(book.call({ action: "commit", collection: "issues", record: issue, expectedVersion: 0 }).ok, true);
    return id;
  };
  const toilet = signal("Chasse d’eau bloquée"), heater = signal("Chauffage encombré");
  const entry = roomEntry();
  entry.room = "323";
  entry.schemaVersion = 7;
  entry.photosData = ["data:image/jpeg;base64,YQ=="];
  entry.checks.find(check => check.key === "radiator_clear")!.result = "probleme";
  entry.checks.find(check => check.key === "lights")!.result = "probleme";
  entry.issueLinks = [{ key: "damage", issueId: toilet, outcome: "resolved", expectedVersion: 1 },
    { key: "radiator_clear", issueId: heater, outcome: "present", expectedVersion: 1 }];
  const wrong = { ...entry, issueLinks: [{ ...entry.issueLinks[1], issueId: toilet, findingKey: "taps" }] };
  await assert.rejects(executeEntry(wrong), { code: 409, message: /ne correspond pas/ });
  assert.deepEqual(actions, ["list"], "the app must catch an unrelated target before sending it to an older Apps Script");
  const record = { ...entry, version: 1, updatedAt: new Date().toISOString(), submissionHash: "e".repeat(64), photoIds: [], photoId: null };
  assert.equal(book.call({ action: "commitRoomInspectionV4", collection: "roomInspections", record, expectedVersion: 0 }).code, 400);
  book.failNextBatch("reject");
  await assert.rejects(executeEntry(entry), { code: 503 });
  const before = book.call({ action: "list" }).data;
  assert.equal(before.roomInspections.length, 0);
  assert.deepEqual(before.issues.map((i: {version: number}) => i.version), [1, 1]);
  book.failNextBatch("loseReply");
  await assert.rejects(executeEntry(entry), { code: 503 });
  incompleteReceipt = true;
  await assert.rejects(executeEntry(entry), /suivi des anomalies/);
  incompleteReceipt = false;
  const receipt = await executeEntry(entry);
  assert.equal(receipt.collection, "roomInspections");
  if (receipt.collection !== "roomInspections") throw new Error("Expected room inspection");
  assert.equal(receipt.updatedIssues?.length, 2);
  assert.equal(receipt.record.issueAssociations?.length, 3);
  assert.deepEqual(receipt.issue?.roomFindings?.map(f => f.key), ["lights"]);
  assert.equal(book.files.size, 1);
  assert.deepEqual(await executeEntry(entry), receipt);
  const after = book.call({ action: "list" }).data;
  assert.equal(after.roomInspections.length, 1);
  assert.equal(after.issues.length, 3);
  assert.equal(after.issues[0].status, "resolu");
  assert.equal(after.issues[1].status, "ouvert");
  assert.deepEqual(after.issues.slice(0, 2).map((i: {history: {inspectionId: string}[]}) => i.history.map(event => event.inspectionId)), [[entry.id], [entry.id]]);
  const stale = { ...entry, id: createId(), issueLinks: entry.issueLinks.slice(1) };
  await assert.rejects(executeEntry(stale), { code: 409 });
  assert.deepEqual(book.call({ action: "list" }).data, after);
});

function mixedVisit(room = "108"): RoomEntry {
  const entry = roomEntry();
  for (const check of entry.checks) {
    if (["room_clutter", "radiator_clear", "leaks", "damage"].includes(check.key)) check.result = "probleme";
  }
  return { ...entry, schemaVersion: 9, room, bugs: "oui", notes: "Cafards près du lit. Bagages devant le chauffage.",
    problemDetails: [{ key: "damage", problemType: "electrical_socket", description: "Prise à gauche" }],
    extraProblems: [
      { id: createId(), problemType: "electrical_socket", description: "Prise à droite" },
      { id: createId(), problemType: "drain_blocked", description: "Lavabo bouché" },
    ], photosData: ["data:image/jpeg;base64,YQ=="] };
}

for (const driver of ["local", "sheets"]) {
  test(`one UUID per finding, independent resolution, recurrence and replay (${driver})`, async t => {
    const saved = { ...process.env };
    t.after(() => { process.env = saved; });
    process.env.STORAGE_DRIVER = driver;
    process.env.LOCAL_DATA_DIR = mkdtempSync(path.join(tmpdir(), "hotel-multi-"));
    const book = driver === "sheets" ? googleWorkbook() : undefined;
    const calls: string[] = [];
    if (book) {
      process.env.GOOGLE_SCRIPT_URL = "https://script.google.com/macros/s/test/exec";
      process.env.GOOGLE_API_TOKEN = "test-token";
      t.mock.method(globalThis, "fetch", async (_url: unknown, options: RequestInit) => {
        const request = JSON.parse(String(options.body));
        calls.push(request.action);
        return Response.json(book.call(request));
      });
    }
    const manual = createId();
    await execute({ type: "createIssue", id: manual, date: today(), actor: "Test", fields: {
      location: "Chambre 108", category: "Équipements", title: "Pied du lit cassé",
      description: "Pied du lit cassé", priority: "normale", assignee: "",
    } });
    const before = (await readState()).issues[0];
    const visit = mixedVisit();
    if (book) {
      book.failNextBatch("loseReply");
      await assert.rejects(executeEntry(visit), { code: 503 });
    }
    const receipt = await executeEntry(visit);
    assert.equal(receipt.collection, "roomInspections");
    if (book) assert.deepEqual(calls.slice(-2), ["commitRoomInspectionV7", "commitRoomInspectionV7"]);
    assert.deepEqual(await executeEntry(visit), receipt);
    const created = receipt.createdIssues!;
    assert.equal(created.length, 6);
    assert.equal(new Set(created.map(issue => issue.id)).size, 6);
    assert.ok(created.every(issue => issue.id !== visit.id && issue.roomFindings?.length === 1));
    assert.equal(hasInspectionCreations(receipt.record, undefined, created.slice(1)), false);
    assert.equal(hasInspectionCreations({ ...receipt.record, photoIds: [] }, undefined, created, visit), false);
    assert.equal(hasInspectionUpdates({ ...receipt.record, issueAssociations: [
      { ...receipt.record.issueAssociations![0], source: "existing" },
    ] }, [], []), false);
    assert.equal(created.filter(item => item.category === "Plomberie").length, 2);
    assert.equal(created.filter(item => item.category === "Électricité").length, 2);
    const state = await readState();
    assert.equal(state.issues.length, 7);
    assert.deepEqual(state.issues.find(issue => issue.id === manual), before);
    assert.equal(reportRows(state, "daily", today(), "room_clutter").length, 1);
    assert.equal(reportRows(state, "daily", today(), "technical").length, 6);
    const report = reportRows(state, "daily", today(), "complete");
    assert.equal(report.length, 8);
    assert.equal(report.filter(row => row.title.startsWith("Cafards")).length, 1);
    for (const issue of created) {
      assert.equal(reportPhotos(issue, state, today()).length, 1);
      assert.equal((await readPhoto(issue.id)).toString(), "a");
      assert.match(issue.description, /Bagages/);
    }
    assert.equal(reportPhotos(before, state, today()).length, 0);
    const heater = created.find(hasObstructedHeater)!;
    assert.equal(heater.priority, "critique");
    const socket = created.find(issue => issue.problemType === "electrical_socket")!;
    const repair: RoomEntry = { ...roomEntry(), room: visit.room, schemaVersion: 9,
      issueLinks: [{ key: "damage", issueId: socket.id, expectedVersion: 1, outcome: "resolved", findingKey: "damage" }] };
    await assert.rejects(executeEntry({ ...repair, issueLinks: [{ ...repair.issueLinks![0], key: "leaks" }] }), { code: 409 });
    if (book) {
      const rows = book.tables.get("Anomalies")!;
      rows.splice(1, 0, []);
      const row = rows.find(row => row[0] === socket.id)!;
      row[7] = "=1+2";
      row[23] = "colonne externe";
    }
    const conflict = await Promise.allSettled([executeEntry(repair), executeEntry({ ...repair, id: createId() })]);
    assert.equal(conflict.filter(result => result.status === "fulfilled").length, 1);
    const closed = await readState({ fresh: true });
    assert.equal(closed.issues.filter(issue => issue.status === "resolu").length, 1);
    assert.equal(closed.issues.find(issue => issue.id === socket.id)?.version, 2);
    assert.deepEqual(closed.issues.find(issue => issue.id === heater.id), heater);
    assert.equal(closed.roomInspections?.length, 2);
    const replay = await executeEntry(visit);
    assert.equal(replay.collection, "roomInspections");
    assert.equal(replay.createdIssues?.find(issue => issue.id === socket.id)?.status, "resolu");
    if (book) {
      const row = book.tables.get("Anomalies")!.find(row => row[0] === socket.id)!;
      assert.equal(row[7], "=1+2");
      assert.equal(row[23], "colonne externe");
      assert.equal(book.context.cleanResolvedIssuePhotos(), 0);
      assert.equal(book.files.size, 1);
    }
    const recurrence = roomEntry();
    recurrence.schemaVersion = 9;
    recurrence.room = visit.room;
    recurrence.problemDetails = visit.problemDetails;
    recurrence.checks.find(item => item.key === "damage")!.result = "probleme";
    const newVisit = await executeEntry(recurrence);
    assert.equal(newVisit.collection, "roomInspections");
    assert.equal(newVisit.createdIssues?.length, 1);
    assert.notEqual(newVisit.createdIssues![0].id, socket.id);
    const other = await executeEntry(mixedVisit("110"));
    assert.equal(other.collection, "roomInspections");
    assert.equal(other.createdIssues?.length, 6);
    assert.equal((await readState({ fresh: true })).issues.length, 14);
  });
}

test("a delayed visit cannot undo a later repair or reassign another issue", async t => {
  const saved = { ...process.env };
  t.after(() => { process.env = saved; });
  process.env.STORAGE_DRIVER = "local";
  process.env.LOCAL_DATA_DIR = mkdtempSync(path.join(tmpdir(), "hotel-delay-"));
  const visit = roomEntry();
  visit.schemaVersion = 9;
  visit.date = "2024-01-01";
  visit.checks.find(item => item.key === "leaks")!.result = "probleme";
  const first = await executeEntry(visit);
  assert.equal(first.collection, "roomInspections");
  const leak = first.createdIssues![0];
  const repair: RoomEntry = { ...roomEntry(), schemaVersion: 9, date: "2024-01-03",
    issueLinks: [{ key: "leaks", issueId: leak.id, outcome: "resolved", expectedVersion: 1 }] };
  await executeEntry(repair);
  const delayed = { ...visit, id: createId(), date: "2024-01-02" };
  await assert.rejects(executeEntry(delayed), { code: 409, message: /postérieure/ });
  assert.deepEqual((await readState()).issues.map(issue => issue.status), ["resolu"]);
  const next = await executeEntry({ ...visit, id: createId(), date: "2024-01-04" });
  assert.equal(next.collection, "roomInspections");
  const distinct = await executeEntry({ ...visit, id: createId(), date: "2024-01-05", distinctProblemKeys: ["leaks"] });
  assert.equal(distinct.collection, "roomInspections");
  assert.deepEqual(distinct.createdIssues![0].distinctFromIssueIds, [next.createdIssues![0].id]);
  assert.equal((await readState()).issues.length, 3);
});

test("Google entry save uses one request and requires a matching receipt", async () => {
  process.env.STORAGE_DRIVER = "sheets";
  process.env.GOOGLE_SCRIPT_URL = "https://script.google.com/macros/s/test/exec";
  process.env.GOOGLE_API_TOKEN = "test-token";
  const original = globalThis.fetch; const actions: string[] = [];
  globalThis.fetch = async (_url, options) => { const input = JSON.parse(options!.body as string); actions.push(input.action); return Response.json({ ok: true, data: { collection: input.collection, record: input.record } }); };
  try {
    await executeEntry(familyEntry()); assert.deepEqual(actions, ["commitEntry"]);
    globalThis.fetch = async () => Response.json({ ok: true, data: {} });
    await assert.rejects(executeEntry(familyEntry()), { code: 503 });
  } finally { globalThis.fetch = original; }
});

test("a stale refresh cannot remove an acknowledged entry, and storage modes stay separate", () => {
  const record = { ...familyEntry(), version: 1, submissionHash: "hash", updatedAt: "now" };
  const current = { mode: "sheets", issues: [], inspections: [], familyEvents: [record] };
  const stale = { mode: "sheets", issues: [], inspections: [], familyEvents: [] };
  assert.equal(mergeHotel(current, stale).familyEvents.length, 1);
  assert.equal(mergeHotel(current, current).familyEvents.length, 1);
  assert.equal(mergeHotel(current, { ...stale, mode: "local" }).familyEvents.length, 0);
});

test("local absence deletion is selective, idempotent and prevents resurrection", async () => {
  process.env.STORAGE_DRIVER = "local";
  process.env.LOCAL_DATA_DIR = mkdtempSync(path.join(tmpdir(), "hotel-delete-"));
  const absence = familyEntry(), departure = { ...familyEntry(), kind: "depart" as const }, other = familyEntry();
  await executeEntry(absence); await executeEntry(departure); await executeEntry(other); await executeEntry(roomEntry());
  for (const input of [{ collection: "issues", id: absence.id }, { collection: "familyEvents", id: "invalid" }, { collection: "familyEvents", id: departure.id }]) await assert.rejects(deleteAbsence(input));
  await assert.rejects(deleteAbsence({ collection: "familyEvents", id: createId() }), { code: 404 });
  const stale = { ...await readState(), mode: "local" };
  assert.deepEqual(await deleteAbsence({ collection: "familyEvents", id: absence.id }), { deleted: true, id: absence.id });
  await deleteAbsence({ collection: "familyEvents", id: absence.id });
  const after = { ...await readState(), mode: "local" };
  assert.deepEqual(after.familyEvents?.map(r => r.id), [departure.id, other.id]);
  assert.equal(after.roomInspections?.length, 1);
  assert.equal(mergeHotel(after, stale).familyEvents?.some(r => r.id === absence.id), false);
  assert.equal(mergeHotel(stale, after).familyEvents?.some(r => r.id === absence.id), false);
  await assert.rejects(executeEntry(absence), { code: 409 });
});
test("Google deletion invalidates cached state and requires an explicit matching receipt", async () => {
  process.env.STORAGE_DRIVER = "sheets";
  process.env.GOOGLE_SCRIPT_URL = "https://script.google.com/macros/s/delete-test/exec";
  process.env.GOOGLE_API_TOKEN = "test-token";
  const original = globalThis.fetch, entry = familyEntry(); let deleted = false, lists = 0;
  globalThis.fetch = async (_url, options) => {
    const input = JSON.parse(options!.body as string);
    if (input.action === "list") { lists++; return Response.json({ ok: true, data: { issues: [], inspections: [], familyEvents: deleted ? [] : [entry] } }); }
    assert.equal(input.action, "deleteEntry"); deleted = true;
    return Response.json({ ok: true, data: { deleted: true, id: input.id } });
  };
  try {
    assert.equal((await readState()).familyEvents?.length, 1);
    await deleteAbsence({ collection: "familyEvents", id: entry.id });
    assert.equal((await readState()).familyEvents?.length, 0); assert.equal(lists, 2);
    globalThis.fetch = async () => Response.json({ ok: true, data: {} });
    await assert.rejects(deleteAbsence({ collection: "familyEvents", id: entry.id }), { code: 502 });
  } finally { globalThis.fetch = original; }
});

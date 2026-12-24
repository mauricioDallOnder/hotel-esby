import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import type { CollectiveRequest } from "../lib/collective";
import { collectiveOperation } from "../lib/storage";

const token = "test-collective-token";
const employee = { actor: "Agent test", actorId: "test-agent", direction: false };
const director = { actor: "Direction test", actorId: "test-director", direction: true };
const stayId = randomUUID(), id = randomUUID();
const arrival = {
  id: stayId, version: 1, kind: "roomAvailability", room: "210", free: false, guestName: "Séjour fictif",
  expectedRevision: 0, date: "2026-12-01", occupancyImportId: randomUUID(), stayUntil: "2026-12-31",
};
const create: CollectiveRequest = {
  type: "create", id, stayId, room: "210", occurredAt: "2026-12-04T20:30", categories: ["running", "children"],
  interventions: ["verbal", "family"], status: "pending", origin: "direct", description: "Note confidentielle fictive",
};

// Only the Apps Script services are simulated. Exercise the generated JS, the actual
// table headers, JSON chunks, version checks, and update-in-place logic in Code.gs.
function workbook() {
  const sheets = new Map<string, string[][]>();
  let locked = false, inRegister = false, locks = 0, flushes = 0;
  function sheet(name: string) {
    const cells = sheets.get(name)!;
    return {
      getMaxColumns: () => 52, setFrozenRows() {}, hideColumns() {},
      getLastRow: () => cells.length,
      getRange(r: number, c: number, h: number, w: number) {
        if (inRegister) assert.ok(locked);
        const range = {
          getValues: () => Array.from({ length: h }, (_, i) =>
            Array.from({ length: w }, (_, j) => cells[r - 1 + i]?.[c - 1 + j] ?? "")),
          setValues(values: string[][]) {
            values.forEach((row, i) => row.forEach((v, j) => { (cells[r - 1 + i] ||= [])[c - 1 + j] = v; }));
            return range;
          },
          setNumberFormat: () => range, setFontWeight: () => range, setBackground: () => range, setFontColor: () => range,
        };
        return range;
      },
    };
  }
  const book = {
    getSheetByName: (name: string) => sheets.has(name) ? sheet(name) : null,
    insertSheet(name: string) { sheets.set(name, []); return sheet(name); },
  };
  const ctx = vm.createContext({
    PropertiesService: { getScriptProperties: () => ({ getProperty: (key: string) => key === "API_TOKEN" ? token : null }) },
    ContentService: { MimeType: { JSON: "json" }, createTextOutput: (s: string) => ({ setMimeType: () => JSON.parse(s) }) },
    LockService: { getScriptLock: () => ({
      waitLock() { assert.equal(locked, false); locked = true; locks++; },
      hasLock: () => locked, releaseLock() { locked = false; },
    }) },
    SpreadsheetApp: { openById: () => book, flush() { if (inRegister) { assert.ok(locked); flushes++; } } },
    Utilities: { getUuid: randomUUID, formatDate(_date: Date, zone: string) {
      assert.equal(zone, "Europe/Paris");
      return "2026-12-22T09:30";
    } },
  });
  vm.runInContext(readFileSync("google-apps-script/Code.gs", "utf8"), ctx);
  const seed = (record: object) => ctx.writeRecord_("workEvents", record, true, null);
  seed(arrival);

  function post(input: Record<string, unknown>) {
    inRegister = input.action === "collectiveV1";
    const response = ctx.doPost({ postData: { contents: JSON.stringify(input) } });
    inRegister = false;
    assert.equal(locked, false);
    return response;
  }
  return {
    post, seed, table: () => sheets.get("Vie collective"), calls: () => ({ locks, flushes }),
    call: (command: CollectiveRequest, user = employee) => post({ action: "collectiveV1", command, user, token }),
  };
}

test("collectiveV1 checks the token before touching the register and keeps it outside generic Sheets operations", () => {
  const db = workbook();
  for (const invalid of [undefined, "invalid"]) {
    const response = db.post({ action: "collectiveV1", command: create, user: director, token: invalid });
    assert.equal(response.code, 401);
    assert.doesNotMatch(JSON.stringify(response), /confidentielle|Séjour fictif/);
  }
  for (const action of ["list", "commit", "commitEntry", "deleteEntry"])
    assert.equal(db.post({ action, collection: "collective", token }).code, 400);
  assert.deepEqual(db.calls(), { locks: 0, flushes: 0 });
  assert.equal(db.table(), undefined);
  assert.equal(db.call(create, { ...employee, actorId: "" }).code, 403);
  assert.equal(db.call({ ...create, occurredAt: "2026-12-22T09:31" }).code, 400);
  assert.equal(db.call({ ...create, occurredAt: "2026-11-30T23:59" }).code, 409);
  assert.equal(db.call({ ...create, room: "312" }).code, 409);
  assert.equal(db.calls().flushes, 0);
});

test("Sheets adapter persists one confidential row under lock, handles retries, follows up and checks export versions", async t => {
  const db = workbook();
  const config = {
    STORAGE_DRIVER: "sheets", GOOGLE_SCRIPT_URL: "https://script.google.com/macros/s/collective-test/exec",
    GOOGLE_API_TOKEN: token, COLLECTIVE_RETENTION_DAYS: "",
  };
  for (const key of Object.keys(config)) {
    const value = process.env[key];
    t.after(() => { if (value === undefined) delete process.env[key]; else process.env[key] = value; });
  }
  Object.assign(process.env, config);
  t.mock.method(globalThis, "fetch", async (url: string, opts: RequestInit) => {
    assert.equal(url, config.GOOGLE_SCRIPT_URL);
    assert.equal(opts.method, "POST");
    assert.equal(opts.cache, "no-store");
    return Response.json(db.post(JSON.parse(String(opts.body))));
  });
  const first = await collectiveOperation(create, employee);
  assert.ok("observations" in first);
  assert.equal(first.observations[0].actor, employee.actor);
  assert.equal(first.observations[0].createdAt, "2026-12-22T09:30");
  assert.doesNotMatch(JSON.stringify(first), /Séjour fictif|audit|test-agent|test-collective-token/);
  assert.deepEqual(await collectiveOperation(create, employee), first);
  assert.deepEqual(db.calls(), { locks: 2, flushes: 1 });
  const table = db.table()!;
  assert.equal(table.length, 2);
  assert.doesNotMatch(table[1].slice(0, 10).join(" "), /confidentielle|Agent test/);
  assert.doesNotMatch(JSON.stringify(db.post({ action: "list", token }).data), /confidentielle|collective/);
  await assert.rejects(collectiveOperation({ ...create, description: "Autre saisie" }, employee), { code: 409 });
  await collectiveOperation({ type: "follow", id, version: 1, notes: "Suivi fictif", interventions: ["none"], status: "ongoing" }, employee);
  const saved = await collectiveOperation({ type: "list" }, director);
  assert.ok("observations" in saved);
  assert.equal(saved.observations.length, 1);
  assert.equal(saved.observations[0].description, create.description);
  assert.equal(saved.observations[0].followUps[0].notes, "Suivi fictif");
  assert.equal(saved.observations[0].version, 2);
  assert.equal(table.length, 2);
  await assert.rejects(collectiveOperation({ type: "export", stayId, versions: [{ id, version: 1 }] }, employee), { code: 409 });
  assert.deepEqual(await collectiveOperation({ type: "export", stayId, versions: [{ id, version: 2 }] }, employee), { authorized: true });
  await assert.rejects(collectiveOperation({ type: "delete", id, version: 2 }, employee), { code: 403 });
  await collectiveOperation({ type: "delete", id, version: 2 }, director);
  assert.doesNotMatch(JSON.stringify(table), /confidentielle|Suivi fictif/);
  assert.deepEqual(db.call({ type: "list" }).data.observations, []);
  assert.equal(db.calls().flushes, 3);
});

test("a replacement stay never exposes the prior report, even via export, and damaged rows fail closed", () => {
  const db = workbook();
  assert.equal(db.call(create).ok, true);
  db.seed({ ...arrival, id: randomUUID(), expectedRevision: 1, expectedPreviousEventId: stayId, occupancyImportId: randomUUID(),
    date: "2026-12-15", guestName: "Autre séjour fictif" });
  for (const user of [employee, director]) {
    const active = db.call({ type: "list" }, user).data;
    assert.notEqual(active.stays[0].id, stayId);
    assert.deepEqual(active.observations, []);
    assert.ok(!("archiveIndex" in active));
  }
  const overview = { type: "list", includeArchives: true } as const;
  assert.equal(db.call(overview, employee).code, 403);
  assert.equal(db.call({ ...overview, room: "210" }, director).code, 403);
  const indexed = db.call(overview, director).data;
  assert.equal(indexed.archiveIndex.length, 1);
  assert.equal(indexed.archiveIndex[0].stayId, stayId);
  assert.doesNotMatch(JSON.stringify(indexed), /confidentielle|Séjour fictif|Agent test|audit|test-agent/);
  assert.equal(db.call({ type: "archive", stayId }).code, 403);
  assert.equal(db.call({ type: "export", stayId, versions: [{ id, version: 1 }] }).code, 403);
  assert.equal(db.call({ type: "archive", stayId }, director).data.observations[0].description, create.description);
  const table = db.table()!;
  table.push([...table[1]]);
  const response = db.call({ type: "list" }, director);
  assert.equal(response.code, 503);
  assert.doesNotMatch(JSON.stringify(response), /confidentielle|Séjour fictif|test-collective-token/);
  assert.equal(db.calls().flushes, 1);
});

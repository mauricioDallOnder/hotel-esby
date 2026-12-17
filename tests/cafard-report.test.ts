import assert from "node:assert/strict";
import test from "node:test";
import { cafardReportRows, cafardReportSummary } from "../lib/cafardReport";
import type { Issue, State } from "../lib/domain";
import { reportPeriodEnd, reportRows } from "../lib/reportData";
import type { RoomInspection, WorkEvent } from "../lib/rooms";

const day = "2026-11-09";
const stamp = day + "T12:00:00.000Z";
function inspection(patch: Partial<RoomInspection> = {}): RoomInspection {
  return {
    type: "createRoomInspection", id: crypto.randomUUID(), version: 1, date: day, room: "203", actor: "Camille",
    updatedAt: stamp, inspectedAt: stamp, submissionHash: "test", checks: [], condition: "bon",
    carpet: "ok", carpetNotes: "", microwave: "non", bugs: "oui", notes: "Cafards près de la porte.",
    photoId: null, photoIds: ["control-photo"], ...patch,
  };
}
function followup(patch: Partial<WorkEvent> = {}): WorkEvent {
  return {
    type: "createWorkEvent", id: crypto.randomUUID(), targetId: "203", room: "203", kind: "cafardFollowup",
    date: day, occurredAt: stamp, updatedAt: stamp, expectedRevision: 0, version: 1, submissionHash: "test",
    actor: "Alex", cafardStatus: "resolu", detectedOn: "2026-11-06", resolvedOn: day,
    treatedOn: "2026-11-07", product: "Gel", notes: "Contrôle terminé.", ...patch,
  };
}
function legacy(patch: Partial<Issue> = {}): Issue {
  return {
    id: crypto.randomUUID(), version: 1, room: "203", location: "Chambre 203", title: "Cafards présents",
    description: "Blattes près de la porte.", category: "Autre", date: "2026-11-05",
    status: "ouvert", priority: "normale", assignee: "", reportedBy: "Camille", photoId: null,
    history: [], photoIds: ["legacy-photo"], createdAt: "2026-11-05T10:00:00Z", updatedAt: stamp, ...patch,
  };
}

test("one current case replaces only legacy pest-only issues and retains each original attachment once", () => {
  const old = legacy();
  const mixed = legacy({ title: "Contrôle regroupé", roomFindings: [
    { key: "bugs", label: "Cafards" }, { key: "taps", label: "Robinet cassé" },
  ] });
  const legacyOnlyRoom = legacy({ room: "201", location: "Chambre 201" });
  const control = inspection({ photoIds: ["legacy-photo", "control-photo"], relatedIssueIds: [old.id] });
  const unrelated = inspection({ bugs: "non", photoIds: ["unrelated-photo"] });
  const future = inspection({ date: "2026-11-10", photoIds: ["future-photo"] });
  const state: State = { issues: [old, mixed, legacyOnlyRoom], roomInspections: [control, unrelated, future], inspections: [] };
  const before = structuredClone(state);
  const { rows, replacedIssueIds, mixedIssueIds } = cafardReportRows(state, day, day, "complete");
  assert.deepEqual(replacedIssueIds, new Set([old.id, legacyOnlyRoom.id]));
  assert.deepEqual([...mixedIssueIds], [mixed.id]);
  assert.deepEqual(rows.map(row => row.issue.room), ["201", "203"]);
  assert.equal(rows[0].issue.id, "cafards:" + legacyOnlyRoom.id);
  assert.equal(rows[1].status, "ouvert");
  assert.deepEqual(rows[1].photos?.map(({ sourceId, index, collection }) => [sourceId, index, collection]),
    [[old.id, 0, "issues"], [control.id, 1, "roomInspections"]]);
  for (const scope of ["technical", "room_clutter"] as const) {
    assert.deepEqual(cafardReportRows(state, day, day, scope), { rows: [], replacedIssueIds: new Set(), mixedIssueIds: new Set() });
  }
  assert.deepEqual(state, before);
});

test("resolved reports use the recorded resolution date and later room observations reopen the case", () => {
  const state: State = { issues: [], inspections: [], workEvents: [followup()],
    roomInspections: [inspection({ date: "2026-11-10", inspectedAt: "2026-11-10T11:00:00Z" })] };
  assert.equal(cafardReportRows(state, "2026-11-08", "2026-11-08", "complete").rows.length, 0);
  assert.equal(cafardReportRows(state, day, day, "all").rows.length, 0);
  const [resolved] = cafardReportRows(state, day, day, "resolved").rows;
  assert.equal(resolved.status, "resolu");
  assert.match(resolved.description, /Résolu le 09\/11\/2026 · Alex/);
  assert.match(resolved.description, /Contrôle terminé/);
  assert.equal(cafardReportRows(state, "2026-11-10", "2026-11-10", "resolved").rows.length, 0);
  assert.equal(cafardReportRows(state, "2026-11-10", "2026-11-10", "complete").rows[0].status, "ouvert");
  assert.equal(cafardReportRows({ ...state, roomInspections: [] }, "2026-12-01", "2026-12-31", "resolved").rows.length, 0);
});

test("a later legacy resolution cannot change a historical room report", () => {
  const old = legacy({ history: [{
    at: "2026-11-10T14:00:00Z", actor: "Alex", note: "Aucun cafard observé.", assignee: "", status: "resolu", priority: "normale",
  }] });
  const state: State = { issues: [old], inspections: [], roomInspections: [inspection()] };
  const [pending] = cafardReportRows(state, day, day, "all").rows;
  assert.equal(pending.status, "ouvert");
  assert.doesNotMatch(pending.description, /Aucun cafard/);
});

test("a treatment with an unknown detection date keeps the date of the observation unknown", () => {
  const treatment = followup({ cafardStatus: "traite", detectedOn: null, resolvedOn: null });
  const [row] = cafardReportRows({ issues: [], inspections: [], workEvents: [treatment] }, day, day, "all").rows;
  assert.equal(row.issue.date, "");
  assert.match(row.description, /Dernier suivi le 09\/11\/2026/);
});

test("the pending list and management report use the actual room status of a legacy-only treatment", () => {
  const old = legacy({ status: "resolu", history: [
    { at: "2026-11-06T09:30:00Z", actor: "Alex", note: "Gel appliqué.", assignee: "", status: "resolu", priority: "normale" },
    { at: "2026-11-18T09:30:00Z", actor: "Camille", note: "Aucun cafard détecté.", assignee: "", status: "resolu", priority: "normale" },
  ] });
  const state = { issues: [old], inspections: [] };
  const [pending] = reportRows(state, "daily", "2026-11-12", "all");
  assert.equal(pending.cafard?.status, "a_verifier");
  assert.equal(pending.cafard?.due, false);
  assert.match(pending.description, /Vérification prévue le 13\/11\/2026/);
  const rows = reportRows(state, "daily", "2026-11-13", "cafards");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].cafard?.due, true);
  assert.match(rows[0].description, /Dernier suivi le 06\/11\/2026 · Alex/);
  assert.doesNotMatch(rows[0].description, /Aucun cafard/);
  assert.equal(reportRows(state, "daily", "2026-11-18", "all").length, 0);
  const [resolved] = reportRows(state, "monthly", "2026-11", "cafards");
  assert.match(resolved.description, /Résolu le 18\/11\/2026 · Camille/);
  assert.equal(reportRows(state, "monthly", "2026-12", "cafards")[0].cafard?.status, "resolu");
  assert.equal(reportPeriodEnd("monthly", "2026-11", "2026-11-12"), "2026-11-12");
});

test("a recurrence uses the new detection date and photos, including after a same-day resolution", () => {
  const first = inspection({ inspectedAt: "2026-11-09T08:30:00Z", photoIds: ["earlier"] });
  const second = inspection({ inspectedAt: "2026-11-09T15:00:00Z", photoIds: ["new"], notes: "Nouvelle détection." });
  const prior = inspection({ date: "2026-11-06", inspectedAt: "2026-11-06T09:00:00Z", photoIds: ["older"] });
  const state: State = { issues: [], inspections: [], workEvents: [followup()], roomInspections: [first, second, prior] };
  for (const scope of ["cafards", "complete", "all"] as const) {
    const [row] = reportRows(state, "daily", day, scope);
    assert.equal(row.issue.date, day);
    assert.equal(row.issue.id, "cafards:" + second.id);
    assert.equal(row.cafard?.recurrent, true);
    assert.equal(row.cafard?.dueOn, null);
    assert.match(row.description, /Récidive le 09\/11\/2026/);
    assert.match(row.description, /Application antérieure le 07\/11\/2026 · Gel/);
    assert.deepEqual(row.photos?.map(photo => photo.photoId), scope === "cafards" ? [] : ["new"]);
  }
});

test("management reports separate rooms from shared areas and keep unrelated repairs out of the case", () => {
  const mixed = legacy({ room: "202", location: "Chambre 202", description: "Cafards\nRobinet à réparer",
    roomFindings: [{ key: "bugs", label: "Cafards" }, { key: "taps", label: "Robinet à réparer" }] });
  const common = legacy({ room: undefined, location: "Hall", title: "Blattes dans le hall" });
  const treatment = followup({ targetId: "205", room: "205", cafardStatus: "traite", resolvedOn: null, notes: "Gel." });
  const state = { issues: [mixed, common], inspections: [], workEvents: [followup(), treatment] };
  const rows = reportRows(state, "monthly", "2026-11", "cafards");
  assert.deepEqual(rows.map(row => row.issue.location), ["Chambre 202", "Chambre 203", "Chambre 205", "Hall"]);
  assert.doesNotMatch(rows.map(row => row.description).join("\n"), /Robinet/);
  assert.deepEqual(cafardReportSummary(rows).metrics.map(metric => metric.count), [2, 1, 0, 1]);
  assert.equal(cafardReportSummary(rows).other, 1);
  const all = reportRows(state, "monthly", "2026-11", "complete");
  assert.equal(all.filter(row => row.issue.room === "202").length, 2);
  assert.equal(all.filter(row => row.issue.id === mixed.id && row.description.includes("Robinet")).length, 1);
  assert.equal(all.filter(row => row.issue.room === "202" && row.description.includes("Cafards")).length, 1);
});

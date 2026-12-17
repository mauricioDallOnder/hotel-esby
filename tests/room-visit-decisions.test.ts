import assert from "node:assert/strict";
import { test } from "node:test";
import { applyCommand, createId, type Issue } from "../lib/domain";
import { planRoomIssue, prepareRoomInspection } from "../lib/roomIssueMatching";
import { hasInspectionCreations, hasInspectionUpdates } from "../lib/roomInspectionReceipt";
import { roomChecks, roomEntrySchema, roomFindings, roomIssue, roomProblems, roomVisitChanges, type RoomEntry, type RoomInspection } from "../lib/rooms";

const date = (day: number) => `2026-01-${day}`;
function visit(day: number, answers: Record<string, string>, patch: Partial<RoomEntry> = {}): RoomInspection {
  const values = roomEntrySchema.parse({
    type: "createRoomInspection", schemaVersion: 9, room: "101", date: date(day), actor: "Test", id: createId(),
    inspectedAt: date(day) + "T09:00:00Z", condition: "bon", occupied: true, microwave: "non", microwaveCleaning: null,
    fridgeCleaning: "propre", bugs: "non", photosData: [], carpet: "ok", carpetNotes: "", notes: "",
    checks: roomChecks.map(({ key }) => ({ key, result: answers[key] || "ok" })), ...patch,
  });
  return { ...values, version: 1, updatedAt: date(day) + "T12:00:00Z", submissionHash: "a".repeat(64), photoIds: [], photoId: null };
}
function save(record: RoomInspection, issues: Issue[] = []) {
  return prepareRoomInspection(roomIssue(record), record, issues);
}
function repair(day: number, issue: Issue, key: string) {
  return save(visit(day, {}, { issueLinks: [{ key, issueId: issue.id, expectedVersion: issue.version,
    findingKey: key, outcome: "resolved" }] }), [issue]).updatedIssues[0];
}

test("a repeated problem on a single visit is caught before assigning IDs, while different locations are valid", () => {
  const leak = { problemType: "water_leak", description: "À côté du lavabo" };
  const duplicate = { id: createId(), ...leak, description: "a cote du LAVABO." };
  const details = [{ key: "leaks" as const, ...leak }];
  const repeated = visit(10, { leaks: "probleme" }, { problemDetails: details, extraProblems: [duplicate] });
  assert.throws(() => save(repeated), /Doublon possible/);
  assert.equal(repeated.issueSyncVersion, undefined);
  assert.throws(() => save(visit(10, {}, { extraProblems: [duplicate, { ...leak, id: createId() }] })), /Doublon possible/);
  const two = visit(10, { leaks: "probleme" }, { problemDetails: details, extraProblems: [{ ...duplicate, description: "Près des WC" }] });
  assert.equal(save(two).createdIssues?.length, 2);
});

test("notes and other repairs do not move the resolution date, including old grouped issues", () => {
  const first = save(visit(10, { leaks: "probleme" })).createdIssues![0];
  const repaired = repair(11, first, "leaks");
  const change = applyCommand({ issues: [repaired], inspections: [] }, {
    type: "updateIssue", id: repaired.id, version: repaired.version, actor: "Test", status: "resolu",
    fields: repaired, note: "Facture reçue",
  }, date(13) + "T10:00:00Z");
  assert.equal(change.collection, "issues");
  assert.equal(save(visit(12, { leaks: "probleme" }), [change.record]).createdIssues?.length, 1);
  const grouped = save(visit(10, { leaks: "probleme", lights: "probleme" }, { schemaVersion: 8 })).issue!;
  const closed = repair(13, repair(11, grouped, "leaks"), "lights");
  assert.equal(save(visit(12, { leaks: "probleme" }), [closed]).createdIssues?.length, 1);
  assert.throws(() => save(visit(12, { lights: "probleme" }), [closed]), /postérieure/);
});

test("a same-day recurrence compares the actual visit time with the repair, regardless of synchronization time", () => {
  const repaired = repair(11, save(visit(10, { leaks: "probleme" })).createdIssues![0], "leaks");
  const leakAt = (time: string) => save(visit(11, { leaks: "probleme" }, { inspectedAt: date(11) + "T" + time + ":00:00Z" }), [repaired]);
  assert.throws(() => leakAt("08"), /postérieure/);
  assert.equal(leakAt("10").createdIssues?.length, 1);
});

test("reopening and repairing the same fitting resets the reference date", () => {
  const repaired = repair(11, save(visit(10, { leaks: "probleme" })).createdIssues![0], "leaks");
  const reopened = applyCommand({ issues: [repaired], inspections: [] }, {
    type: "updateIssue", id: repaired.id, version: repaired.version, actor: "Test", status: "ouvert",
    fields: repaired, note: "Nouvelle fuite",
  }, date(12) + "T10:00:00Z");
  assert.equal(reopened.collection, "issues");
  const closedAgain = repair(14, reopened.record, "leaks");
  assert.throws(() => save(visit(13, { leaks: "probleme" }), [closedAgain]), /postérieure/);
  assert.equal(save(visit(15, { leaks: "probleme" }), [closedAgain]).createdIssues?.length, 1);
});

for (const key of ["smoke", "door_closer"] as const) {
  test(`absent ${key} is history-only unless explicitly reported, preserves absence, links and resolves`, () => {
    const answers = { [key]: "absent", bed: "probleme" };
    const original = visit(10, answers);
    assert.equal(roomProblems(original).length, 2);
    assert.equal(roomFindings(original).length, 0);
    const record = visit(11, answers, { reportedAbsences: [key], notes: "Cafards près du lit", bugs: "oui" });
    const created = save(record).createdIssues!;
    assert.equal(created.length, 1);
    assert.match(created[0].title, /absent/);
    assert.equal(hasInspectionCreations(record, undefined, created), true);
    const repeated = visit(12, answers, { reportedAbsences: [key] });
    const suggestion = planRoomIssue(roomIssue(repeated), repeated, created);
    assert.equal(suggestion.associations[0].issueId, created[0].id);
    assert.equal(suggestion.associations[0].source, "existing");
    const link = { key, issueId: created[0].id, outcome: "present" as const, expectedVersion: 1, findingKey: key };
    const confirmation = visit(12, answers, { reportedAbsences: [key], issueLinks: [link] });
    const next = save(confirmation, created);
    assert.equal(next.createdIssues?.length, 0);
    assert.equal(next.updatedIssues[0].status, "ouvert");
    assert.equal(hasInspectionUpdates(confirmation, next.updatedIssues), true);
    assert.equal(confirmation.checks.find(item => item.key === key)?.result, "absent");
    assert.equal(repair(13, next.updatedIssues[0], key).status, "resolu");
    assert.throws(() => visit(12, answers, { issueLinks: [link] }));
    assert.throws(() => visit(12, {}, { reportedAbsences: [key] }));
    assert.throws(() => visit(12, answers, { reportedAbsences: [key], issueLinks: [{ ...link, outcome: "resolved" }] }));
  });
}

test("history details compare equipment, general condition, pest observations and cleaning", () => {
  const current = visit(12, { smoke: "absent" }, { condition: "mauvais", bugs: "oui", fridgeCleaning: "sale" });
  const changes = roomVisitChanges(visit(11, {}), current);
  assert.equal(changes.length, 4);
  assert.ok(changes.some(change => change.includes("Aucun → Détectés")));
  assert.ok(changes.some(change => change.includes("Oui / OK → Absent")));
  assert.deepEqual(roomVisitChanges(current, current), []);
});

import assert from "node:assert/strict";
import test from "node:test";
import type { Issue, State } from "../lib/domain";
import { reportRows, reportSummary } from "../lib/reportData";
import type { RoomInspection, WorkEvent } from "../lib/rooms";

const first = "2026-11-18", treated = "2026-11-19", closed = "2026-11-26", next = "2026-12-03";
const noon = (day: string) => day + "T12:00:00Z";
function control(day: string, notes: string, patch: Partial<RoomInspection> = {}): RoomInspection {
  return {
    type: "createRoomInspection", id: crypto.randomUUID(), room: "203", date: day, inspectedAt: noon(day),
    version: 1, updatedAt: noon(day), submissionHash: "sample", actor: "Camille", checks: [], condition: "bon",
    carpet: "ok", carpetNotes: "", microwave: "non", bugs: "oui", notes, photoId: "image", photoIds: ["image"], ...patch,
  };
}
function visit(day: string, patch: Partial<WorkEvent> = {}): WorkEvent {
  return {
    type: "createWorkEvent", id: crypto.randomUUID(), targetId: "203", room: "203", kind: "cafardFollowup",
    date: day, occurredAt: noon(day), updatedAt: noon(day), expectedRevision: 0, version: 1, submissionHash: "sample",
    actor: "Alex", cafardStatus: "traite", detectedOn: first, treatedOn: treated, product: "Gel", resolvedOn: null,
    notes: "Derrière le frigo.", ...patch,
  };
}
function original(patch: Partial<Issue> = {}): Issue {
  return {
    id: crypto.randomUUID(), version: 1, room: "203", location: "Chambre 203", title: "Cafards",
    description: "Blattes près du lit.", category: "Autre", date: first, status: "ouvert", priority: "normale",
    assignee: "", reportedBy: "Camille", photoId: "image", history: [], createdAt: noon(first), updatedAt: noon(closed),
    ...patch,
  };
}
function note(day: string, note: string): Issue["history"][number] {
  return { at: noon(day), actor: "Alex", note, assignee: "", status: "en_cours", priority: "normale" };
}

test("the archive includes earlier closures and all episodes up to the cutoff, without photos", () => {
  const resolution = visit(closed, { cafardStatus: "resolu", resolvedOn: closed, expectedRevision: 1, notes: "Vérification terminée." });
  const state: State = {
    issues: [], inspections: [], roomInspections: [control(next, "Nouvelle présence."), control(first, "Dans le tiroir.")],
    workEvents: [resolution, visit(treated), visit(closed, { ...resolution, id: crypto.randomUUID(), room: "101", targetId: "101" }),
      visit("2026-12-05", { expectedRevision: 2, treatedOn: "2026-12-05", product: "Produit futur" })],
  };
  const before = structuredClone(state);
  const rows = reportRows(state, "daily", next, "cafards");
  assert.deepEqual(rows.map(row => row.issue.room), ["101", "203"]);
  assert.deepEqual(rows.map(row => row.photos), [[], []]);
  assert.deepEqual(rows[1].cafard?.history, [
    { date: first, action: "Cafards présents", actor: "Camille", notes: "Dans le tiroir." },
    { date: treated, action: "Produit appliqué · Gel", actor: "Alex", notes: "Derrière le frigo." },
    { date: closed, action: "Résolu", actor: "Alex", notes: "Vérification terminée." },
    { date: next, action: "Cafards présents", actor: "Camille", notes: "Nouvelle présence." },
  ]);
  assert.equal(rows[1].cafard?.recurrent, true);
  assert.deepEqual(reportSummary(rows, "cafards", next)?.metrics.at(-1), { label: "Suivis résolus", count: 1 });
  const november = reportRows(state, "monthly", "2026-11", "cafards");
  assert.equal(november[1].cafard?.history?.at(-1)?.date, closed);
  const [general] = reportRows(state, "daily", next, "complete");
  assert.equal(general.issue.room, "203");
  assert.equal(general.cafard?.history, undefined);
  assert.equal(general.photos?.length, 1);
  assert.deepEqual(state, before);
});

test("dates known only from a review have no invented actor, and an unknown detection stays unknown", () => {
  const state: State = { issues: [], inspections: [], workEvents: [
    visit(closed, { cafardStatus: "resolu", resolvedOn: closed, notes: "Contrôle." }),
    visit(treated, { room: "204", targetId: "204", detectedOn: null }),
  ] };
  const [review, unknown] = reportRows(state, "daily", next, "cafards");
  assert.deepEqual(review.cafard?.history?.map(item => [item.date, item.action, item.actor]), [
    [first, "Détection", ""], [treated, "Produit appliqué · Gel", ""], [closed, "Résolu", "Alex"],
  ]);
  assert.equal(unknown.issue.date, "");
  assert.deepEqual(unknown.cafard?.history?.map(item => item.date), [treated]);
});

test("legacy applications, notes and reopened cases stay chronological without the synthetic initial summary", () => {
  const source = original({ history: [
    note(first, "Blattes près du lit."), note(treated, "Gel appliqué."), note(closed, "Aucun cafard détecté."),
    note(next, "Cafards encore présents."), note("2026-12-06", "Gel appliqué dans la douche."),
  ] });
  const [row] = reportRows({ issues: [source], inspections: [] }, "daily", next, "cafards");
  const history = row.cafard?.history;
  assert.deepEqual(history?.map(item => [item.date, item.actor]), [
    [first, "Camille"], [treated, "Alex"], [closed, "Alex"], [next, "Alex"],
  ]);
  assert.equal(history?.[1].action, "Produit appliqué · Gel");
  assert.equal(history?.[2].action, "Aucun cafard");
  assert.equal(history?.[3].notes, "Cafards encore présents.");
});

test("the legacy title can document a sighting and a later same-day visit can repeat it", () => {
  const issue = original({ description: "Sous le lavabo.", history: [
    note(first, "Cafards"), { ...note(first, "Cafards"), at: first + "T18:00:00Z" },
  ] });
  const [row] = reportRows({ issues: [issue], inspections: [] }, "daily", first, "cafards");
  assert.deepEqual(row.cafard?.history, [
    { date: first, action: "Cafards présents", actor: "Camille", notes: "Sous le lavabo." },
    { date: first, action: "Cafards présents", actor: "Alex", notes: "Cafards" },
  ]);
});

test("a control linked to a mixed ticket appears once, unrelated repairs stay out and uncertainty is explicit", () => {
  const inspection = control(first, "Blattes près du lit.");
  const mixed = original({ roomFindings: [{ key: "bugs", label: "Cafards" }, { key: "taps", label: "Robinet" }],
    history: [{ ...note(first, inspection.notes), inspectionId: inspection.id }, note(treated, "Robinet réparé."),
      note(closed, "Aucun cafard au sol, mais un cafard sous le lit.")],
  });
  const [row] = reportRows({ issues: [mixed], inspections: [], roomInspections: [inspection] }, "daily", next, "cafards");
  assert.equal(row.cafard?.needsReview, true);
  assert.deepEqual(row.cafard?.history?.map(item => item.action), ["Cafards présents", "À confirmer"]);
});

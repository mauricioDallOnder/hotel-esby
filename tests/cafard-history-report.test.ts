import assert from "node:assert/strict";
import test from "node:test";
import { cafardCard } from "../lib/cafardCard";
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
function availability(day: string, patch: Partial<WorkEvent> = {}): WorkEvent {
  return {
    type: "createWorkEvent", id: crypto.randomUUID(), targetId: "203", room: "203", kind: "roomAvailability",
    date: day, occurredAt: noon(day), updatedAt: noon(day), expectedRevision: 0, version: 1, submissionHash: "sample",
    actor: "Alex", free: false, notes: "", ...patch,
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
    { date: first, action: "Cafards présents", actor: "Camille", notes: "Dans le tiroir.", source: "inspection", status: "signale" },
    { date: treated, action: "Produit appliqué · Gel", actor: "Alex", notes: "Derrière le frigo.", source: "followup", status: "traite", product: "Gel" },
    { date: closed, action: "Résolu", actor: "Alex", notes: "Vérification terminée.", source: "followup", status: "resolu" },
    { date: next, action: "Cafards présents", actor: "Camille", notes: "Nouvelle présence.", source: "inspection", status: "signale" },
  ]);
  assert.equal(rows[1].cafard?.recurrent, true);
  assert.deepEqual(reportSummary(rows, "cafards", next)?.metrics.at(-1), { label: "Suivis résolus", count: 1 });
  const november = reportRows(state, "monthly", "2026-11", "cafards");
  assert.equal(november[1].cafard?.history?.at(-1)?.date, closed);
  const [general] = reportRows(state, "daily", next, "complete");
  assert.equal(general.issue.room, "203");
  assert.equal(general.cafard?.history, undefined);
  assert.equal(general.cafard?.occupancy, undefined);
  assert.equal(general.photos?.length, 1);
  assert.deepEqual(state, before);
});

test("open room reports use the cutoff status and keep all episodes of a reopened room", () => {
  const resolved = { cafardStatus: "resolu", resolvedOn: closed } as const;
  const state: State = {
    issues: [], inspections: [], roomInspections: [control(first, "Dans le tiroir."), control(next, "Nouvelle présence.")],
    workEvents: [visit(treated), visit(closed, { ...resolved, expectedRevision: 1 }),
      visit(closed, { ...resolved, room: "101", targetId: "101" })],
  };
  const pending = reportRows(state, "daily", treated, "cafards", "open");
  assert.deepEqual(pending.map(row => row.cafard?.status), ["traite"]);
  assert.equal(pending[0].cafard?.lastDetectedOn, first);
  assert.equal(pending[0].cafard?.recurrenceCount, 0);
  assert.equal(pending[0].cafard?.dueOn, closed);
  assert.deepEqual(pending[0].cafard?.history?.map(item => item.date), [first, treated]);
  assert.deepEqual(reportRows(state, "daily", closed, "cafards", "open"), []);
  assert.deepEqual(reportRows(state, "monthly", "2026-11", "cafards", "open"), []);
  for (const [kind, period] of [["daily", next], ["monthly", "2026-12"]] as const) {
    const archive = reportRows(state, kind, period, "cafards");
    assert.deepEqual(archive, reportRows(state, kind, period, "cafards", "all"));
    assert.deepEqual(archive.map(row => row.issue.room), ["101", "203"]);
    const open = reportRows(state, kind, period, "cafards", "open");
    assert.deepEqual(open.map(row => row.issue.room), ["203"]);
    assert.deepEqual(open[0].cafard?.history, archive[1].cafard?.history);
    assert.equal(open[0].cafard?.recurrent, true);
    assert.equal(open[0].cafard?.recurrenceCount, 1);
    assert.equal(open[0].cafard?.lastDetectedOn, next);
    assert.equal(open[0].cafard?.treatedOn, treated);
    assert.equal(open[0].cafard?.product, "Gel");
    assert.equal(open[0].cafard?.dueOn, null);
    assert.deepEqual(open[0].cafard?.history?.map(item => item.action),
      ["Cafards présents", "Produit appliqué · Gel", "Résolu", "Cafards présents"]);
  }
  for (const scope of ["complete", "resolved"] as const) {
    const rows = reportRows(state, "daily", closed, scope);
    assert.equal(rows.length, 2);
    assert.deepEqual(reportRows(state, "daily", closed, scope, "open"), rows);
  }
});

test("the open card shows the last documented application even if the new episode has none", () => {
  const state: State = {
    issues: [], inspections: [], workEvents: [
      visit(treated, { notes: "Gel appliqué." }), visit(closed, { expectedRevision: 1, cafardStatus: "resolu", resolvedOn: closed }),
      visit(next, { expectedRevision: 2, cafardStatus: "signale", detectedOn: next,
        notes: "Deux cafards morts au sol.", treatedOn: null, product: "" }),
    ],
  };
  const [row] = reportRows(state, "daily", next, "cafards", "open");
  const card = cafardCard(row);
  assert.equal(card.status, "Cafards morts");
  assert.equal(card.recurrence, "1 récidive");
  assert.equal(card.treatment, "19/11/2026 · Gel");
  assert.equal(card.reminder, "");
  assert.equal(card.history[0].title, "03/12/2026  ·  Cafards morts");
  assert.equal(card.history[0].byline, "Suivi · Alex");
  assert.equal(card.history[0].notes, "Deux cafards morts au sol.");
  assert.equal(card.history[2].title, "19/11/2026  ·  Gel appliqué");
  assert.equal(card.history[2].notes, "");
  assert.equal(row.cafard?.status, "signale");
  for (const notes of ["Aucun cafard mort.", "Deux cafards morts et un vivant.", "Cafards morts ?"]) {
    const [mixed] = reportRows({ issues: [], inspections: [], roomInspections: [control(next, notes)] }, "daily", next, "cafards", "open");
    assert.equal(cafardCard(mixed).status, "Cafards présents");
  }
});

test("open cases use the room type and occupancy at the cutoff without copying stay details", () => {
  const state: State = {
    issues: [], inspections: [], roomInspections: [
      control(first, "Dans le tiroir."), control(first, "", { room: "204", occupied: true }),
      control(first, "", { room: "205" }), control(first, "", { room: "206", occupied: true }),
      control(treated, "", { room: "204", occupied: false, bugs: "non" }),
      control(next, "", { room: "204", occupied: true, bugs: "non" }),
    ],
    workEvents: [
      availability(first, { roomType: "Double PMR", guestName: "Identité confidentielle" }),
      availability(treated, { expectedRevision: 1, free: true, vacancyReason: "works" }),
      availability(next, { expectedRevision: 2, free: true, roomType: "Triple" }),
    ],
  };
  const initial = reportRows(state, "daily", first, "cafards", "open");
  assert.equal(initial[0].cafard?.occupancy, "Occupée");
  assert.doesNotMatch(JSON.stringify(initial), /Identité confidentielle/);
  const november = reportRows(state, "monthly", "2026-11", "cafards", "open");
  assert.deepEqual(november.map(row => [row.issue.room, row.cafard?.roomType, row.cafard?.occupancy]), [
    ["203", "Double PMR", "En travaux"], ["204", undefined, "Libre"],
    ["205", undefined, "Occupation non renseignée"], ["206", undefined, "Occupée"],
  ]);
  assert.equal(november[1].cafard?.history?.length, 1);
  assert.equal(november[1].cafard?.lastDetectedOn, first);
  const december = reportRows(state, "daily", next, "cafards", "open");
  assert.equal(december[0].cafard?.roomType, "Triple");
  assert.equal(december[0].cafard?.occupancy, "Libre");
  assert.equal(december[1].cafard?.occupancy, "Occupée");
});

test("open common-area reports use the pest finding status even when a separate repair remains open", () => {
  const hall = original({ room: undefined, location: "Hall", status: "resolu", history: [
    note(treated, "Gel appliqué."), { ...note(closed, "Aucun cafard."), status: "resolu" },
  ] });
  const corridor = original({ room: undefined, location: "Couloir", status: "en_cours", roomFindings: [
    { key: "bugs", label: "Cafards", status: "resolu" }, { key: "taps", label: "Robinet", status: "ouvert" },
  ] });
  const kitchen = original({ room: undefined, location: "Cuisine", status: "en_cours" });
  const state: State = { issues: [hall, corridor, kitchen], inspections: [] };
  const earlier = reportRows(state, "daily", treated, "cafards", "open");
  assert.equal(earlier.find(row => row.issue.id === hall.id)?.status, "en_cours");
  for (const [kind, period] of [["daily", closed], ["monthly", "2026-11"]] as const) {
    const archive = reportRows(state, kind, period, "cafards");
    assert.deepEqual(archive.map(row => row.status), ["resolu", "resolu", "en_cours"]);
    const open = reportRows(state, kind, period, "cafards", "open");
    assert.deepEqual(open.map(row => row.issue.location), ["Cuisine"]);
    assert.deepEqual(open[0].photos, []);
  }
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
  assert.deepEqual(review.cafard?.history?.map(item => [item.source, item.status, item.product]), [
    ["initial", "signale", undefined], ["initial", "traite", "Gel"], ["followup", "resolu", undefined],
  ]);
  assert.equal(unknown.issue.date, "");
  assert.deepEqual(unknown.cafard?.history?.map(item => item.date), [treated]);
  assert.equal(reportRows(state, "daily", next, "cafards", "open")[0].cafard?.lastDetectedOn, null);
});

test("legacy applications, notes and reopened cases stay chronological without the synthetic initial summary", () => {
  const source = original({ history: [
    note(first, "Blattes près du lit."), note(treated, "Gel appliqué."), note(closed, "Aucun cafard détecté."),
    note(next, "Cafards encore présents."), note("2026-12-06", "Gel appliqué dans la douche."),
  ] });
  const [row] = reportRows({ issues: [source], inspections: [] }, "daily", next, "cafards", "open");
  const history = row.cafard?.history;
  assert.deepEqual(history?.map(item => [item.date, item.actor]), [
    [first, "Camille"], [treated, "Alex"], [closed, "Alex"], [next, "Alex"],
  ]);
  assert.equal(history?.[1].action, "Produit appliqué · Gel");
  assert.equal(history?.[2].action, "Aucun cafard");
  assert.equal(history?.[3].notes, "Cafards encore présents.");
  assert.deepEqual(history?.map(item => [item.source, item.status, item.product]), [
    ["initial", "signale", undefined], ["initial", "traite", "Gel"], ["initial", "resolu", undefined], ["initial", "signale", undefined],
  ]);
  assert.equal(row.cafard?.lastDetectedOn, next);
  assert.equal(row.cafard?.recurrenceCount, 1);
  assert.equal(row.cafard?.treatedOn, treated);
});

test("the legacy title can document a sighting and a later same-day visit can repeat it", () => {
  const issue = original({ description: "Sous le lavabo.", history: [
    note(first, "Cafards"), { ...note(first, "Cafards"), at: first + "T18:00:00Z" },
  ] });
  const [row] = reportRows({ issues: [issue], inspections: [] }, "daily", first, "cafards");
  assert.deepEqual(row.cafard?.history, [
    { date: first, action: "Cafards présents", actor: "Camille", notes: "Sous le lavabo.", source: "initial", status: "signale" },
    { date: first, action: "Cafards présents", actor: "Alex", notes: "Cafards", source: "initial", status: "signale" },
  ]);
});

test("a control linked to a mixed ticket appears once, unrelated repairs stay out and uncertainty is explicit", () => {
  const inspection = control(first, "Blattes près du lit.");
  const mixed = original({ roomFindings: [{ key: "bugs", label: "Cafards" }, { key: "taps", label: "Robinet" }],
    history: [{ ...note(first, inspection.notes), inspectionId: inspection.id }, note(treated, "Robinet réparé."),
      note(closed, "Aucun cafard au sol, mais un cafard sous le lit.")],
  });
  const state: State = { issues: [mixed], inspections: [], roomInspections: [inspection] };
  const [row] = reportRows(state, "daily", next, "cafards");
  assert.equal(row.cafard?.needsReview, true);
  assert.deepEqual(row.cafard?.history?.map(item => item.action), ["Cafards présents", "À confirmer"]);
  const [open] = reportRows(state, "daily", next, "cafards", "open");
  assert.deepEqual(open.cafard?.history, row.cafard?.history);
  assert.equal(open.cafard?.history?.[1].status, "a_verifier");
});

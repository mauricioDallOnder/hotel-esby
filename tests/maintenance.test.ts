import assert from "node:assert/strict";
import { test } from "node:test";
import { applyCommand, authorizeCommand, createId, type Command, type Issue, type Status } from "../lib/domain";
import { issueSnapshotAt } from "../lib/issueSnapshot";
import { hasPendingRoomProblem } from "../lib/issueCategory";
import { defaultIssueFilters, issueView, type IssueFilters } from "../lib/issueView";
import { interventionLabel, issueRecurrenceCount } from "../lib/maintenance";
import { reportRows } from "../lib/reportData";

const fields = { title: "Fuite au lavabo", location: "Chambre 201", category: "Plomberie", priority: "haute",
  description: "Joint abîmé", assignee: "Alice", problemType: "water_leak" } as const;
const start = "2026-12-11";
const day = "2026-12-17";
function create(date = start): Issue {
  return applyCommand({ issues: [], inspections: [] }, { type: "createIssue", id: createId(), date, actor: "Alice", fields },
    date + "T10:00:00Z").record as Issue;
}
function update(issue: Issue, date: string, status: Status, patch: Partial<Issue> = {}): Issue {
  return applyCommand({ issues: [issue], inspections: [] }, { type: "updateIssue", id: issue.id, version: issue.version,
    actor: "Luc", note: "Visite du " + date, fields: { ...issue, ...patch }, status }, date + "T11:00:00Z").record as Issue;
}
const filters: IssueFilters = { ...defaultIssueFilters, kind: "technical" };

test("manual corrections restore earlier room, wording, type, priority and assignment across multiple saved versions", () => {
  const first = create();
  const second = update(first, "2026-12-12", "en_cours", {
    technician: "Karim", repairBy: day, priority: "critique", title: "Joint du lavabo",
  });
  const third = update(second, day, "resolu", {
    location: "Chambre 202", description: "Joint réparé le 17", problemType: "other", technician: "Nina", repairBy: "",
  });
  const saved = JSON.parse(JSON.stringify(third)) as Issue;
  const snapshot = issueSnapshotAt(saved, "2026-12-12");
  assert.equal(snapshot.unavailable, false);
  assert.equal(snapshot.issue.technician, "Karim");
  assert.equal(snapshot.issue.title, second.title);
  assert.equal(snapshot.issue.priority, "critique");
  assert.equal(snapshot.issue.repairBy, day);
  assert.equal(snapshot.issue.status, "en_cours");
  assert.equal(snapshot.issue.history.length, 2);
  const old = reportRows({ inspections: [], issues: [saved] }, "daily", start, "technical")[0];
  assert.equal(old.issue.location, first.location);
  assert.equal(old.issue.priority, "haute");
  assert.equal(old.title, first.title);
  assert.equal(old.issue.problemType, fields.problemType);
  assert.equal(old.description, first.description);
  assert.equal(old.issue.technician, undefined);
  assert.equal(old.issue.repairBy, undefined);
  assert.equal(old.issue.history.length, 1);
  assert.equal(saved.location, "Chambre 202");
  assert.equal(saved.reportedBy, "Alice");
  assert.equal(saved.assignee, "Alice");
  assert.equal(saved.technician, "Nina");
  assert.equal(saved.history.at(-1)?.actor, "Luc");
  assert.equal(saved.history.at(-1)?.technician, "Nina");
  const imported = update({ ...first, history: [], status: "en_cours" }, day, "resolu",
    { location: "Chambre 202", description: "Joint réparé le 17", priority: "normale" });
  const before = issueSnapshotAt(imported, start).issue;
  assert.equal(before.location, first.location);
  assert.equal(before.status, "en_cours");
  assert.equal(before.priority, first.priority);
  assert.equal(before.description, first.description);
});

test("only management schedules repairs and an explicit deadline cannot predate the finding", () => {
  const command: Command = { type: "createIssue", id: createId(), date: day, actor: "Alice",
    fields: { ...fields, technician: "Nina", repairBy: start } };
  assert.throws(() => authorizeCommand("employe", command), /direction/);
  assert.doesNotThrow(() => authorizeCommand("direction", command));
  assert.throws(() => applyCommand({ issues: [], inspections: [] }, command, day + "T10:00:00Z"), /précéder/);
  assert.throws(() => update(create(), day, "ouvert", { repairBy: "2026-10-01" }), /précéder/);
  assert.throws(() => update(create(), day, "ouvert", { repairBy: "2026-12-32" }));
});

test("a grouped card and its shortcut counts search within the same defect and show the actual selected status", () => {
  const mixed: Issue = { ...create(), description: "Robinet bloqué · Éclairage en panne", status: "en_cours", roomFindings: [
    { key: "taps", label: "Robinet bloqué", status: "resolu" }, { key: "lights", label: "Éclairage en panne", status: "ouvert" },
  ] };
  const lookup = (query: string, status: IssueFilters["status"]) => issueView([mixed], { ...filters, query, status });
  assert.equal(lookup("robinet", "pending").filtered.length, 0);
  assert.equal(lookup("robinet", "resolu").shortcuts[0].count, 0);
  assert.equal(lookup("éclairage", "resolu").filtered.length, 0);
  assert.equal(lookup("201 eclairage", "pending").cards.get(mixed.id)?.title, "Éclairage en panne");
  assert.equal(lookup("", "en_cours").cards.get(mixed.id)?.status, "en_cours");
  assert.equal(lookup("", "resolu").cards.get(mixed.id)?.title, "Robinet bloqué");
  assert.equal(lookup("", "ouvert").cards.get(mixed.id)?.title, "Éclairage en panne");
  assert.equal(lookup("robinet éclairage", "all").filtered.length, 0);
  assert.equal(mixed.roomFindings?.length, 2);
  const legacy = { ...mixed, history: [{ ...mixed.history[0], status: "en_cours" as const }] };
  const edited = update(legacy, day, "resolu", { location: "Chambre 202" });
  const old = issueSnapshotAt(edited, start).issue;
  assert.deepEqual(old.roomFindings?.map(item => item.status), ["resolu", "ouvert"]);
  const rows = reportRows({ inspections: [], issues: [edited] }, "daily", start, "technical");
  assert.equal(rows[0].description, "Éclairage en panne");
});

test("dashboard excludes the mapped pest portion without hiding a pending room repair or a shared space", () => {
  const mixed: Issue = { ...create(), status: "en_cours", priority: "critique", roomFindings: [
    { key: "bugs", label: "Cafards", status: "ouvert" }, { key: "lights", label: "Éclairage en panne", status: "resolu" },
  ] };
  const hall = { ...create(), location: "Hall", title: "Cafards", problemType: "other" };
  const context = { excludedCafards: new Set([mixed.id]) };
  assert.equal(hasPendingRoomProblem(mixed), false);
  assert.deepEqual(issueView([mixed, hall], defaultIssueFilters, context).filtered, [hall]);
  assert.equal(issueView([mixed, hall], defaultIssueFilters, context).shortcuts[1].count, 0);
  mixed.roomFindings![1].status = "ouvert";
  assert.equal(hasPendingRoomProblem(mixed), true);
  assert.deepEqual(issueView([mixed, hall], defaultIssueFilters, context).filtered, [mixed, hall]);
});

test("queue keeps critical or due repairs, skips closed cases and combines floor, room, assignment and dates", () => {
  const old = { ...create(), technician: "Nina", repairBy: start };
  const urgent = { ...create(), priority: "critique" as const, location: "Chambre 305" };
  const due = { ...create(), technician: "Nina", repairBy: day };
  const later = { ...create(), repairBy: "2026-12-18" };
  const source = [old, urgent, due, later, create(), { ...old, id: createId(), status: "resolu" as const }];
  const select = (patch: Partial<IssueFilters>) => issueView(source, { ...filters, ...patch }, { day }).filtered;
  assert.equal(select({ deadline: "queue" }).length, 3);
  const queue = issueView(source, { ...filters, deadline: "queue" }, { day });
  for (const shortcut of queue.shortcuts)
    assert.equal(shortcut.count, select(shortcut.filters).length);
  assert.deepEqual(select({ deadline: "overdue", technician: "Nina" }), [old]);
  assert.deepEqual(select({ deadline: "today", floor: "2e étage", room: "201" }), [due]);
  assert.deepEqual(select({ deadline: "upcoming" }), [later]);
  assert.deepEqual(select({ floor: "3e étage", deadline: "none" }), [urgent]);
  assert.equal(select({ floor: "3e étage", room: "201" }).length, 0);
});

test("repeated observations are not recurrences, reopening or reporting the same repaired item is", () => {
  const first = create();
  const confirmed = update(first, "2026-12-12", "en_cours");
  const repaired = update(confirmed, "2026-12-13", "resolu");
  const receipt = update(repaired, day, "resolu");
  const again = create("2026-12-14");
  const source = [receipt, again];
  assert.equal(issueRecurrenceCount(confirmed, [confirmed]), 0);
  assert.equal(issueRecurrenceCount(receipt, source), 0);
  assert.equal(issueRecurrenceCount(again, source), 1);
  assert.equal(issueRecurrenceCount({ ...again, location: "Chambre 202" }, source), 0);
  assert.equal(issueRecurrenceCount({ ...again, location: "Chambre 201 · douche" }, source), 0);
  assert.equal(issueRecurrenceCount({ ...again, description: "Près du lit" }, source), 0);
  assert.equal(issueRecurrenceCount({ ...again, distinctFromIssueIds: [first.id] }, source), 0);
  assert.deepEqual(issueView(source, { ...filters, recurring: true }).filtered, [again]);
  const reopened = update(receipt, day, "ouvert");
  assert.equal(issueRecurrenceCount(reopened, [reopened]), 1);
  assert.equal(interventionLabel(receipt.history.at(-1), reopened.history.at(-1)!), "Réouverture");
  assert.equal(interventionLabel(repaired.history.at(-1), receipt.history.at(-1)!), "Suivi");
  assert.equal(interventionLabel(confirmed.history.at(-1), repaired.history.at(-1)!), "Résolution");
});

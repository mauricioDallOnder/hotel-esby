import assert from "node:assert/strict";
import test from "node:test";
import { parisNow, type CollectiveArchiveEntry, type CollectiveStay, type FollowUp, type Observation } from "../lib/collective";
import { collectiveOverview, collectiveSummary, type CollectiveFilters } from "../lib/collectiveSummary";

const day = "2026-12-22";
const from = "2026-09-01T10:00";
const stay: CollectiveStay = { id: "stay", rooms: ["210"], from, segments: [{ room: "210", from }] };
const context = { stay, room: "210" };
const event = (at: string, patch: Partial<Observation> = {}): Observation => ({
  id: at, stayId: stay.id, room: "210", occurredAt: at, categories: ["noise"], origin: "direct", description: "",
  interventions: ["none"], status: "pending", actor: "Test", createdAt: at, updatedAt: at, version: 1, followUps: [], ...patch,
});
const follow = (at: string): FollowUp => ({
  id: at, at, actor: "Test", status: "ongoing", notes: "Note de suivi.", interventions: ["verbal"],
});
const summarize = (rows: Observation[], filters: CollectiveFilters = {}) => collectiveSummary(rows, filters, day, context);

test("the hotel view counts a closed linked stay once and respects follow-up dates and status filters", () => {
  const active = event(day + "T10:00");
  const archive: CollectiveArchiveEntry = {
    id: "archive", stayId: "past", room: "210", rooms: ["210", "312"], from, until: day + "T00:00",
    occurredAt: "2026-12-21T11:00", createdAt: "2026-12-21T12:00", categories: ["absence", "other"],
    origin: "staff", status: "ongoing", interventions: ["none"],
    followUps: [{ at: day + "T11:00", interventions: ["management"] }],
  };
  const all = collectiveOverview([active], [archive], "all", {}, day);
  assert.deepEqual(all.counts, { all: 2, active: 1, archived: 1 });
  assert.deepEqual(all.rows.map(row => row.id), [active.id, archive.id]);
  assert.deepEqual([all.today, all.week, all.pending, all.ongoing], [1, 2, 1, 1]);
  assert.deepEqual(collectiveOverview([active], [archive], "active", {}, day).rows, [active]);
  const filters = { category: "absence", status: "ongoing", intervention: "management" } as const;
  assert.deepEqual(collectiveOverview([active], [archive], "archived", filters, day).rows, [archive]);
  const past = { period: "custom", start: "2026-12-01", end: "2026-12-21" } as const;
  assert.equal(collectiveOverview([active], [archive], "all", { ...past, ...filters }, day).rows.length, 0);
  const restricted = collectiveOverview([active], [archive], "all", past, day);
  assert.equal(restricted.ongoing, 1);
  assert.deepEqual(restricted.rows[0].followUps, []);
  assert.equal(archive.followUps.length, 1);
});

test("empty stay, empty selection and invalid intervals stay distinct from populated reports", () => {
  const item = event("2026-12-20T08:30");
  assert.equal(summarize([]).text, "Aucune observation enregistrée pour cette occupation.");
  for (const filters of [
    { period: "today" }, { category: "rules" }, { period: "custom" },
    { period: "custom", start: "2026-02-29", end: day }, { period: "custom", start: day, end: "2026-10-12" },
  ] satisfies CollectiveFilters[]) {
    const report = summarize([item], filters);
    assert.equal(report.total, 0);
    assert.equal(report.text, "Aucune observation enregistrée sur la période sélectionnée.");
    assert.equal(report.last, undefined);
  }
});

test("French singular, 1er, private fields absent from copied text, no improvement inferred from silence", () => {
  const row = event("2026-12-01T20:15", {
    interventions: ["verbal"], actor: "Agent fictif", description: "Description confidentielle",
  });
  const result = summarize([row]);
  assert.match(result.text, /une observation a été enregistrée/);
  assert.match(result.text, /chambre 210/);
  assert.match(result.text, /1er décembre 2026 à 20 h 15/);
  assert.match(result.text, /une constatation directe/);
  assert.match(result.text, /un rappel verbal/);
  assert.match(result.text, /une situation reste à suivre/);
  assert.doesNotMatch(result.text, /confidentielle|Agent fictif|amélioration|résolue/i);
  assert.equal(result.first, result.last);
});

test("hotel absences use French singular and plural and remain distinct from historical improvements", () => {
  const first = event("2026-12-01T10:00", {categories:["absence"], origin:"staff"});
  const next = event("2026-12-04T20:00", {categories:["absence"]});
  const legacy = event("2026-12-02T18:00", {categories:["improvement"]});
  assert.match(summarize([first]).text, /L’observation concerne une absence de l’hôtel/);
  const selected = summarize([legacy, first, next], {category:"absence"});
  assert.equal(selected.total, 2);
  assert.deepEqual(selected.filterLabels, ["Type · Absence de l’hôtel"]);
  assert.match(selected.text, /Deux observations concernent des absences de l’hôtel/);
  assert.doesNotMatch(selected.text, /amélioration|départ/i);
  assert.equal(summarize([legacy], {category:"absence"}).total, 0);
});

test("one event with multiple categories, actions and follow-ups counts once and notes remain chronological", () => {
  const row = event("2026-12-17T19:00", {
    categories: ["children", "running"], interventions: ["family", "verbal"], status: "resolved",
    followUps: [follow("2026-12-22T09:00"), follow("2026-12-18T21:00")],
  });
  const original = structuredClone(row);
  const all = summarize([row]);
  assert.equal(all.total, 1);
  assert.equal(all.verbal, 3);
  assert.equal(all.resolved, 1);
  assert.equal(all.multipleCategories, true);
  assert.deepEqual(all.breakdown.map(item => item.count), [1, 1]);
  assert.deepEqual(all.rows[0].followUps.map(item => item.at), ["2026-12-18T21:00", "2026-12-22T09:00"]);
  assert.match(all.text, /trois rappels verbaux/);
  assert.match(all.text, /un échange avec la famille/);
  assert.deepEqual(row, original);
  const partial = summarize([row], { period: "custom", start: "2026-12-17", end: "2026-12-18" });
  assert.equal(partial.verbal, 2);
  assert.equal(partial.rows[0].followUps.length, 1);
  assert.equal(partial.resolved, 1); // current status, even when later notes are omitted
});

test("repeated categories after a reminder, separate sources, improvements, updates and deletion", () => {
  const first = event("2026-12-11T09:00", { origin: "staff", followUps: [follow("2026-12-12T10:00")], status: "resolved" });
  const second = event("2026-12-12T11:00", { origin: "resident", status: "ongoing" });
  const third = event("2026-12-18T08:00");
  const change = event("2026-12-21T11:30", { categories: ["improvement"], status: "resolved" });
  const result = summarize([third, change, first, second]);
  assert.equal(result.total, 4);
  assert.equal(result.pending, 1);
  assert.equal(result.ongoing, 1);
  assert.equal(result.resolved, 2);
  assert.equal(result.verbal, 1);
  assert.equal(result.first, first.occurredAt);
  assert.equal(result.last, change.occurredAt);
  assert.deepEqual(result.breakdown[0], { category: "noise", count: 3, last: third.occurredAt });
  assert.match(result.text, /quatre observations ont été enregistrées/);
  assert.match(result.text, /deux observations sont postérieures au rappel verbal du 12 décembre 2026/);
  assert.match(result.text, /signalement d’un résident/);
  assert.match(result.text, /signalement d’un membre du personnel/);
  assert.match(result.text, /deux constatations directes/);
  assert.match(result.text, /Une amélioration a été constatée le 21 décembre 2026/);
  const update = summarize([first, { ...second, categories: ["rules"] }, { ...change, origin: "management" }]);
  assert.equal(update.total, 3);
  assert.equal(update.pending, 0);
  assert.doesNotMatch(update.text, /postérieure|à suivre|constatée/);
  assert.match(update.text, /amélioration a été signalée/);
});

test("a reminder never counts a previous report or a report at the same time, in another category or another stay", () => {
  const a = event("2026-12-14T20:00", { followUps: [follow("2026-12-17T11:00")] });
  const b = event("2026-12-17T11:00");
  const c = event("2026-12-17T11:01", { categories: ["running"] });
  const d = event("2026-12-17T11:02", { stayId: "different" });
  const result = summarize([a, b, c, d]);
  assert.equal(result.total, 3);
  assert.doesNotMatch(result.text, /postérieure/);
  assert.equal(summarize([a], { intervention: "none" }).total, 0);
  assert.equal(summarize([a], { intervention: "verbal" }).total, 1);
  assert.equal(summarize([a], { intervention: "verbal", period: "custom", start: "2026-12-14", end: "2026-12-15" }).total, 0);
});

test("room transfers preserve a stay and reject unrelated, misdated or misassigned observations", () => {
  const until = "2026-12-15T12:00";
  const moved: CollectiveStay = { ...stay, rooms: ["312"], segments: [
    { room: "210", from, until }, { room: "312", from: until },
  ] };
  const observations = [
    event("2026-12-15T11:59", { origin: "staff", interventions: ["verbal", "rules"], categories: ["rules", "children"] }),
    event(until), event(until, { room: "312" }), event("2026-12-15T11:00", { room: "312" }),
    event("2026-12-17T19:00", { stayId: "new" }),
  ];
  const report = (filters: CollectiveFilters) => collectiveSummary(observations, filters, day, { stay: moved, room: "312" });
  assert.deepEqual(report({}).rows.map(row => row.room), ["312", "210"]);
  const selection = report({ floor: "2", room: "210", category: "children", status: "pending", intervention: "rules", origin: "staff" });
  assert.deepEqual(selection.rows, [observations[0]]);
  assert.equal(selection.filterLabels.length, 6);
  for (const label of selection.filterLabels) assert.ok(selection.text.includes(label));
  assert.equal(report({ room: "312", floor: "2" }).total, 0);
  assert.equal(report({ status: "ongoing" }).total, 0);
});

test("inclusive rolling periods and Monday-based indicators ignore later days and respect filters", () => {
  const rows = [
    event("2026-09-23T23:59"), event("2026-09-24T00:00"), event("2026-11-22T23:59"), event("2026-11-23T00:00"),
    event("2026-12-15T23:59"), event("2026-12-16T00:00"), event("2026-12-20T23:59"), event("2026-12-21T00:00"),
    event("2026-12-22T22:45", { status: "ongoing" }), event("2026-12-23T00:00"),
  ];
  const expected = { today: 1, week: 2, "7": 4, "30": 6, "90": 8, arrival: 9 };
  for (const [period, total] of Object.entries(expected)) {
    const result = summarize(rows, { period: period as keyof typeof expected });
    assert.equal(result.total, total, period);
    assert.equal(result.today, 1);
    assert.equal(result.week, Math.min(total, 2));
  }
  const hotel = collectiveSummary(rows, { status: "pending" }, day);
  assert.equal(hotel.today, 0);
  assert.equal(hotel.week, 1);
  assert.equal(hotel.total, 8);
  assert.equal(parisNow(new Date("2026-03-29T01:00Z")), "2026-03-29T03:00");
  assert.equal(parisNow(new Date("2026-03-28T23:00Z")), "2026-03-29T00:00");
});

test("comparisons use two equal periods within the filter and omit the unfinished day", () => {
  const rows = [event("2026-12-08T12:00"), event("2026-12-15T12:00"), event("2026-12-21T12:00"), event("2026-12-22T12:00")];
  const result = summarize(rows, { period: "custom", start: "2026-12-08", end: day });
  assert.match(result.text, /une observation du 08\/12\/2026 au 14\/12\/2026 et deux observations du 15\/12\/2026 au 21\/12\/2026/);
  assert.doesNotMatch(summarize(rows, { period: "7" }).text, /On dénombre/);
  assert.doesNotMatch(summarize(rows, { period: "custom", start: "2026-12-09", end: day }).text, /On dénombre/);
});

test("an authorised archive includes later follow-ups, excludes facts at checkout and cannot describe another room", () => {
  const until = "2026-12-20T10:00";
  const archived = { ...stay, rooms: [], until, segments: [{ room: "210", from, until }] };
  const items = [event("2026-12-20T09:00", { followUps: [follow("2026-12-21T11:00")] }), event(until)];
  const full = collectiveSummary(items, {}, day, { stay: archived, room: "210" });
  assert.equal(full.total, 1);
  assert.equal(full.verbal, 1);
  const unrelated = collectiveSummary(items, {}, day, { stay: archived, room: "312" });
  assert.equal(unrelated.total, 0);
  assert.equal(unrelated.verbal, 0);
});

test("multiple direct and reported facts use French counts and do not imply that reports were verified", () => {
  const items = [
    event("2026-12-02T13:00", { categories: ["children"], interventions: ["rules", "management"] }),
    event("2026-12-03T14:00", { categories: ["children", "noise"], interventions: ["management"], origin: "staff" }),
    event("2026-12-04T15:00", { categories: ["children", "noise"], origin: "resident" }),
  ];
  const { text } = summarize(items);
  assert.match(text, /Trois observations concernent la présence d’enfants dans les couloirs et deux portent sur des nuisances sonores/);
  assert.match(text, /une constatation directe/);
  assert.match(text, /La direction a été informée deux fois/);
  assert.match(text, /trois situations restent à suivre/);
  assert.doesNotMatch(text, /résolue|amélioration|postérieure/i);
});

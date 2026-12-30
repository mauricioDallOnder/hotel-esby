import assert from "node:assert/strict";
import { test } from "node:test";
import { createId } from "../lib/domain";
import type { PendingEntry } from "../lib/entryQueue";
import { roomObservations } from "../lib/roomObservations";
import { roomIntervalDays, roomRotation } from "../lib/roomRotation";
import { roomTourDeliveries, roomTourStatus } from "../lib/roomTourSync";
import { roomChecks, type RoomEntry, type RoomInspection } from "../lib/rooms";
import { roomAvailability } from "../lib/work";

const day = "2026-11-04";
const entry = (patch: Partial<RoomEntry> = {}): RoomEntry => ({
  type: "createRoomInspection", id: createId(), schemaVersion: 6, room: "101", date: day,
  actor: "Test", notes: "", condition: "bon", occupied: true, cleaning: null,
  carpet: "ok", carpetNotes: "", microwave: "non", microwaveCleaning: null,
  fridgeCleaning: "propre", bugs: "non", photosData: [],
  checks: roomChecks.map(check => ({ key: check.key, result: "ok" })),
  inspectedAt: "2026-11-04T09:00:00.000Z", ...patch,
});
const saved = (input: RoomEntry): RoomInspection => {
  const { photosData: _photos, ...fields } = input;
  void _photos;
  return { ...fields, version: 1, updatedAt: input.inspectedAt!, submissionHash: "a".repeat(64), photoIds: [], photoId: null };
};

test("room overviews ignore blocked and future controls while keeping the last accepted occupancy", () => {
  const recorded = saved(entry({ date: "2026-11-03", occupied: false }));
  const history = [recorded, saved(entry({ room: "102", date: "2026-11-05" }))];
  const pending: PendingEntry[] = [
    { entry: entry(), blocked: true },
    { entry: entry({ room: "103", date: "2026-11-05" }) },
    { entry: { type: "createFamilyEvent", id: createId(), room: "104", date: day, actor: "Test", notes: "", family: "Test", kind: "absence", returnDate: "" } },
  ];
  const snapshot = structuredClone({ history, pending });
  const current = roomObservations(history, pending, day);
  assert.deepEqual(current.history, [recorded]);
  assert.equal(roomAvailability("101", [], current.latest.get("101")).free, true);
  assert.equal(roomAvailability("102", [], current.latest.get("102")).free, undefined);
  assert.equal(current.pendingIds.size, 0);
  assert.deepEqual({ history, pending }, snapshot);
});

test("accepted offline controls appear once and a blocked replay cannot hide a saved control", () => {
  const record = saved(entry());
  const offline = entry({ room: "102", occupied: false });
  const current = roomObservations([record], [{ entry: entry({ id: record.id, date: "2026-10-28", occupied: false }) }, { entry: offline }], day);
  assert.equal(current.history.length, 2);
  assert.equal(current.latest.get("102")?.id, offline.id);
  assert.equal(current.latest.get("101"), record);
  assert.deepEqual([...current.pendingIds], [offline.id]);
  assert.equal(roomAvailability("102", [], current.latest.get("102")).free, true);
  const blockedReplay = roomObservations([record], [{ entry: entry({ id: record.id }), blocked: true }], day);
  assert.equal(blockedReplay.latest.get("101"), record);
  assert.equal(blockedReplay.pendingIds.size, 0);
});

test("the route waits for local entries, deferrals and the first live read, but remains usable during an outage", () => {
  const ready = { ready: true, storageError: "", online: true, cachedAt: "", error: "", deferralsReady: true };
  const snapshot = { ...ready, cachedAt: "2026-11-02T10:00:00Z" };
  const waiting = { tourLoading: true, tourStale: false };
  const degraded = { tourLoading: false, tourStale: true };
  assert.deepEqual(roomTourStatus(ready), { tourLoading: false, tourStale: false });
  assert.deepEqual(roomTourStatus({ ...ready, ready: false }), waiting);
  assert.deepEqual(roomTourStatus({ ...ready, deferralsReady: false }), waiting);
  assert.deepEqual(roomTourStatus(snapshot), waiting);
  assert.deepEqual(roomTourStatus({ ...snapshot, online: false }), degraded);
  assert.deepEqual(roomTourStatus({ ...snapshot, error: "Lecture impossible" }), degraded);
  assert.deepEqual(roomTourStatus({ ...ready, ready: false, storageError: "Stockage indisponible" }), degraded);
});

test("yesterday’s offline control remains provisional until acknowledged and blocked controls need review before a repeat", () => {
  const room = "319", yesterday = "2026-11-03";
  const old = saved(entry({ room, date: "2026-10-01" }));
  const visit = entry({ room, date: yesterday, inspectedAt: yesterday + "T11:00:00Z" });
  function project(pending: PendingEntry[], records = [old], date = day) {
    const { history, pendingIds } = roomObservations(records, pending, date);
    const deliveries = roomTourDeliveries(pending, pendingIds, history, date, roomIntervalDays);
    const tour = roomRotation(history, date, 1, roomIntervalDays, [...deliveries.blockedControls.keys()], [room, "201"]);
    return { ...deliveries, tour };
  }
  const waiting = project([{ entry: visit }]);
  assert.deepEqual(waiting.pendingControls.get(room), { id: visit.id, date: yesterday });
  assert.equal(waiting.tour.byRoom.get(room)?.reason, "scheduled");
  assert.equal(waiting.tour.done.length, 0);
  assert.equal(waiting.tour.covered, 1);
  const confirmed = project([{ entry: visit }], [old, saved(visit)]);
  assert.equal(confirmed.pendingControls.size, 0);
  assert.deepEqual(confirmed.tour.byRoom.get(room), waiting.tour.byRoom.get(room));

  const blocked = [{ entry: visit, blocked: true }];
  const held = project(blocked);
  assert.deepEqual(held.blockedControls.get(room), { id: visit.id, date: yesterday });
  assert.equal(held.pendingControls.size, 0);
  assert.equal(held.tour.latestComplete.get(room)?.date, old.date);
  assert.equal(held.tour.covered, 0);
  assert.equal(held.tour.due.includes(room), true);
  assert.deepEqual(held.tour.candidates, ["201"]);
  assert.equal(project(blocked, [old], yesterday).blockedControls.has(room), true);
  assert.equal(project(blocked, [old, saved(visit)]).blockedControls.has(room), false);
  assert.equal(project(blocked, [old, saved(entry({ room }))]).blockedControls.has(room), false);
  const nextCycle = project(blocked, [old], "2026-11-10");
  assert.equal(nextCycle.blockedControls.has(room), false);
  assert.equal(nextCycle.tour.candidates.includes(room), true);
});

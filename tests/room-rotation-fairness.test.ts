import assert from "node:assert/strict";
import { test } from "node:test";
import { createId } from "../lib/domain";
import { completeRoomInspection, nextAfterVisit, roomRotation } from "../lib/roomRotation";
import { roomChecks, rooms, type RoomEntry } from "../lib/rooms";

function addDays(date: string, days: number) {
  return new Date(Date.parse(date + "T12:00:00Z") + days * 86_400_000).toISOString().slice(0, 10);
}

function inspection(room: string, date: string, condition: RoomEntry["condition"] = "bon", partial = false): RoomEntry {
  return {
    type: "createRoomInspection", id: createId(), schemaVersion: 6, room, date,
    inspectedAt: date + "T10:00:00.000Z", actor: "Test rotation", notes: "", occupied: true, condition,
    cleaning: null, carpet: "ok", carpetNotes: "", microwave: "non", microwaveCleaning: null,
    fridgeCleaning: "propre", bugs: "non", photosData: [],
    checks: roomChecks.map((check, index) => ({ key: check.key, result: partial && index === 0 ? "non_verifie" : "ok" })),
  };
}

test("the default daily tour has 25 slots and counts each completed room once", () => {
  const day = "2026-11-11";
  const initial = roomRotation([], day);
  assert.equal(initial.goal, 25);
  assert.equal(initial.interval, 7);
  assert.equal(initial.plan.length, 25);
  const completed = initial.plan.map(room => inspection(room, day));
  const after = roomRotation([completed[0], completed[0]], day);
  assert.equal(after.goal, 25);
  assert.equal(after.done.length + after.plan.length, 25);
  assert.deepEqual(after.plan, initial.plan.slice(1));
  assert.deepEqual(roomRotation(completed, day).plan, []);
  const tomorrow = roomRotation(completed, addDays(day, 1));
  assert.equal(tomorrow.plan.length, 25);
  assert.ok(tomorrow.plan.every(room => !initial.plan.includes(room)));
});

test("the next action and floor headings keep the oldest visit first, even across floors", () => {
  const day = "2026-11-11";
  const history = [inspection("302", "2026-10-01"), inspection("201", "2026-10-02"),
    inspection("103", "2026-10-03"), inspection("101", "2026-10-04"), inspection("102", "2026-10-05")];
  const eligible = history.map(record => record.room);
  const rotation = roomRotation(history, day, 4, 7, [], eligible);
  assert.deepEqual(rotation.candidates, ["302", "201", "103", "101", "102"]);
  assert.deepEqual(rotation.planByFloor, [
    { label: "3e étage", rooms: ["302"] }, { label: "2e étage", rooms: ["201"] }, { label: "1er étage", rooms: ["103", "101"] },
  ]);
  assert.deepEqual(rotation.plan, ["302", "201", "103", "101"]);
  assert.equal(rotation.next, "302");
  assert.equal(nextAfterVisit(rotation, "302", true), "201");
});

test("short days cover all 85 rooms before a second visit, even after reloading the history", () => {
  const history = rooms.map(room => inspection(room, "2026-11-16"));
  const seen = new Set<string>();
  const dailyCapacity = 5;
  for (let shift = 0; shift < Math.ceil(rooms.length / dailyCapacity); shift++) {
    const day = addDays("2026-11-30", shift);
    for (let n = 0; n < dailyCapacity && seen.size < rooms.length; n++) {
      const rotation = roomRotation([...history].reverse(), day);
      assert.deepEqual(rotation.planByFloor.flatMap(floor => floor.rooms), rotation.plan);
      const room = rotation.next!;
      assert.ok(room && !seen.has(room), `unnecessary repeat on ${day} in room ${room}`);
      seen.add(room);
      history.push(inspection(room, day));
      assert.equal(nextAfterVisit(rotation, room, true), roomRotation(history, day).next);
    }
  }
  assert.equal(seen.size, rooms.length);
});

test("long waits remain visible beyond the quota and recent room 319 stays out across New Year", () => {
  const history = [
    inspection("319", "2026-11-01"), inspection("319", "2026-12-29", "mauvais"),
    inspection("329", "2026-11-13"), inspection("304", "2026-11-30"),
    inspection("219", "2026-12-01"), inspection("320", "2026-10-01"),
  ];
  const scope = ["319", "329", "304", "219"];
  const today = roomRotation(history, "2026-12-30", 1, 7, [], scope);
  assert.deepEqual(today.longWait, ["329", "304"]);
  assert.deepEqual(today.plan, ["329"]);
  assert.deepEqual(today.candidates, ["329", "304", "219"]);
  assert.equal(today.byRoom.get("319")?.dueOn, "2027-01-05");
  for (let elapsed = 1; elapsed <= 7; elapsed++) {
    const rotation = roomRotation([...history].reverse(), addDays("2026-12-29", elapsed), 25, 7, [], scope);
    assert.equal(rotation.plan.includes("319"), elapsed === 7);
  }
});

test("continue the route on unattempted floors before retrying a partial visit", () => {
  const day = "2026-11-11";
  const history = [inspection("101", day, "bon", true)];
  const rotation = roomRotation(history, day, 3, 7, [], ["101", "201", "302"]);
  assert.deepEqual(rotation.plan, ["201", "302", "101"]);
  assert.equal(rotation.next, "201");
  assert.equal(nextAfterVisit(rotation, "201", true), "302");
  const last = roomRotation([...history, inspection("201", day), inspection("302", day)], day, 3, 7, [], ["101", "201", "302"]);
  assert.equal(last.next, "101");
});

test("the next action respects the goal after a manual visit, recheck, partial or newly vacant room", () => {
  const day = "2026-11-11", scope = ["101", "102", "201"];
  const initial = roomRotation([], day, 1, 7, [], scope);
  assert.equal(nextAfterVisit(initial, "102", true), undefined);
  assert.equal(nextAfterVisit(initial, "101", false), "102");
  assert.equal(nextAfterVisit(initial, "101", true, true), "102");
  const secondPass = roomRotation([inspection("101", day, "bon", true), inspection("102", day, "bon", true)], day, 1, 7, [], ["101", "102"]);
  assert.deepEqual(secondPass.plan, ["101"]);
  assert.equal(nextAfterVisit(secondPass, "101", false), undefined);
  const complete = inspection("102", day);
  const atGoal = roomRotation([complete], day, 1, 7, [], scope);
  assert.equal(atGoal.next, undefined);
  assert.equal(nextAfterVisit(atGoal, "102", true), undefined);
  assert.equal(nextAfterVisit(atGoal, "102", false), undefined);
  const extended = roomRotation([complete], day, 2, 7, [], scope);
  assert.equal(nextAfterVisit(extended, "102", true), "101");
  assert.equal(nextAfterVisit(extended, "201", true), undefined);
  assert.equal(nextAfterVisit(extended, "114", true), undefined);
});

test("completing an unplanned room removes the last eligible slot without displacing the oldest", () => {
  const day = "2026-11-11", scope = ["101", "201", "302"];
  const history = [inspection("101", "2026-10-11"), inspection("201", "2026-10-10"), inspection("302", "2026-10-13")];
  const initial = roomRotation(history, day, 2, 7, [], scope);
  assert.deepEqual(initial.plan, ["201", "101"]);
  assert.equal(nextAfterVisit(initial, "302", true), "201");
  assert.equal(nextAfterVisit(initial, "302", true), roomRotation([...history, inspection("302", day)], day, 2, 7, [], scope).next);
});

test("repeated poor conditions leave all rooms on a weekly cycle within 25 daily slots", () => {
  const bad = new Set(rooms.slice(0, 60)), start = "2026-10-01";
  const history = rooms.map(room => inspection(room, start, bad.has(room) ? "mauvais" : "bon"));
  const hits = new Map(rooms.map(room => [room, [] as number[]]));
  for (let elapsed = 1; elapsed < 35; elapsed++) {
    const day = addDays(start, elapsed), rotation = roomRotation(history, day);
    assert.equal(rotation.goal, 25);
    assert.equal(rotation.plan.length, Math.min(25, rotation.due.length));
    assert.equal(new Set(rotation.plan).size, rotation.plan.length);
    if (elapsed < 7) assert.deepEqual(rotation.plan, []);
    for (const room of rotation.plan) {
      hits.get(room)!.push(elapsed);
      history.push(inspection(room, day, bad.has(room) ? "mauvais" : "bon"));
    }
  }
  for (const [room, dates] of hits) {
    assert.ok(dates[0] >= 7 && dates[0] < 7 + Math.ceil(rooms.length / 25), room);
    assert.deepEqual(dates, [dates[0], dates[0] + 7, dates[0] + 14, dates[0] + 21], room);
  }
});

test("every never-completed room receives a first full control before early repeat visits can monopolize the tour", () => {
  const history: RoomEntry[] = [], seen = new Set<string>(), start = "2026-10-01";
  const goal = 25, rounds = Math.ceil(rooms.length / goal);
  for (let elapsed = 0; elapsed < rounds; elapsed++) {
    const day = addDays(start, elapsed), rotation = roomRotation(history, day);
    const unseenCount = rooms.length - seen.size;
    assert.equal(rotation.plan.filter(room => !seen.has(room)).length, Math.min(goal, unseenCount));
    for (const room of rotation.plan) {
      seen.add(room);
      history.push(inspection(room, day, "mauvais"));
    }
  }
  assert.deepEqual([...seen].sort(), [...rooms].sort());
});

test("poor rooms remain visible and return on the seventh day across month, year and daylight-saving boundaries", () => {
  for (const observed of ["2026-01-30", "2026-12-30", "2026-03-27", "2026-10-23"]) {
    const history = [inspection("101", observed, "mauvais")];
    for (let elapsed = 0; elapsed < 7; elapsed++) {
      const before = roomRotation(history, addDays(observed, elapsed), 5, 7, [], ["101"]);
      assert.deepEqual(before.priorityRooms, ["101"], `${observed} + ${elapsed}`);
      assert.equal(before.plan.includes("101"), false);
      assert.equal(before.byRoom.get("101")?.dueOn, addDays(observed, 7));
    }
    const due = roomRotation(history, addDays(observed, 7), 5, 7, [], ["101"]);
    assert.deepEqual(due.priorityRooms, ["101"]);
    assert.deepEqual(due.plan, ["101"]);
  }
});

test("repeated partial observations never renew complete-control coverage or hide an overdue room", () => {
  const history = [inspection("101", "2026-10-01")];
  for (let elapsed = 0; elapsed < 6; elapsed++) {
    const day = addDays("2026-10-15", elapsed), partial = inspection("101", day, "mauvais", true);
    assert.equal(completeRoomInspection(partial), false);
    history.push(partial);
    const rotation = roomRotation(history, day, 5, 7, [], ["101"]);
    assert.equal(rotation.covered, 0);
    assert.deepEqual(rotation.done, []);
    assert.deepEqual(rotation.plan, ["101"]);
    assert.deepEqual(rotation.priorityRooms, ["101"]);
    assert.equal(rotation.latestComplete.get("101")?.date, "2026-10-01");
    assert.equal(rotation.byRoom.get("101")?.regularDueOn, "2026-10-08");
    assert.equal(rotation.byRoom.get("101")?.dueOn, "2026-10-08");
  }
});

test("an incomplete poor first visit is highlighted and remains due until fully checked", () => {
  const record = inspection("101", "2026-11-11", "mauvais", true);
  const rotation = roomRotation([record], record.date, 5, 7, [], ["101", "102"]);
  assert.equal(rotation.covered, 0);
  assert.deepEqual(rotation.done, []);
  assert.deepEqual(rotation.neverRooms, ["101", "102"]);
  assert.deepEqual(rotation.priorityRooms, ["101"]);
  assert.equal(rotation.byRoom.get("101")?.dueOn, undefined);
  assert.deepEqual(rotation.partialToday, ["101"]);
  assert.deepEqual(rotation.plan, ["102", "101"]);
});

test("a partial visit lets other due rooms go first and stays available to finish after their first pass", () => {
  const day = "2026-11-11", scope = ["101", "102", "103"];
  const history = [inspection("101", day, "bon", true), inspection("102", "2026-10-01")];
  const rotation = roomRotation(history, day, 3, 7, [], scope);
  assert.deepEqual(rotation.plan, ["103", "102", "101"]);
  assert.deepEqual(rotation.done, []);
  const finished = roomRotation([...history, inspection("103", day), inspection("102", day)], day, 3, 7, [], scope);
  assert.deepEqual(finished.plan, ["101"]);
  assert.deepEqual(finished.partialToday, ["101"]);
  const allDone = roomRotation([...history, ...scope.map(room => inspection(room, day))], day, 3, 7, [], scope);
  assert.deepEqual(allDone.partialToday, []);
  assert.deepEqual(allDone.done, scope);
  assert.deepEqual(allDone.plan, []);
});

test("an obstructed radiator is recorded normally without overriding the tour, quota or eligibility", () => {
  const day = "2026-11-11", room = "114", record = inspection(room, day);
  record.checks = record.checks.map(check => check.key === "radiator_clear" ? { ...check, result: "probleme" } : check);
  const history = [record];
  const today = roomRotation(history, day, 1, 7, [], ["101", room]);
  assert.deepEqual(today.done, [room]);
  assert.deepEqual(today.plan, []);
  assert.deepEqual(today.priorityRooms, []);
  const dueDay = addDays(day, 7);
  assert.deepEqual(roomRotation(history, dueDay, 1, 7, [], ["101", room]).plan, ["101"]);
  assert.deepEqual(roomRotation(history, dueDay, 1, 7, [room], [room]).plan, []);
  assert.equal(roomRotation(history, dueDay, 1, 7, [], ["101"]).byRoom.has(room), false);
});

test("daily goal and postponement never remove the remaining due queue", () => {
  const eligible = rooms.slice(0, 12), day = "2026-11-11";
  const completed = inspection(eligible[0], day);
  const postponed = [eligible[1], eligible[2]];
  const rotation = roomRotation([completed], day, 1, 7, postponed, eligible);
  assert.deepEqual(rotation.done, [eligible[0]]);
  assert.deepEqual(rotation.plan, []);
  assert.deepEqual(rotation.due, eligible.slice(1));
  assert.deepEqual(rotation.candidates, eligible.slice(3));
  assert.equal(rotation.next, undefined);
  const tomorrow = roomRotation([completed], addDays(day, 1), 1, 7, [], eligible);
  assert.equal(tomorrow.next, eligible[1]);
  const extended = roomRotation([completed], day, 6, 7, postponed, eligible);
  assert.deepEqual(extended.plan, eligible.slice(3, 8));
  assert.equal(extended.plan.length + extended.done.length, 6);
});

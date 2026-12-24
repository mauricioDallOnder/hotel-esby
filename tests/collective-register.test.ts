import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { collectiveSchema } from "../lib/collectiveSchema";
import { type CollectiveData, type CollectiveRequest, type ObservationFields, parisNow } from "../lib/collective";
import { planCollective, type RegisterRow } from "../lib/collectiveRegister";
import type { RegisterSource } from "../lib/collectiveStays";
import type { WorkEvent } from "../lib/rooms";
import { createSessionToken, loginIdentity, verifySessionToken } from "../lib/auth";

const staff = {actor:"Agent test", actorId:"test", direction:false};
const boss = {actor:"Direction", actorId:"supervisor", direction:true};
const now = "2026-03-19T13:00";
function roster(room:string, date:string, guestName:string, previous?:WorkEvent): WorkEvent {
  return {type:"createWorkEvent", kind:"roomAvailability", targetId:room, room, date, free:!guestName,
    guestName:guestName || undefined, stayUntil:guestName ? "2026-03-30" : undefined, occurredAt:date+"T07:00:00Z",
    actor:"Test", version:1, updatedAt:date+"T07:00:00Z", notes:"", id:randomUUID(), occupancyImportId:randomUUID(),
    submissionHash:"test", expectedRevision:previous ? previous.expectedRevision+1 : 0, expectedPreviousEventId:previous?.id || null};
}
const fields: ObservationFields = {room:"204", occurredAt:"2026-03-05T17:55", categories:["noise","running"],
  origin:"resident", description:"Exemple fictif", interventions:["verbal","rules"], status:"pending"};
function setup() {
  const first = roster("204","2026-03-02","Occupation fictive A");
  const source:RegisterSource = {workEvents:[first], roomInspections:[], familyEvents:[]};
  const rows = new Map<string,RegisterRow>();
  const run = (cmd:CollectiveRequest, user = staff, retention?:number) => {
    const plan = planCollective(source, [...rows.values()], collectiveSchema.parse(cmd), user, now, randomUUID(), retention);
    for (const row of plan.writes) rows.set(row.id, row);
    return plan.result as CollectiveData;
  };
  const id = randomUUID();
  const create = {type:"create" as const, id, stayId:first.id, ...fields};
  return {source, first, id, create, run, rows};
}

test("Paris wall time, DST, strict lists, limits, invalid room and forged authors", () => {
  const {create, run} = setup();
  assert.equal(parisNow(new Date("2026-06-02T22:03:00Z")), "2026-06-03T00:03");
  for (const patch of [{actor:"Direction"}, {direction:true}, {room:"999"}, {occurredAt:"2026-03-29T02:05"},
    {occurredAt:"2026-02-31T12:15"}, {categories:[]}, {categories:["noise","noise"]}, {interventions:["none","verbal"]},
    {origin:"bogus"}, {description:"a".repeat(3001)}, {status:"unknown"}]) {
    assert.equal(collectiveSchema.safeParse({...create,...patch}).success,false);
  }
  assert.throws(() => run({...create, occurredAt:"2026-03-19T14:00"}), /futur/);
  assert.throws(() => run({...create, occurredAt:"2026-03-01T22:00"}), /occupation/);
  assert.throws(() => run({...create, room:"201"}), /occupation/);
});
test("absences keep the stay open and the old improvement category is only valid on existing records", () => {
  const {run, create, id, first, rows} = setup();
  assert.throws(() => run({...create, categories:["improvement"]}), /plus disponible/);
  const data = run({...create, categories:["absence"]});
  assert.equal(data.stays[0].id, first.id);
  assert.deepEqual(data.stays[0].rooms, ["204"]);
  assert.deepEqual(data.observations[0].categories, ["absence"]);
  const edit = {type:"edit" as const, id, version:1, ...fields};
  assert.throws(() => run({...edit, categories:["improvement"]}, boss), /plus disponible/);
  const legacy = rows.get(id);
  assert.ok(legacy?.kind === "observation");
  rows.set(id, {...legacy, categories:["improvement"]});
  const corrected = run({...edit, categories:["improvement"], description:"Correction fictive"}, boss);
  assert.deepEqual(corrected.observations[0].categories, ["improvement"]);
});
test("unique receipts, immutable observation text on follow-up, version, audit, removal and export", () => {
  const {run, create, first, id, rows} = setup();
  assert.equal(run(create).observations[0].actor, staff.actor);
  assert.equal(run(create).observations.length,1);
  assert.throws(() => run({type:"edit",id,version:1,...fields}), /accès/);
  assert.throws(() => run({...create, description:"Autre"}));
  const follow = run({type:"follow", id, version:1, interventions:["family"], status:"ongoing", notes:"Rappel effectué."});
  assert.equal(follow.observations[0].description,fields.description);
  assert.equal(follow.observations[0].followUps.length,1);
  assert.throws(() => run({type:"resolve",id,version:1}), /actualisez/i);
  const edit = run({type:"edit",id,version:2,...fields,description:"Corrigé."},boss);
  assert.equal(edit.observations[0].actor,staff.actor);
  assert.equal(edit.observations[0].followUps[0].notes,"Rappel effectué.");
  assert.equal(run({type:"resolve",id,version:3}).observations[0].resolvedAt,now);
  assert.throws(() => run({type:"export",stayId:first.id,versions:[{id,version:3}]}));
  assert.deepEqual(run({type:"export",stayId:first.id,versions:[{id,version:4}]}),{authorized:true});
  const stored = rows.get(id);
  assert.ok(stored?.kind === "observation" && stored.audit.length === 4 && stored.audit[2].actorId === boss.actorId);
  assert.throws(() => run({type:"delete",id,version:4}), /accès/);
  assert.deepEqual(run({type:"delete",id,version:4},boss).observations,[]);
  assert.equal(rows.get(id)?.kind,"removed");
  assert.doesNotMatch(JSON.stringify(rows.get(id)),/Corrigé|Rappel effectué/);
  assert.throws(() => run(create));
});
test("reimport, turnover, empty room, archives, configured retention and protection of old records", () => {
  const {run,create,source,first,id,rows} = setup();
  run(create);
  const renewed = roster("204","2026-03-06",first.guestName!,first);
  source.workEvents.push(renewed);
  assert.equal(run({type:"list"}).stays[0].id,first.id);
  const left = roster("204","2026-03-07","",renewed);
  source.workEvents.push(left);
  assert.deepEqual(run({type:"list"}).vacant,["204"]);
  assert.deepEqual(run({type:"list"},boss).observations,[]);
  assert.throws(() => run({type:"archive",stayId:first.id}),/accès/);
  assert.throws(() => run({type:"export",stayId:first.id,versions:[{id,version:1}]}),/accès/);
  assert.throws(() => run({type:"edit",id,version:1,...fields}), /accès/);
  assert.throws(() => run({type:"resolve",id,version:1}),/accès/);
  assert.throws(() => run({...create,id:randomUUID()}),/accès/);
  const replacement = roster("204","2026-03-08",first.guestName!,left);
  source.workEvents.push(replacement);
  const list = run({type:"list"});
  assert.equal(list.stays[0].id,replacement.id);
  assert.equal(list.observations.length,0);
  assert.doesNotMatch(JSON.stringify(list),/Occupation fictive|Exemple fictif/);
  assert.equal(run({type:"archive",stayId:first.id},boss).observations.length,1);
  assert.throws(() => run({...create,id:randomUUID(),stayId:replacement.id}),/occupation/);
  run({type:"list"},boss,10);
  assert.equal(rows.get(id)?.kind,"removed");
  assert.throws(() => run({type:"archive",stayId:first.id},boss,10), /accès/);
});
test("the Direction overview indexes a closed shared stay once, without private text or a new occupation", () => {
  const {run, source, create, first, id} = setup();
  const linked = roster("205", first.date, first.guestName!);
  first.linkedRooms = linked.linkedRooms = ["204", "205"];
  linked.occupancyImportId = first.occupancyImportId;
  source.workEvents.push(linked);
  const index = {type:"list", includeArchives:true} as const;
  run({...create, room:"205", categories:["absence"]});
  run({type:"follow", id, version:1, interventions:["family"], status:"ongoing", notes:"Suivi confidentiel"});
  source.workEvents.push(roster("204","2026-03-07","Autre occupation",first));
  const partial = run(index,boss);
  assert.deepEqual(partial.archiveIndex, []);
  assert.equal(partial.observations.length, 1);
  source.workEvents.push(roster("205","2026-03-07","",linked));
  assert.throws(() => run(index), {code:403});
  assert.equal(collectiveSchema.safeParse({...index, room:"204"}).success, false);
  assert.equal(collectiveSchema.safeParse({...index, includeArchives:"true"}).success, false);
  for (const user of [boss, staff]) {
    assert.ok(!("archiveIndex" in run({type:"list"}, user)));
    assert.ok(!("archiveIndex" in run({type:"list", room:"204"}, user)));
  }
  const data = run(index,boss);
  assert.deepEqual(data.observations, []);
  assert.deepEqual(data.stays.map(s => s.rooms), [["204"]]);
  assert.deepEqual(data.archiveIndex, [{
    id, stayId:first.id, room:"205", occurredAt:fields.occurredAt, createdAt:now, categories:["absence"],
    origin:fields.origin, interventions:fields.interventions, status:"ongoing", rooms:["204","205"],
    from:"2026-03-02T08:00", until:"2026-03-07T08:00", followUps:[{at:now, interventions:["family"]}],
  }]);
  const detail = run({type:"archive", stayId:first.id},boss);
  assert.equal(detail.observations[0].followUps[0].notes, "Suivi confidentiel");
  assert.ok(!("archiveIndex" in detail));
  assert.deepEqual(run(index,boss,10).archiveIndex, []);
});
test("the archive index excludes removed observations and facts outside a corrected stay", () => {
  const {run, source, first, create, id} = setup();
  const index = {type:"list", includeArchives:true} as const;
  run(create);
  run({...create, id:randomUUID(), occurredAt:"2026-03-09T15:00"});
  source.workEvents.push(roster("204","2026-03-07","",first));
  assert.deepEqual(run(index,boss).archiveIndex?.map(entry => entry.id), [id]);
  run({type:"delete", id, version:1},boss);
  assert.deepEqual(run(index,boss).archiveIndex, []);
});
test("explicit transfer keeps rooms of facts, rejects overlap, supports reversal and retroactive events", () => {
  const {run,create,source,first} = setup();
  run(create);
  const to = roster("302","2026-03-10",first.guestName!);
  source.workEvents.push(to);
  const verify = {type:"verify" as const,room:"302",id:to.id,previousId:first.id};
  assert.throws(() => run(verify,boss));
  source.workEvents.push(roster("204","2026-03-10","",first));
  assert.throws(() => run(verify), /accès/);
  run(verify,boss);
  const transferred = run({type:"list"});
  assert.deepEqual(transferred.stays[0].rooms,["302"]);
  assert.equal(transferred.observations[0].room,"204");
  assert.equal(transferred.stays[0].from,"2026-03-02T08:00");
  assert.throws(() => run({...create,id:randomUUID(),room:"302"}), /occupation/);
  assert.throws(() => run({...create,id:randomUUID(),occurredAt:"2026-03-10T08:00"}), /occupation/);
  run({...create,id:randomUUID(),occurredAt:"2026-03-10T07:59"});
  const result = run({...create,id:randomUUID(),room:"302",occurredAt:"2026-03-10T08:00"});
  assert.equal(result.observations.length,3);
  run({type:"verify",room:"302",id:to.id,expectedLink:first.id},boss);
  const separate = run({type:"list"});
  assert.deepEqual(separate.observations.map(o => o.room),["302"]);
  assert.equal(run({type:"archive",stayId:first.id},boss).observations.length,2);
});
test("unidentified manual stays require explicit verification, same-day replacement and expiry split history", () => {
  const {run,create,first,source} = setup();
  first.guestName = undefined; first.occupancyImportId = undefined;
  assert.throws(() => run(create));
  assert.deepEqual(run({type:"list"}).unverified,["204"]);
  const verify = {type:"verify" as const,room:"204",id:first.id};
  assert.throws(() => run(verify),/accès/);
  run(verify,boss);
  run(create);
  const replacement = roster("204","2026-03-02","Exemple B",first);
  replacement.occurredAt = "2026-03-02T12:02:00Z";
  source.workEvents.push(replacement);
  const data = run({type:"list"});
  assert.equal(data.stays[0].from,"2026-03-02T13:02");
  assert.deepEqual(data.observations,[]);
  replacement.stayUntil = "2026-03-16";
  assert.deepEqual(run({type:"list"}).unverified,["204"]);
});
test("reciprocal linked rooms share one stay, while a name alone never joins two rooms", () => {
  const {run,source,first,create} = setup();
  const linked = roster("205",first.date,first.guestName!);
  const extra = roster("206",first.date,first.guestName!);
  first.linkedRooms = linked.linkedRooms = ["204","205"];
  linked.occupancyImportId = first.occupancyImportId;
  source.workEvents.push(linked, extra);
  assert.deepEqual(run(create).stays.map(s=>s.rooms),[["204","205"],["206"]]);
  assert.throws(() => run({...create,id:randomUUID(),room:"206"}),/occupation/);
  assert.equal(run({...create,id:randomUUID(),room:"205"}).observations.length,2);
  assert.equal(run({type:"list",room:"206"}).observations.length,0);
  assert.equal(run({type:"list",room:"205"}).observations.length,2);
});
test("a definitive departure closes the stay, while a temporary absence does not", () => {
  const {run, source, create} = setup();
  run(create);
  const event = {
    type:"createFamilyEvent" as const, id:randomUUID(), version:1, submissionHash:"test", actor:"Test", notes:"",
    date:"2026-03-08", room:"204", returnDate:"", family:"Occupation fictive A", updatedAt:"2026-03-08T11:00:00Z",
  };
  source.familyEvents.push({...event, kind:"absence"});
  assert.equal(run({type:"list"}).observations.length,1);
  source.familyEvents.push({...event, id:randomUUID(), kind:"depart"});
  assert.deepEqual(run({type:"list"}).vacant,["204"]);
  assert.equal(run({type:"list"}).observations.length,0);
  assert.throws(() => run({...create,id:randomUUID(),occurredAt:"2026-03-08T12:00"},boss),/occupation/);
});
test("an afternoon roster does not absorb a morning observation or departure from a prior stay", () => {
  const {run, source, create, first} = setup();
  run({...create, occurredAt:"2026-03-08T08:00"});
  source.familyEvents.push({
    type:"createFamilyEvent", kind:"depart", id:randomUUID(), version:1, submissionHash:"test", actor:"Test", notes:"",
    date:"2026-03-08", room:"204", returnDate:"", family:"Occupation fictive A", updatedAt:"2026-03-08T09:00:00Z",
  });
  const next = roster("204","2026-03-08","Occupation fictive B",first);
  next.occurredAt = "2026-03-08T14:00:00Z";
  source.workEvents.push(next);
  const current = run({type:"list"});
  assert.equal(current.stays[0].from,"2026-03-08T15:00");
  assert.deepEqual(current.observations,[]);
  assert.equal(run({type:"archive", stayId:first.id},boss).observations.length,1);
  for (const time of ["08:00","10:00","14:59"])
    assert.throws(() => run({...create,id:randomUUID(),stayId:next.id,occurredAt:"2026-03-08T"+time}), /occupation/);
  assert.equal(run({...create,id:randomUUID(),stayId:next.id,occurredAt:"2026-03-08T15:00"}).observations.length,1);
});
test("broken or duplicate occupancy revisions fail closed", () => {
  const {run, source, first, create} = setup();
  run(create);
  const next = roster("204","2026-03-06","Occupation fictive A",first);
  source.workEvents.push({...next,expectedPreviousEventId:randomUUID()});
  assert.equal(run({type:"list"}).observations.length,0);
  source.workEvents.push({...first,room:"205",targetId:"205"});
  assert.throws(() => run({type:"list"}), /identifiants/);
});
test("individual session signs the configured account and revocation invalidates it", () => {
  const initial = process.env.APP_STAFF_ACCOUNTS;
  try {
    process.env.APP_STAFF_ACCOUNTS = JSON.stringify([{id:"agent-test",role:"employe",label:"Test",password:"test-personnel"}]);
    assert.deepEqual(loginIdentity("test-personnel","employe"),{id:"agent-test"});
    assert.equal(loginIdentity("test-personnel","direction"),null);
    const token = createSessionToken("employe",1000,"agent-test");
    assert.equal(verifySessionToken(token,2000),"employe");
    delete process.env.APP_STAFF_ACCOUNTS;
    assert.equal(verifySessionToken(token,2000),null);
  } finally { if (initial !== undefined) process.env.APP_STAFF_ACCOUNTS = initial; }
});

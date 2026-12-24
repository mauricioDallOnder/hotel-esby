import type {
  CollectiveArchiveEntry, CollectiveData, CollectiveRequest, CollectiveReview, CollectiveStay, Observation, ObservationFields,
} from "./collective";
import { fitsStay } from "./collective";
import { stayRegister, type RegisterSource, type Verification } from "./collectiveStays";

export type CollectiveActor = {actor: string; actorId: string; direction: boolean};
type Audit = {at: string; actorId: string; action: string; changed?: string[]};
type RecordRow = Observation & {kind: "observation"; audit: Audit[]};
type Removed = {id: string; kind: "removed"; version: number; updatedAt: string; actorId: string};
export type RegisterRow = RecordRow | Verification | Removed;
export type RegisterResult = CollectiveData | CollectiveReview | { authorized: true };
type Plan = { result: RegisterResult; writes: RegisterRow[] };
function fail(message: string, code = 409): never {
  throw Object.assign(new Error(message), {code, registerError: true});
}
function deny(): never { return fail("Vous n’avez pas accès à cette occupation.", 403); }
function conflict(): never { return fail("La fiche a changé. Actualisez avant de réessayer."); }
function observationFields(row: ObservationFields): ObservationFields {
  const {room, occurredAt, categories, origin, description, interventions, status} = row;
  return {room, occurredAt, categories, origin, description, interventions, status};
}
function visible(row: RecordRow, stayId: string): Observation {
  const {id, actor, createdAt, updatedAt, version, resolvedAt, followUps} = row;
  return {...observationFields(row), id, actor, createdAt, updatedAt, version, resolvedAt, followUps, stayId};
}

/** Run under the storage lock. Only an explicit archive request returns the text
 * of a closed stay. The Direction overview receives filter metadata separately. */
export function planCollective(
  source: RegisterSource, rows: RegisterRow[], command: CollectiveRequest, user: CollectiveActor,
  now: string, followId: string, retentionDays?: number,
): Plan {
  const {actor, actorId, direction} = user;
  if (!actor || !actorId || typeof direction !== "boolean" ||
      !["list", "review", "verify", "archive", "export", "create", "edit", "follow", "resolve", "delete"].includes(command.type)) deny();
  const includeArchives = command.type === "list" && command.includeArchives === true;
  if (includeArchives && (!direction || command.room !== undefined)) deny();
  const byId = new Map(rows.map(row => [row.id, row]));
  if (byId.size !== rows.length) fail("Identifiants en double. Faites vérifier le registre.", 409);
  const checks = rows.filter((row): row is Verification => row.kind === "verification");
  const registry = stayRegister(source, checks, now);
  const {canonical, vacant, unverified, stays, candidates} = registry;
  const writes: RegisterRow[] = [];
  const remove = (row: RecordRow, author: string): Removed => ({
    kind: "removed", id: row.id, actorId: author, updatedAt: now, version: row.version + 1,
  });
  const expired = new Set<string>();
  if (retentionDays && Number.isSafeInteger(retentionDays) && retentionDays > 0) {
    const cutoff = Date.parse(now + "Z") - retentionDays * 86400000;
    for (const stay of stays.values()) {
      if (!stay.rooms.length && stay.until && Date.parse(stay.until + "Z") <= cutoff) expired.add(stay.id);
    }
    for (const row of rows) {
      if (row.kind === "observation" && expired.has(canonical(row.stayId))) {
        const erased = remove(row, "retention");
        byId.set(row.id, erased);
        writes.push(erased);
      }
    }
  }
  function isArchive(stay: CollectiveStay): stay is CollectiveStay & {until: string} {
    return !stay.rooms.length && !!stay.until && stay.until <= now && !expired.has(stay.id);
  }
  const access = (stayId: string) => {
    const stay = stays.get(stayId);
    if (!stay || (!stay.rooms.length && (!direction || !isArchive(stay)))) deny();
    return stay;
  };
  function snapshot(archiveId?: string): Plan {
    const room = command.type === "list" && command.room;
    const scope = archiveId ? [access(archiveId)] :
      [...stays.values()].filter(stay => room ? stay.rooms.includes(room) : stay.rooms.length);
    const allowed = new Set(scope.map(stay => stay.id));
    const observations: Observation[] = [];
    const archiveIndex: CollectiveArchiveEntry[] | undefined = includeArchives ? [] : undefined;
    for (const row of byId.values()) {
      if (row.kind !== "observation") continue;
      const stayId = canonical(row.stayId);
      const stay = stays.get(stayId);
      if (!stay || !fitsStay(stay, row.room, row.occurredAt)) continue;
      if (allowed.has(stayId)) observations.push(visible(row, stayId));
      else if (archiveIndex && isArchive(stay)) {
        const {id, room, occurredAt, createdAt, categories, origin, interventions, status} = row;
        archiveIndex.push({
          id, stayId, room, occurredAt, createdAt, categories, origin, interventions, status,
          rooms: [...new Set(stay.segments.map(segment => segment.room))], from: stay.from, until: stay.until,
          followUps: row.followUps.map(({at, interventions}) => ({at, interventions})),
        });
      }
    }
    return {result: {actor, direction, vacant, unverified, stays: scope, observations, ...(archiveIndex && {archiveIndex})}, writes};
  }
  if (command.type === "list") return snapshot();
  if (command.type === "archive") {
    if (!direction || access(command.stayId).rooms.length) deny();
    return snapshot(command.stayId);
  }
  if (command.type === "export") {
    const stay = access(command.stayId);
    const versions = new Map(command.versions.map(row => [row.id, row.version]));
    if (versions.size !== command.versions.length) conflict();
    for (const row of byId.values()) {
      if (row.kind !== "observation" || canonical(row.stayId) !== command.stayId) continue;
      if (!fitsStay(stay, row.room, row.occurredAt)) continue;
      if (versions.get(row.id) !== row.version) conflict();
      versions.delete(row.id);
    }
    if (versions.size) conflict();
    return {result: {authorized: true}, writes};
  }
  if (command.type === "review" || command.type === "verify") {
    if (!direction) deny();
    const segment = candidates.get(command.room);
    const prior = segment && byId.get(segment.id);
    if (prior && prior.kind !== "verification") conflict();
    const previousId = prior?.previousId;
    if (command.type === "review") {
      const candidate = segment && {id: segment.id, from: segment.from, confirmed: segment.confirmed, previousId};
      const archives = [...stays.values()].filter(s => isArchive(s) && s.segments.some(seg => seg.room === command.room))
        .sort((a,b) => b.from.localeCompare(a.from));
      return { result: { candidate, archives }, writes };
    }
    if (!segment || command.id !== segment.id || previousId !== command.expectedLink) conflict();
    if (command.previousId) {
      const previous = access(command.previousId);
      if (previous.rooms.length || !previous.until || previous.until > segment.from || previous.from >= segment.from ||
          previous.id === segment.id || canonical(segment.id) !== segment.id || !segment.confirmed) {
        fail("Vérifiez les dates et les occupations avant de relier les deux séjours.");
      }
    } else if (segment.confirmed && !previousId) conflict();
    const verification: Verification = {kind: "verification", id: segment.id, previousId: command.previousId,
      version: (prior?.version || 0) + 1, updatedAt: now, actorId,
      changes: [...(prior?.changes || []), {at:now, actorId, action:command.previousId ? "link" : previousId ? "unlink" : "confirm"}]};
    return { result: {authorized: true}, writes: [...writes, verification] };
  }

  const current = byId.get(command.id);
  if ((command.type === "delete" || command.type === "edit") && !direction) deny();
  if ((command.type === "create" || command.type === "edit") && command.categories.includes("improvement") &&
      (command.type === "create" || current?.kind !== "observation" || !current.categories.includes("improvement")))
    fail("Ce type d’observation n’est plus disponible.", 400);
  let next: RegisterRow;
  const audit: Audit = { at: now, actorId, action: command.type };
  const anchor = (stayId: string, fields: ObservationFields) => {
    const stay = access(stayId);
    if (fields.occurredAt > now) fail("L’observation ne peut pas être datée dans le futur.", 400);
    if (!fitsStay(stay, fields.room, fields.occurredAt))
      fail("Cette date ne correspond pas à l’occupation de la chambre. Vérifiez le séjour.");
    const segment = registry.segments.find(s => s.room === fields.room && canonical(s.id) === stayId &&
      s.from <= fields.occurredAt && (!s.until || fields.occurredAt < s.until));
    if (!segment) conflict();
    return segment.id;
  };
  if (command.type === "create") {
    const {stayId} = command;
    const fields = {id:command.id, ...observationFields(command)};
    const segmentId = anchor(stayId, fields);
    if (current) {
      if (current.kind !== "observation" || current.stayId !== segmentId || current.audit[0].actorId !== actorId ||
          Object.entries(fields).some(([key, value]) => JSON.stringify(current[key as keyof RecordRow]) !== JSON.stringify(value))) conflict();
      return snapshot(access(stayId).rooms.length ? undefined : stayId);
    }
    next = {...fields, kind:"observation", stayId:segmentId, actor, createdAt:now, updatedAt:now, version:1,
      ...(fields.status === "resolved" ? {resolvedAt:now} : {}), followUps:[], audit:[audit]};
  } else {
    if (!current || current.kind !== "observation") deny();
    const stayId = canonical(current.stayId);
    access(stayId);
    if (current.version !== command.version) conflict();
    if (command.type === "delete") next = remove(current, actorId);
    else {
      next = {...current, updatedAt:now, version:current.version+1, audit:[...current.audit,audit]};
      if (command.type === "edit") {
        const fields = observationFields(command);
        if (current.followUps.some(item => item.at < fields.occurredAt)) fail("Un suivi précède cette date.", 400);
        audit.changed = Object.keys(fields).filter(key => JSON.stringify(current[key as keyof ObservationFields]) !==
          JSON.stringify(fields[key as keyof ObservationFields]));
        next = {...next, ...fields, stayId:anchor(stayId, fields)};
      } else if (command.type === "follow") {
        const {notes, status, interventions} = command;
        next.followUps = [...current.followUps, {id:followId, at:now, actor, notes, status, interventions}];
        next.status = status;
      } else if (command.type === "resolve") next.status = "resolved";
      else deny();
      if (next.status === "resolved") next.resolvedAt = current.resolvedAt || now;
      else delete next.resolvedAt;
    }
  }
  if (JSON.stringify(next).length > 420000) fail("Cette fiche a atteint la capacité du registre.", 413);
  byId.set(next.id, next);
  writes.push(next);
  const id = next.kind === "observation" ? next.stayId : current?.kind === "observation" && current.stayId;
  return snapshot(id && !access(canonical(id)).rooms.length ? canonical(id) : undefined);
}

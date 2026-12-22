import type { FamilyEvent, RoomInspection, WorkEvent } from "./rooms";
import { parisNow, type CollectiveStay } from "./collective";

export type RegisterSource = {
  workEvents: WorkEvent[]; familyEvents: FamilyEvent[]; roomInspections: RoomInspection[];
};
export type Verification = {
  kind: "verification"; id: string; version: number; updatedAt: string; actorId: string;
  previousId?: string;
  changes?: {at:string; actorId:string; action:string}[];
};
type Segment = CollectiveStay["segments"][number] & {
  id: string; confirmed: boolean; group?: string; last: WorkEvent;
};

function midnightAfter(day: string) {
  return new Date(Date.parse(day) + 86400000).toISOString().slice(0, 10) + "T00:00";
}

function eventTime(date: string, instant?: string) {
  if (instant && Number.isFinite(Date.parse(instant))) {
    const local = parisNow(new Date(instant));
    if (local.startsWith(date)) return local;
  }
  return date + "T00:00";
}

/** Build intervals from the full server ledger, never from the compact browser snapshot.
 * A reservation label alone can neither transfer a stay nor join two rooms. */
export function stayRegister(source: RegisterSource, checks: Verification[], now: string) {
  const decisions = new Map(checks.map(check => [check.id, check]));
  const segments: Segment[] = [];
  const byRoom = new Map<string, WorkEvent[]>();
  const departures = new Map<string, string[]>();
  const inspection = new Map<string, RoomInspection>();
  const vacant = new Set<string>();
  const unknown = new Set<string>();
  const revisions = new Set<string>();
  for (const event of source.workEvents) {
    if (event.kind !== "roomAvailability") continue;
    if (!event.id || revisions.has(event.id) || event.targetId !== event.room && event.targetId !== undefined)
      throw new Error("Les identifiants d’occupation doivent être vérifiés.");
    revisions.add(event.id);
    const history = byRoom.get(event.room) || [];
    history.push(event);
    byRoom.set(event.room, history);
  }
  for (const event of source.familyEvents) {
    if (event.kind !== "depart") continue;
    const dates = departures.get(event.room) || [];
    dates.push(eventTime(event.date, event.updatedAt));
    departures.set(event.room, dates);
  }
  for (const item of source.roomInspections) {
    if (item.date > now.slice(0, 10) || byRoom.has(item.room)) continue;
    const prior = inspection.get(item.room);
    if (!prior || item.date + item.updatedAt > prior.date + prior.updatedAt) inspection.set(item.room, item);
  }
  for (const [room, item] of inspection) {
    if (item.occupied === false) vacant.add(room);
    // An inspection by itself cannot identify a family.
    else if (item.occupied === true) unknown.add(room);
  }

  for (const [room, events] of byRoom) {
    events.sort((a, b) => a.expectedRevision - b.expectedRevision);
    const ends = (departures.get(room) || []).sort();
    let open: Segment | undefined;
    let lastAt = "";
    const close = (until: string) => {
      if (open && (!open.until || open.until > until)) open.until = until;
      open = undefined;
    };
    for (const [index, e] of events.entries()) {
      // When the roster is recorded on its effective day, the upload is the first
      // confirmed time. Midnight would assign earlier facts or departures to a new stay.
      const at = eventTime(e.date, e.occurredAt);
      if (at < lastAt || at > now || (index && (events[index - 1].expectedRevision + 1 !== e.expectedRevision ||
          (e.expectedPreviousEventId !== undefined && e.expectedPreviousEventId !== events[index - 1].id)))) {
        if (open) open.confirmed = false;
        open = undefined;
        unknown.add(room);
        break;
      }
      lastAt = at;
      const departed = open && ends.find(end => end >= open!.from && end < at);
      if (departed) close(departed);
      const continuation = open && e.free === false && !!e.guestName && open.last.guestName === e.guestName &&
        (!open.until || at < open.until) && JSON.stringify(e.linkedRooms) === JSON.stringify(open.last.linkedRooms);
      if (!continuation) close(at);
      if (e.free !== false) continue;
      if (!open) {
        open = { id: e.id, room, from: at, confirmed: !!e.guestName || decisions.has(e.id), last: e,
          group: e.linkedRooms && e.occupancyImportId ? e.occupancyImportId : undefined };
        segments.push(open);
      }
      open.last = e;
      open.until = e.stayUntil ? midnightAfter(e.stayUntil) : undefined;
    }
    const last = events[events.length - 1];
    if (unknown.has(room)) continue;
    if (open) {
      const departed = ends.find(end => end >= open!.from);
      if (departed && (!open.until || departed < open.until)) open.until = departed;
      if (departed && departed <= now) vacant.add(room);
      else if (!open.confirmed || (open.until && open.until <= now)) unknown.add(room);
    } else if (last.free === true) vacant.add(room);
    else unknown.add(room);
  }

  const links = new Map<string, string>();
  const batches = new Map(segments.filter(s => s.group).map(s => [s.group + "/" + s.room, s]));
  for (const s of segments) {
    if (!s.group || !s.last.linkedRooms) continue;
    const peers = s.last.linkedRooms.map(room => batches.get(s.group + "/" + room));
    if (peers.every(p => p?.confirmed && p.last.guestName === s.last.guestName &&
        JSON.stringify(p.last.linkedRooms) === JSON.stringify(s.last.linkedRooms)))
      links.set(s.id, peers[0]!.id);
  }

  const byId = new Map(segments.map(s => [s.id, s]));
  // Only a recorded Direction decision can carry a closed stay to a new segment.
  for (const check of checks) {
    const dst = byId.get(check.id), src = check.previousId && byId.get(check.previousId);
    if (src && dst && src.confirmed && dst.confirmed && src.until && src.until <= dst.from && src.from < dst.from)
      links.set(dst.id, src.id);
  }
  const canonical = (id: string) => {
    const seen = new Set<string>();
    while (links.has(id) && links.get(id) !== id && !seen.has(id)) {
      seen.add(id);
      id = links.get(id)!;
    }
    return id;
  };
  const stays = new Map<string, CollectiveStay>();
  const candidates = new Map<string, Segment>();
  for (const segment of segments) {
    const { room, from, until, confirmed } = segment;
    if (from > now || (until && from >= until)) continue;
    const current = !until || until > now;
    const events = byRoom.get(room)!;
    if (current && !vacant.has(room) && events[events.length - 1].id === segment.last.id) candidates.set(room, segment);
    if (!confirmed) continue;
    const id = canonical(segment.id);
    const stay: CollectiveStay = stays.get(id) || { id, from, until, rooms: [], segments: [] };
    if (stay.from > from) stay.from = from;
    if (!until || (stay.until && stay.until < until)) stay.until = until;
    if (current && !unknown.has(room) && !vacant.has(room)) stay.rooms.push(room);
    stay.segments.push({room, from, until});
    stays.set(id, stay);
  }
  return { stays, canonical, vacant: [...vacant], unverified: [...unknown], candidates, segments };
}

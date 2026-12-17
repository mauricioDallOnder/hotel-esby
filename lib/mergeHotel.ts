import type { Issue, State } from "./domain";
import { visibleWorkEvents } from "./work";

function mergeRecords<R extends { id: string; version?: number }>(
  old: R[] = [], fresh: R[] = [], keepPrevious?: (previous: R, incoming: R) => boolean,
): R[] {
  if (old === fresh) return old;
  const records = new Map(old.map(record => [record.id, record]));
  for (const record of fresh) {
    const previous = records.get(record.id);
    // A background read can finish after a save. Never bring a resolved issue
    // or a more recent inspection back to its older version.
    if (previous && ((previous.version || 0) > (record.version || 0) || keepPrevious?.(previous, record))) continue;
    records.set(record.id, previous && JSON.stringify(previous) === JSON.stringify(record) ? previous : record);
  }
  const merged = [...records.values()];
  // Stable references avoid recomputing every room card and rewriting the
  // device snapshot when a periodic refresh contains no changes.
  return merged.length === old.length && merged.every((record, index) => record === old[index]) ? old : merged;
}

// Receipts can arrive during a full read. All collections retain those records;
// absence deletions are authoritative and continue to use their tombstones.
export function mergeHotel<T extends State & { mode: string }>(current: T, incoming: T): T {
  if (current.mode !== incoming.mode) return incoming;
  const deleted = [...new Set([...(current.deletedFamilyEventIds || []), ...(incoming.deletedFamilyEventIds || [])])];
  const deletedFamilyEventIds = current.deletedFamilyEventIds?.length === deleted.length &&
    deleted.every((id, index) => id === current.deletedFamilyEventIds![index]) ? current.deletedFamilyEventIds : deleted;
  const allFamilies = mergeRecords(current.familyEvents, incoming.familyEvents);
  const deletedIds = new Set(deletedFamilyEventIds);
  const familyEvents = allFamilies.some(record => deletedIds.has(record.id))
    ? allFamilies.filter(record => !deletedIds.has(record.id)) : allFamilies;
  const merged = { ...incoming,
    issues: mergeRecords(current.issues, incoming.issues),
    inspections: mergeRecords(current.inspections, incoming.inspections),
    deletedFamilyEventIds,
    familyEvents,
    // A replayed receipt can lack the room type carried forward in a full snapshot.
    workEvents: visibleWorkEvents(mergeRecords(current.workEvents, incoming.workEvents,
      (old, fresh) => !!old.roomType && !fresh.roomType && old.submissionHash === fresh.submissionHash)),
    roomInspections: mergeRecords(current.roomInspections, incoming.roomInspections),
  };
  return Object.keys(merged).every(key => merged[key as keyof T] === current[key as keyof T]) ? current : merged;
}

/** Reconcile a verified absence by UUID. A receipt or removal after this read
 * started takes precedence over the earlier snapshot. */
export function mergeHotelRead<T extends State & { mode: string }>(
  current: T, incoming: T, issuesAtStart: Issue[], verifiedId?: string, writtenId?: string,
): T {
  if (current.mode !== incoming.mode) return incoming;
  if (issuesAtStart !== current.issues) {
    const present = new Set(current.issues.map(issue => issue.id));
    const removed = new Set(issuesAtStart.filter(issue => !present.has(issue.id)).map(issue => issue.id));
    if (removed.size) incoming = { ...incoming, issues: incoming.issues.filter(issue => issue.id === writtenId || !removed.has(issue.id)) };
  }
  if (verifiedId && !incoming.issues.some(issue => issue.id === verifiedId)) {
    const previous = issuesAtStart.find(issue => issue.id === verifiedId);
    if (previous && current.issues.includes(previous))
      current = { ...current, issues: current.issues.filter(issue => issue.id !== verifiedId) };
  }
  return mergeHotel(current, incoming);
}

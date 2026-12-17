import { cafardCases, cafardStatusLabels, type CafardCase, type CafardStatus } from "./cafards";
import { cafardVisit } from "./cafardVisits";
import { cafardReportHistory, type CafardReportEvent } from "./cafardHistory";
import { cafardSeedsFromIssues } from "./cafardsLegacy";
import { displayDate, issuePhotoIds, today, type Issue, type State, type Status } from "./domain";
import { findingKind, isCafardOnlyIssue } from "./issueCategory";
import { findingDetailsText } from "./issueFindings";
import { issueSnapshotAt } from "./issueSnapshot";
import type { CafardReportFilter, ReportRow, ReportScope } from "./reportData";
import { indexReportPhotos, type ReportPhoto } from "./reportPhotos";
import { roomAvailabilityView, roomOccupancyKey } from "./roomAvailabilityView";
import { issueRoom } from "./roomIssueMatching";
import { latestRoomRecords } from "./rooms";
import { latestRoomTypes } from "./work";

export type CafardReportDetail = {
  status: CafardStatus;
  dueOn: string | null;
  due: boolean;
  recurrent: boolean;
  needsReview?: boolean;
  history?: CafardReportEvent[];
  lastDetectedOn?: string | null;
  treatedOn?: string | null;
  product?: string;
  recurrenceCount?: number;
  roomType?: string;
  occupancy?: string;
};

/** Use every inspection for occupancy, including controls with no pests.
 * The report takes only the room type and state from the available roster. */
function roomDetailsAt(state: State, end: string) {
  const updates = (state.workEvents || []).filter(event => event.kind === "roomAvailability" && event.date <= end);
  const inspections = (state.roomInspections || []).filter(control => control.date <= end);
  const types = latestRoomTypes(updates);
  const availability = roomAvailabilityView(updates, latestRoomRecords(inspections));
  const labels = { occupied: "Occupée", free: "Libre", works: "En travaux", unknown: "Occupation non renseignée" };
  return (room: string) => ({
    roomType: types.get(room)?.roomType,
    occupancy: labels[roomOccupancyKey(availability.get(room))],
  });
}

// A reopened visit can omit the application from the previous episode.
// It still belongs in the report, without reactivating its reminder.
function lastApplication(record: CafardCase, end: string) {
  let treatedOn = record.treatedOn && record.treatedOn <= end ? record.treatedOn : null;
  let product = treatedOn ? record.product : "";
  for (const visit of record.history) {
    if (!visit.treatedOn || visit.treatedOn > end) continue;
    if (!treatedOn || visit.treatedOn > treatedOn || (visit.treatedOn === treatedOn && !product)) {
      treatedOn = visit.treatedOn;
      product = visit.product;
    }
  }
  return { treatedOn, product: product || undefined };
}

/** The preview and PDF count rooms, never visits, tickets or photos. */
export function cafardReportSummary(rows: readonly ReportRow[], filter: CafardReportFilter = "all") {
  const rooms = rows.flatMap(row => row.cafard ? [row.cafard] : []);
  const resolved = rooms.filter(item => item.status === "resolu").length;
  return {
    metrics: [
      { label: "Suivis en cours", count: rooms.length - resolved },
      { label: "Vérifications à faire", count: rooms.filter(item => item.due).length },
      { label: "Chambres avec récidive", count: rooms.filter(item => item.recurrent).length },
      ...(filter === "open" ? [] : [{ label: "Suivis résolus", count: resolved }]),
    ],
    other: rows.length - rooms.length,
  };
}

function legacyDetails(record: CafardCase, sources: Issue[]) {
  // An old snapshot has no actor of its own. Only attribute the note when we
  // can match it to an original event or to the original report.
  for (const source of sources) {
    const event = source.history.findLast(item => item.note === record.notes && today(new Date(item.at)) === record.updatedOn);
    if (source.date !== record.updatedOn || (source.description !== record.notes && source.title !== record.notes)) {
      if (event) return { actor: event.actor, notes: event.note };
      continue;
    }
    const findings = source.roomFindings?.filter(item => findingKind(item) === "cafards");
    const notes = findings?.length && findings.length !== source.roomFindings?.length
      ? findingDetailsText(findings) : record.notes;
    return { actor: event?.actor || source.reportedBy, notes };
  }
  return { actor: "", notes: record.notes };
}

function describeCase(record: CafardCase, detail: CafardReportDetail, sources: Issue[], management: boolean) {
  const latest = record.history.find(item => item.id === record.lastEventId);
  const { actor, notes } = latest || legacyDetails(record, sources);
  const by = actor ? " · " + actor : "";
  const application = record.historicalTreatedOn ? "Application antérieure" : "Produit appliqué";
  const due = detail.due ? "Vérification à faire depuis le" : "Vérification prévue le";
  const followup = record.history.find(item => item.id === record.lastFollowupEventId);
  const resolved = record.status === "resolu";
  const statusWithDate = (resolved && record.resolvedOn) ||
    (record.status === "traite" && record.treatedOn && !record.historicalTreatedOn);
  const recurrences = record.recurrenceCount ?? 0;
  return [
    !statusWithDate && cafardStatusLabels[record.status],
    record.needsReview && "Historique à confirmer",
    detail.dueOn && `${due} ${displayDate(detail.dueOn)}`,
    detail.recurrent && record.episodeStartedOn && `Récidive le ${displayDate(record.episodeStartedOn)}${recurrences > 1 ? " · " + recurrences + " récidives au total" : ""}`,
    record.lastDetectedOn && record.lastDetectedOn !== (detail.recurrent ? record.episodeStartedOn : record.detectedOn) &&
      `Dernière détection le ${displayDate(record.lastDetectedOn)}`,
    record.treatedOn && `${application} le ${displayDate(record.treatedOn)}${record.product ? " · " + record.product : ""}`,
    resolved && record.resolvedOn && `Résolu le ${displayDate(record.resolvedOn)}${by}`,
    !resolved && record.updatedOn && (management || !record.detectedOn) &&
      `${latest?.kind === "inspection" ? "Dernier contrôle" : "Dernier suivi"} le ${displayDate(record.updatedOn)}${by}`,
    management && followup?.date && followup.status !== "resolu" && latest?.kind === "inspection" && followup.date >= (record.episodeStartedOn || "") &&
      `Dernière intervention le ${displayDate(followup.date)} · ${cafardStatusLabels[followup.status]}${followup.actor ? " · " + followup.actor : ""}`,
    notes,
  ].filter(Boolean).join("\n");
}

/** Project saved room follow-ups as they stood on the report's last day. */
export function cafardReportRows(state: State, start: string, end: string, scope: ReportScope,
  snapshots = state.issues.filter(issue => issue.date <= end).map(issue => issueSnapshotAt(issue, end)),
  filter: CafardReportFilter = "all") {
  const rows: ReportRow[] = [];
  const replacedIssueIds = new Set<string>();
  const mixedIssueIds = new Set<string>();
  const result = { rows, replacedIssueIds, mixedIssueIds };
  if (scope === "technical" || scope === "room_clutter" || scope === "maintenance") return result;

  const controls = (state.roomInspections || []).filter(control => control.bugs === "oui" && control.date <= end);
  const events = (state.workEvents || []).filter(event => event.kind === "cafardFollowup" && event.date <= end);
  // A legacy room can still need verification even if its original ticket
  // closed after applying the product and no modern visit exists yet.
  const unverified = new Set(snapshots.filter(item => item.unavailable).map(item => item.issue.id));
  const issues = snapshots.map(item => item.issue).filter(issue => issueRoom(issue))
    .map(issue => issue.roomFindingsActive === false ? { ...issue, roomFindings: [] } : issue);
  const seeds = cafardSeedsFromIssues(issues);
  const issueById = new Map(issues.map(issue => [issue.id, issue]));
  const sourcesByRoom = new Map<string, Issue[]>();
  for (const seed of seeds) {
    const sources = seed.sourceIssueIds.map(id => issueById.get(id)!);
    sourcesByRoom.set(seed.room, sources);
    for (const issue of sources) {
      if (isCafardOnlyIssue(issue)) replacedIssueIds.add(issue.id);
      else if (issue.roomFindings?.some(finding => findingKind(finding) === "cafards")) mixedIssueIds.add(issue.id);
    }
  }

  const dedicated = scope === "cafards";
  const roomDetails = dedicated && filter === "open" ? roomDetailsAt(state, end) : undefined;
  const photosByRoom = new Map<string, ReportPhoto[]>();
  for (const control of dedicated ? [] : controls) {
    const photos = photosByRoom.get(control.room) || [];
    issuePhotoIds(control).forEach((photoId, index) => photos.push({
      photoId, sourceId: control.id, index, collection: "roomInspections", date: control.date,
    }));
    photosByRoom.set(control.room, photos);
  }
  const legacyPhotos = !dedicated && replacedIssueIds.size ? indexReportPhotos(state, end) : undefined;
  // cafardCases already returns one record per room in room-number order.
  const cases = cafardCases(controls, events, seeds).map(record => cafardVisit(record, end));
  for (const { record, reminder } of cases) {
    const resolved = record.status === "resolu";
    // Select the room as of the cutoff before expanding its full history, including any earlier closures.
    if (dedicated && filter === "open" && resolved) continue;
    if (!dedicated && resolved && (scope === "all" || !record.resolvedOn || record.resolvedOn < start || record.resolvedOn > end)) continue;
    if (!resolved && scope === "resolved") continue;
    const latest = record.history.find(item => item.id === record.lastEventId);
    const sources = sourcesByRoom.get(record.room) || [];
    const cafard: CafardReportDetail = {
      status: record.status, dueOn: reminder?.dueOn ?? null, due: reminder?.due ?? false,
      recurrent: (record.recurrenceCount ?? 0) > 0,
      ...(dedicated && { history: cafardReportHistory(record, sources, end), needsReview: record.needsReview }),
      ...(roomDetails && {
        ...roomDetails(record.room), lastDetectedOn: record.lastDetectedOn ?? record.detectedOn,
        ...lastApplication(record, end), recurrenceCount: record.recurrenceCount ?? 0,
      }),
    };
    const description = describeCase(record, cafard, sources, scope === "cafards");
    const title = `Cafards · Chambre ${record.room}`;
    const status: Status = resolved ? "resolu" : record.status === "signale" ? "ouvert" : "en_cours";
    // A report row never creates a maintenance issue. Photo references retain
    // their original authenticated collection, record ID and attachment index.
    // Anchor the report to an event, never to the room number. A new detection
    // after a resolution starts a new episode without discarding earlier history.
    const visits = record.history.filter(item => item.kind !== "initial");
    const previousClosure = visits.findIndex((item, index) => index > 0 && item.status === "resolu");
    const first = visits[previousClosure < 0 ? visits.length - 1 : previousClosure - 1];
    const episode = cafard.recurrent ? record.episodeStartedOn : null;
    const issue: Issue = {
      id: "cafards:" + (first?.id || sources[0].id), title, description, room: record.room, location: "Chambre " + record.room,
      date: episode || record.detectedOn || "", status, category: "Autre", priority: "normale", assignee: "", reportedBy: "",
      version: record.revision, createdAt: "", updatedAt: latest?.at || "", photoId: null, history: [],
    };
    const photos = new Map<string, ReportPhoto>();
    // A closure and a new detection may fall on the same day. The event IDs
    // distinguish those controls even when photo captions only carry dates.
    const prior = new Set(previousClosure < 0 ? [] : visits.slice(previousClosure).map(item => item.id));
    function attach(photo: ReportPhoto) {
      if (episode && (photo.date < episode || prior.has(photo.sourceId))) return;
      if (!photos.has(photo.photoId)) photos.set(photo.photoId, photo);
    }
    if (legacyPhotos) for (const original of sources) {
      if (replacedIssueIds.has(original.id)) legacyPhotos(original).forEach(attach);
    }
    photosByRoom.get(record.room)?.forEach(attach);
    rows.push({ issue, title, description, status, photos: [...photos.values()], cafard,
      unavailable: sources.some(source => unverified.has(source.id)) });
  }
  return result;
}

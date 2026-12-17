import { today, type Issue, type IssueRevision } from "./domain";

function restore(issue: Issue, revision: IssueRevision): Issue {
  // JSON omits undefined keys. Explicitly clear any values introduced by a later edit.
  return { ...issue, room: undefined, problemType: undefined, roomFindingsActive: undefined,
    roomFindings: undefined, technician: undefined, repairBy: undefined, ...revision };
}

/** Undo later edits without changing the saved record. Inspection updates only change finding states. */
export function issueSnapshotAt(source: Issue, end: string): { issue: Issue; unavailable: boolean } {
  let unknownDate = false;
  const history = source.history.filter(event => {
    const date = new Date(event.at);
    if (Number.isFinite(date.getTime())) return today(date) <= end;
    unknownDate = true;
    return false;
  });
  const updated = new Date(source.updatedAt);
  const laterUpdate = Number.isFinite(updated.getTime()) && today(updated) > end;
  if (history.length === source.history.length && !laterUpdate)
    return { issue: source, unavailable: false };

  let issue = source;
  let unavailable = unknownDate || (laterUpdate && history.length === source.history.length);
  let archivedStates = false;
  for (let index = source.history.length - 1; index >= 0; index--) {
    const event = source.history[index];
    if (history.includes(event)) continue;
    if (!index && !event.previous) break;
    if (event.previous && event.previous !== "unchanged") {
      issue = restore(issue, event.previous);
      archivedStates = true;
    } else if (!event.previous) {
      archivedStates = false;
      if (!event.inspectionId) unavailable = true;
    }
  }
  const last = history.at(-1);
  const firstEdit = !last && source.history[0]?.previous;
  const initial = firstEdit && firstEdit !== "unchanged" ? firstEdit : undefined;
  const status = last?.status ?? initial?.status ?? "ouvert";
  const details = unavailable ? last?.findingDetails : undefined;
  const roomFindings = (details || issue.roomFindings)?.map(finding => {
    const archived = archivedStates ? issue.roomFindings?.find(item => item.key === finding.key)?.status : undefined;
    return { ...finding, status: status === "resolu" ? status : last?.findingStates?.find(state => state.key === finding.key)?.status ?? archived ?? status };
  });
  return {
    unavailable,
    issue: { ...issue, history, status, roomFindings,
      ...(unavailable && roomFindings?.length && { roomFindingsActive: true }),
      ...(unavailable && { technician: last?.technician, repairBy: last?.repairBy }),
      version: Math.max(1, source.version - (source.history.length - history.length)),
      priority: last?.priority || initial?.priority || source.history[0]?.priority || issue.priority,
      assignee: last?.assignee ?? initial?.assignee ?? source.history[0]?.assignee ?? issue.assignee,
      updatedAt: last?.at || initial?.updatedAt || "",
    },
  };
}

import type { Issue } from "./domain";
import { defaultIssueFilters, selectIssues } from "./issueView";
import { hasObstructedHeater, issueRoom } from "./roomIssueMatching";
import { rooms } from "./rooms";

type Flags = { technical: number; room_clutter: number; urgency?: "Incendie" | "Critique" | "Haute" };

/** Match the active findings of each maintenance view, including mixed issues. */
export function checklistIssues(issues: Issue[]) {
  const flags = new Map<string, Flags>(rooms.map(room => [room, { technical: 0, room_clutter: 0 }]));
  for (const kind of ["technical", "room_clutter"] as const) {
    for (const issue of selectIssues(issues, { ...defaultIssueFilters, kind })) {
      const state = flags.get(issueRoom(issue) || "");
      if (!state) continue;
      state[kind]++;
      if (hasObstructedHeater(issue)) state.urgency = "Incendie";
      else if (issue.priority === "critique" && state.urgency !== "Incendie") state.urgency = "Critique";
      else if (issue.priority === "haute" && !state.urgency) state.urgency = "Haute";
    }
  }
  return flags;
}

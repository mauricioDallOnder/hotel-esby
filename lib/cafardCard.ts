import type { CafardReportEvent } from "./cafardHistory";
import { displayDate } from "./domain";
import { cafardSection, type ReportRow } from "./reportData";
import { normalizeIssueText } from "./roomIssueMatching";
import { roomFloor } from "./roomRotation";

export const cardColors = {
  background: "#101B18", panel: "#192823", rule: "#39524A", ink: "#EFF7F3", secondary: "#C0D4CC",
  mint: "#8CD5BB", signale: "#FFA69F", traite: "#90C9FA", resolu: "#91D6A9", a_verifier: "#F4C278",
};
const sources = { inspection: "Contrôle de chambre", followup: "Suivi", initial: "Historique initial" };

// A precise observation can describe dead insects without closing the case.
// Leave mixed or ambiguous notes under their recorded status.
function reportedDead(event?: CafardReportEvent) {
  return event?.status === "signale" &&
    /^(?:(?:un|une|deux|trois|quatre|cinq|des|plusieurs|[1-9]\d*) )?(?:cafards? morts?|blattes? mortes?)(?: au sol)?[.!]?$/i.test(event.notes.trim());
}

function timelineEntry(event: CafardReportEvent, uncertain: boolean) {
  const { action, actor, date, notes, product, source, status } = event;
  const label = uncertain && status === "signale" ? "Présence signalée"
    : reportedDead(event) ? "Cafards morts"
    : product?.trim().toLowerCase() === "gel" && action === "Produit appliqué · " + product
    ? "Gel appliqué" : action;
  return {
    title: [date && displayDate(date), label].filter(Boolean).join("  ·  "),
    byline: [sources[source ?? "initial"], actor].filter(Boolean).join(" · "),
    notes: normalizeIssueText(notes) === normalizeIssueText(label) ? "" : notes,
    color: cardColors[status ?? "a_verifier"],
  };
}

/** The open-case report uses one timeline per location, most recent entry first. */
export function cafardCard(row: ReportRow) {
  const { location, state, reminder, events } = cafardSection(row);
  const detail = row.cafard;
  const room = detail && row.issue.room;
  const recurrence = detail?.recurrenceCount ?? 0;
  const confirm = detail?.needsReview || row.unavailable;
  const latest = events.at(-1);
  const treatment = detail?.treatedOn && [displayDate(detail.treatedOn), detail.product].filter(Boolean).join(" · ");
  const detected = detail?.lastDetectedOn || (!room && row.issue.date);
  return {
    room, location,
    description: room ? [roomFloor.get(room), detail?.roomType].filter(Boolean).join(" · ") : location,
    occupancy: room ? detail?.occupancy || "Occupation non renseignée" : "Espace commun",
    status: confirm ? "Présence à confirmer" : detail?.status === "signale" && reportedDead(latest) ? "Cafards morts" : state,
    accent: cardColors[confirm ? "a_verifier" : detail?.status ?? "a_verifier"],
    recurrence: recurrence ? recurrence + (recurrence === 1 ? " récidive" : " récidives") : "",
    detection: detected ? displayDate(detected) : "Non renseigné",
    treatment: treatment || "Non renseigné",
    reminder: reminder || "",
    history: [...events].reverse().map((event, index) => timelineEntry(event, !!confirm && index === 0)),
  };
}

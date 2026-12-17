import { cafardStatusLabels, type CafardCase } from "./cafards";
import { legacyCafardAssessment } from "./cafardsLegacy";
import { displayDate, today, type Issue } from "./domain";
import { findingKind, isCafardOnlyIssue } from "./issueCategory";
import { findingDetailsText } from "./issueFindings";
import { normalizeIssueText } from "./roomIssueMatching";

export type CafardReportEvent = { date: string; action: string; actor: string; notes: string };

function application(product: string, date?: string) {
  return "Produit appliqué" + (date ? " le " + displayDate(date) : "") + (product ? " · " + product : "");
}

/** Rebuild the chronology from the underlying notes, not the initial summary
 * and its duplicate treatment rows. All prior episodes remain readable. */
export function cafardReportHistory(record: CafardCase, sources: readonly Issue[], end: string): CafardReportEvent[] {
  const rows: (CafardReportEvent & { time: number })[] = [];
  const detections = new Set<string>(), applications = new Set<string>();
  const visits = record.history.filter(item => item.kind !== "initial").reverse();
  const controls = new Set(visits.filter(item => item.kind === "inspection").map(item => item.id));
  const legacyRows = new Set<string>();
  function add(date: string, action: string, actor = "", notes = "", at?: string | null) {
    if (date > end) return;
    const instant = at && new Date(at);
    const time = instant && Number.isFinite(instant.getTime()) && today(instant) === date ? instant.getTime() : 0;
    rows.push({ date, action, actor, notes: normalizeIssueText(notes) === normalizeIssueText(action) ? "" : notes, time });
  }

  for (const source of sources) {
    const onlyPests = isCafardOnlyIssue(source);
    const findings = source.roomFindings?.filter(item => findingKind(item) === "cafards") || [];
    const initial = onlyPests ? source.description || source.title : findingDetailsText(findings);
    function legacy(date: string, at: string, actor: string, text: string, opening = false) {
      if (!text || date > end) return;
      const event = legacyCafardAssessment(text, opening && findings.some(item => item.key === "bugs"),
        opening && onlyPests ? source.title : "");
      if (event.detected) detections.add(date);
      if (event.applied) applications.add(date);
      const action = event.needsReview ? "À confirmer" : event.applied ? application(event.product)
        : event.absent ? "Aucun cafard" : event.detected ? cafardStatusLabels.signale
        : onlyPests || opening ? opening ? "Signalement" : "Suivi" : "";
      if (!action) return;
      const key = JSON.stringify([date, opening ? "" : at, actor, normalizeIssueText(text)]);
      if (legacyRows.has(key)) return;
      legacyRows.add(key);
      add(date, action, actor, text, at);
    }
    // Older checklists could store the same sighting as a control and an issue.
    const linked = source.history[0]?.inspectionId || source.id;
    if (!controls.has(linked)) legacy(source.date, source.createdAt, source.reportedBy, initial, true);
    for (const event of source.history) {
      if (event.inspectionId && controls.has(event.inspectionId)) continue;
      const date = today(new Date(event.at));
      const note = normalizeIssueText(event.note || "");
      if (!note || note === "anomalie signalee" || note === "signalement") continue;
      if (date === source.date && new Date(event.at).getTime() === new Date(source.createdAt).getTime() &&
        (note === normalizeIssueText(initial) || note === normalizeIssueText(source.title))) continue;
      legacy(date, event.at, event.actor, event.note);
    }
  }

  for (const event of visits) {
    const date = event.date || "";
    if (date > end) continue;
    let action = cafardStatusLabels[event.status];
    if (event.status === "signale") detections.add(date);
    if (event.status === "traite" && event.treatedOn) {
      action = applications.has(event.treatedOn) && date !== event.treatedOn
        ? "Suivi du traitement" : application(event.product, date !== event.treatedOn ? event.treatedOn : "");
      applications.add(event.treatedOn);
    }
    if (event.status === "resolu" && event.resolvedOn && date !== event.resolvedOn)
      action = "Résolu le " + displayDate(event.resolvedOn);
    const notes = event.kind === "inspection" && event.notes === "Cafards détectés lors du contrôle de la chambre." ? "" : event.notes;
    add(date, action, event.actor, notes, event.at);
  }
  // An application or first observation may be known only from a later review.
  // Attribute that review to its author, never the older visit it refers to.
  for (const event of record.history) {
    if (event.detectedOn && !detections.has(event.detectedOn)) {
      add(event.detectedOn, "Détection");
      detections.add(event.detectedOn);
    }
    if (event.treatedOn && !applications.has(event.treatedOn)) {
      add(event.treatedOn, application(event.product));
      applications.add(event.treatedOn);
    }
  }
  return rows.sort((a, b) => a.date.localeCompare(b.date) || a.time - b.time)
    .map(({ date, action, actor, notes }) => ({ date, action, actor, notes }));
}

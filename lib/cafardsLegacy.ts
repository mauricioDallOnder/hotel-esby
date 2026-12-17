import { today, type Issue } from "./domain";
import { issueRoom, normalizeIssueText } from "./roomIssueMatching";
import { rooms } from "./rooms";
import type { CafardSeed, CafardStatus } from "./cafards";

// Stable checkpoint for the change of workflow, not a hotel observation date.
// Never advance this on rendering: that would hide newer room inspections.
const FLOW_STARTED_AT = "2026-11-05T12:39:26.000Z";
const pests = /\b(?:cafards?|blattes?)\b/;
const product = /\b(?:gel|produit|insecticide)\b/;
const application = /\b(?:appliques?|appliquees?|applications?|aplications?|pulverises?|pulverisees?|pulverisations?)\b/;

function day(value: string | undefined): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(value + "T12:00:00.000Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? value : null;
}
function instant(value: string | undefined): string | null {
  if (!value || day(value)) return null;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : null;
}
function clauses(value: string | undefined): string[] {
  return (value || "").split(/[.!?;\n]+/).map(normalizeIssueText).filter(Boolean);
}
function planned(text: string): boolean {
  return /\b(?:a verifier|a controler|verifier si|controler si|voir si|s il|si les|si des|si aucun)\b/.test(text);
}
function absent(text: string): boolean {
  if (!pests.test(text) || planned(text)) return false;
  return /\b(?:aucuns?|sans)\s+(?:cafards?|blattes?)\b/.test(text) ||
    /\b(?:aucune|absence de)\s+(?:(?:presence|trace|traces|signe|signes)\s+de\s+)?(?:cafards?|blattes?)\b/.test(text) ||
    /\bpas\s+(?:du tout\s+)?de\s+(?:cafards?|blattes?)\b/.test(text) ||
    /\b(?:ne|n)\s+(?:\w+\s+){0,4}plus\s+de\s+(?:cafards?|blattes?)\b/.test(text) ||
    /\b(?:cafards?|blattes?)\s+(?:(?:ne|n)\s+(?:\w+\s+){0,3}plus|non|pas)\s+(?:presents?|detectes?|observes?|trouves?)\b/.test(text) ||
    /\b(?:cafards?|blattes?)\s+(?:sont\s+)?absents?\b/.test(text);
}
function applied(text: string): boolean {
  if (!product.test(text) || !application.test(text)) return false;
  if (/\b(?:annulation|annulees?|annules?|report|reportees?|reportes?|prevues?|prevus?|prevoir|a faire|a realiser|en attente|impossible|demain)\b/.test(text)) return false;
  if (/\b(?:a confirmer|non confirmee?|a programmer|a planifier|envisagees?|envisages?|si necessaire)\b/.test(text)) return false;
  if (/\b(?:doit|doivent|sera|seront|devrait|devraient)\s+(?:etre\s+)?(?:appliqu|pulveris)/.test(text)) return false;
  if (/\b(?:pas|non|sans|jamais|aucune?)\s+(?!(?:de\s+)?(?:cafards?|blattes?)\b)(?:\w+\s+){0,4}(?:app?licati|appliqu|pulveris)/.test(text)) return false;
  return !/\b(?:non|pas|jamais)\s+(?:ete\s+)?(?:realisees?|effectuees?|faites?|eu lieu)\b/.test(text);
}
function positive(text: string): boolean {
  return pests.test(text) && !absent(text) && !planned(text) &&
    (!(product.test(text) && application.test(text)) || /\b(?:presence|presents?|detectes?|observes?|trouves?|continuent|persistent)\b/.test(text));
}
function persistent(text: string): boolean {
  return positive(text) && /\b(?:toujours|encore|continu\w*|persist\w*|restent|reappar\w*)\b/.test(text);
}

// A negative result in one part of a room cannot settle a contradictory
// observation in another. Keep the note for a person to review.
function observationsIn(value = "", flagged = false) {
  const parts = value.split(/[.!?;,\n]+|\b(?:mais|cependant|pourtant|et)\b/i).map(normalizeIssueText).filter(Boolean);
  const detected = flagged || parts.some(positive);
  const negative = parts.some(absent);
  const question = value.includes("?") && (negative || detected || parts.some(applied));
  const uncertain = parts.some(text => application.test(text) && product.test(text) && /\b(?:a confirmer|non confirmee?)\b/.test(text));
  const needsReview = (negative && detected) || question || uncertain;
  return {
    detected: detected && !needsReview, absent: negative && !needsReview,
    persistent: !needsReview && parts.some(persistent), needsReview,
  };
}

/** Interpret a saved note consistently in the initial room state and its report history. */
export function legacyCafardAssessment(note: string, flagged = false, title = "") {
  const parts = clauses(note);
  const assessment = observationsIn(title && !parts.some(text => pests.test(text)) ? title : note, flagged);
  const treatments = assessment.needsReview ? [] : parts.filter(applied);
  return {
    ...assessment, applied: treatments.length > 0,
    product: treatments.some(text => /\bgel\b/.test(text)) ? "Gel" : "",
  };
}

type Observation = {
  date: string | null;
  at: string | null;
  sourceIssueId: string;
  notes: string;
  detected: boolean;
  absent: boolean;
  persistent: boolean;
  needsReview: boolean;
  applied: boolean;
  product: string;
};

// Never use the issue ID to decide between opposite results without a
// reliable visit order. These observations are local copies of the sources.
function markConflicts(observations: Observation[]) {
  const untimed = new Set(observations.filter(event => !event.at && (event.detected || event.absent)).map(event => event.date));
  const groups = new Map<string, Observation[]>();
  for (const event of observations) {
    if (!event.date || (!event.detected && !event.absent)) continue;
    const key = untimed.has(event.date) ? event.date : event.at || event.date;
    const group = groups.get(key) || [];
    group.push(event);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    if (!group.some(event => event.absent) || !group.some(event => event.detected)) continue;
    const fragments = group.flatMap(event => event.notes.match(/[^.!?;,\n]+[.!?;,]?/g) || [])
      .map(fragment => fragment.trim()).filter(fragment => pests.test(normalizeIssueText(fragment)));
    const notes = [...new Set(fragments)].join("\n");
    for (const event of group) {
      event.needsReview = true;
      event.notes = notes;
    }
  }
}

/** Derive the initial follow-up only from anomaly data already loaded after login. */
export function cafardSeedsFromIssues(issues: readonly Issue[]): CafardSeed[] {
  const grouped = new Map<string, { ids: Set<string>; observations: Observation[] }>();
  for (const issue of issues) {
    // Modern visit notes are shared by all repairs. Only the inspection's bugs answer is a detection.
    if (issue.history?.[0]?.inspectionId && !issue.roomFindings?.some(finding => finding.key === "bugs")) continue;
    const room = issueRoom(issue);
    if (!room || !rooms.includes(room)) continue;
    const description = clauses(issue.description), title = clauses(issue.title);
    const history = issue.history || [];
    const flagged = issue.roomFindings?.some(finding => finding.key === "bugs") || false;
    if (!flagged && ![...description, ...title, ...history.flatMap(event => clauses(event.note))].some(text => pests.test(text))) continue;
    let group = grouped.get(room);
    if (!group) { group = { ids: new Set(), observations: [] }; grouped.set(room, group); }
    group.ids.add(issue.id);
    const initial = description.some(text => pests.test(text)) ? issue.description : issue.title;
    const date = day(issue.date), created = instant(issue.createdAt);
    group.observations.push({
      date, at: created && date === today(new Date(created)) ? created : null,
      sourceIssueId: issue.id, notes: issue.description || issue.title || "",
      ...observationsIn(initial, flagged), applied: false, product: "",
    });
    for (const event of history) {
      const at = instant(event.at);
      const observedOn = at ? today(new Date(at)) : day(event.at);
      if (!observedOn) continue;
      const assessment = legacyCafardAssessment(event.note);
      if (!assessment.applied && !assessment.detected && !assessment.absent && !assessment.needsReview) continue;
      group.observations.push({
        date: observedOn, at, sourceIssueId: issue.id, notes: event.note, ...assessment,
      });
    }
  }

  return [...grouped].sort(([a], [b]) => a.localeCompare(b)).map(([room, group]) => {
    const observations = group.observations.sort((a, b) => (a.date || "").localeCompare(b.date || "") ||
      (a.at || "").localeCompare(b.at || "") || a.sourceIssueId.localeCompare(b.sourceIssueId));
    markConflicts(observations);
    const detections = observations.filter(event => !event.needsReview && event.detected && event.date).map(event => event.date!);
    const treatments = new Map<string, { date: string; product: string; sourceIssueIds: string[] }>();
    let status: CafardStatus = "a_verifier", updatedOn: string | null = null, resolvedOn: string | null = null;
    let recurrenceCount = 0, episodeStartedOn: string | null = detections[0] ?? null;
    let historicalTreatedOn = false, needsReview = false;
    let notes = "", importedAt = FLOW_STARTED_AT;
    for (const event of observations) {
      if (event.at && event.at > importedAt) importedAt = event.at;
      if (event.date) updatedOn = event.date;
      notes = event.notes;
      if (event.needsReview) {
        needsReview = true;
        if (status === "resolu" && treatments.size) historicalTreatedOn = true;
        status = "a_verifier";
        resolvedOn = null;
        continue;
      }
      if (event.detected && event.date && status === "resolu") {
        recurrenceCount++;
        episodeStartedOn = event.date;
        historicalTreatedOn = treatments.size > 0;
      }
      if (event.applied && event.date) {
        historicalTreatedOn = false;
        const key = event.date + "|" + event.product;
        const treatment = treatments.get(key) || { date: event.date, product: event.product, sourceIssueIds: [] };
        if (!treatment.sourceIssueIds.includes(event.sourceIssueId)) treatment.sourceIssueIds.push(event.sourceIssueId);
        treatments.set(key, treatment);
      }
      if (event.persistent || (event.detected && status === "resolu")) {
        status = "signale"; resolvedOn = null;
      } else if (event.absent && event.date) {
        status = "resolu"; resolvedOn = event.date;
      } else if (event.applied) {
        status = "a_verifier"; resolvedOn = null;
      }
    }
    const applications = [...treatments.values()], latest = applications.at(-1);
    return {
      room, status, detectedOn: detections[0] ?? null, treatedOn: latest?.date || null,
      lastDetectedOn: detections.at(-1) ?? null, episodeStartedOn, recurrenceCount, historicalTreatedOn, needsReview,
      updatedOn, resolvedOn, product: latest?.product || "", notes, importedAt,
      sourceIssueIds: [...group.ids].sort(), treatments: applications,
    };
  });
}

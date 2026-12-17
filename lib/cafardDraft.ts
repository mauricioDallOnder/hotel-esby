import type { CafardCase, CafardStatus } from "./cafards";
import type { WorkEntry } from "./rooms";

export type CafardDraft = WorkEntry & {
  kind: "cafardFollowup";
  cafardStatus: CafardStatus;
  detectedOn: string | null;
  treatedOn: string | null;
  resolvedOn: string | null;
  product: string;
  // Local editor state only. The API schema strips it before enqueueing.
  newApplication?: boolean;
};

export function cafardFormDates(current: CafardCase) {
  const treatedOn = current.historicalTreatedOn ? null : current.treatedOn;
  const detection = current.episodeStartedOn ?? current.detectedOn;
  return {
    // A subsequent positive control cannot date an earlier, undated detection.
    detectedOn: detection && treatedOn && detection > treatedOn ? null : detection,
    treatedOn,
    product: current.historicalTreatedOn ? "" : current.product,
    resolvedOn: current.resolvedOn,
  };
}

/** Changing a radio button must never manufacture or move an application.
 * A provisional application belongs only to its own editor. */
export function changeCafardStatus(draft: CafardDraft, current: CafardCase, status: CafardStatus): CafardDraft {
  const saved = cafardFormDates(current);
  const reopening = current.status === "resolu" && status !== "resolu";
  const treatedOn = reopening ? null : saved.treatedOn;
  const enteringApplication = status === "traite" && !treatedOn;
  return {
    ...draft, cafardStatus: status, newApplication: enteringApplication,
    detectedOn: current.status !== "resolu" ? draft.detectedOn : !reopening ? saved.detectedOn
      : status === "signale" ? draft.date : null,
    treatedOn: enteringApplication ? draft.date : treatedOn,
    product: reopening ? "" : saved.product,
    resolvedOn: status === "resolu" ? saved.resolvedOn || draft.date : null,
  };
}

/** Older forms sometimes used the latest inspection as the work predecessor.
 * This exact mismatch can be repaired without replacing the operator's answers;
 * an unknown identity or a genuinely newer follow-up/inspection cannot. */
export function hasCafardDraftIdentityMixup(entry: WorkEntry, current: CafardCase): boolean {
  return entry.kind === "cafardFollowup" && entry.room === current.room && entry.targetId === current.room &&
    current.revision > 0 && !!current.lastFollowupEventId && entry.expectedRevision === current.revision &&
    !!current.observationId && entry.cafardObservationId === current.observationId &&
    entry.expectedPreviousEventId === current.observationId && entry.expectedPreviousEventId !== current.lastFollowupEventId;
}

/** Called only after an explicit reload and a successful current-state read.
 * Already queued submissions must be handled by receipt recovery, never edited. */
export function reloadCafardDraft(
  draft: CafardDraft,
  current: CafardCase,
  meta: { id: string; date: string; occurredAt: string },
): CafardDraft {
  if (draft.room !== current.room || draft.targetId !== current.room)
    throw new Error("Ce brouillon appartient à une autre chambre. Rouvrez le suivi de la chambre concernée.");
  if (meta.id === draft.id)
    throw new Error("La récupération du brouillon doit utiliser un nouvel identifiant.");
  const keepAnswers = hasCafardDraftIdentityMixup(draft, current);
  return {
    ...draft,
    ...(keepAnswers ? {} : {
      date: meta.date, cafardStatus: current.status,
      ...cafardFormDates(current), newApplication: false,
    }),
    id: meta.id, occurredAt: meta.occurredAt,
    expectedRevision: current.revision, expectedPreviousEventId: current.lastFollowupEventId,
    cafardObservationId: current.observationId ?? null,
  };
}

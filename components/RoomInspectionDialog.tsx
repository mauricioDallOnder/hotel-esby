"use client";
import { useMemo, useRef, useState } from "react";
import { Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, LinearProgress, MenuItem, Stack, TextField, Typography, useMediaQuery, useTheme } from "@mui/material";
import { useAppContext } from "@/context/AppContext";
import { useEntries } from "@/context/EntriesContext";
import { createId, displayDate, issueResponsible, statuses, today, type Issue } from "@/lib/domain";
import { cafardCases, cafardStatusLabels, cafardTreatmentReminder } from "@/lib/cafards";
import { cafardSeedsFromIssues } from "@/lib/cafardsLegacy";
import { findingKind, hasPendingRoomProblem } from "@/lib/issueCategory";
import { absenceLabel, latestRoomRecords, microwaveFunctionCheck as microwaveCheck, normalizeRoomDraft, roomCheckResultLabel, roomChecks, roomEntrySchema, roomFindings, roomIssue, roomProblems, safetyEquipment, type ExtraProblem, type RoomCheckKey, type RoomEntry, type SafetyEquipment } from "@/lib/rooms";
import { canLinkRoomIssue, duplicateVisitFinding, inspectionFindingItem, linkableRoomIssueFindings, matchesRoomFinding, openRoomIssues, planRoomIssue } from "@/lib/roomIssueMatching";
import { completeRoomInspection } from "@/lib/roomRotation";
import { issueFindingStatus } from "@/lib/issueFindings";
import type { InventoryKind } from "@/lib/inventory";
import { extraProblemPresets, problemPresetsForCheck } from "@/lib/problemPresets";
import { preparePhotos } from "@/lib/photos";
import { useDeviceDraft } from "@/lib/useDeviceDraft";
import { useRoomObservations } from "@/lib/useRoomObservations";
import { useWorkEvents } from "@/lib/useWorkEvents";
import { QuickChoice } from "./QuickChoice";
import { PhotoCaptureButton } from "./PhotoCaptureButton";
import { ProblemTypeSelect } from "./ProblemTypeSelect";
import { applianceKinds, InspectionInventory, inspectionEquipment, useInspectionInventory, type InspectionInventorySnapshot } from "./InspectionInventory";

type Draft = Omit<RoomEntry, "condition" | "carpet"> & {
  condition: RoomEntry["condition"] | ""; carpet: RoomEntry["carpet"] | "";
  // Draft-only answer: presence alone must not certify an untested fridge as functional.
  fridgePresent?: boolean;
  // A historical date is a deliberate choice for this Paris calendar day only.
  dateReviewedOn?: string;
  inventoryChoices?: InspectionInventorySnapshot;
};
const sections = ["Équipements", "État et ménage", "Résumé"];
const equipmentChecks = roomChecks.filter(check => check.key !== "room_clutter");
type IssueLink = NonNullable<RoomEntry["issueLinks"]>[number];
type Finding = NonNullable<Issue["roomFindings"]>[number];
function linkToIssue(finding: Finding, issue: Issue, outcome: "present" | "resolved", suggestedKey?: string): IssueLink {
  const eligible = linkableRoomIssueFindings(issue, finding);
  const target = eligible.length === 1 ? eligible[0] : eligible.find(item => item.key === (suggestedKey || finding.key));
  return { key: finding.key, issueId: issue.id, outcome, expectedVersion: issue.version, ...(target ? { findingKey: target.key } : {}) };
}
function rememberedActor() { try { return localStorage.getItem("room-inspector") || ""; } catch { return ""; } }
function newRoomDraft(room: string): Draft {
  return {
    type: "createRoomInspection", schemaVersion: 9, id: createId(), room, date: today(), actor: rememberedActor(), notes: "", condition: "", occupied: null,
    cleaning: null, carpet: "", carpetNotes: "", microwave: "non_verifie", microwaveCleaning: "non_verifie", fridgeCleaning: "non_verifie", bugs: "non_verifie", photosData: [],
    checks: roomChecks.map(c => ({ key: c.key, result: "non_verifie" })), issueLinks: [], problemDetails: [],
  };
}
const yesNo = [{ value: "oui", label: "Oui" }, { value: "non", label: "Non" }] as const;
const cleanliness = [{ value: "propre", label: "Propre", color: "success" }, { value: "sale", label: "Sale", color: "warning" }] as const;

function clearApplianceAnswer(value: Draft, kind: InventoryKind): Draft {
  const key = kind === "fridge" ? "fridge" : microwaveCheck.key;
  return {
    ...value,
    checks: kind === "fridge"
      ? value.checks.map(check => check.key === key ? { ...check, result: "non_verifie" } : check)
      : value.checks.filter(check => check.key !== key),
    issueLinks: value.issueLinks?.filter(link => link.key !== key),
    problemDetails: value.problemDetails?.filter(detail => detail.key !== key),
    distinctProblemKeys: value.distinctProblemKeys?.filter(existing => existing !== key),
    ...(kind === "fridge" ? { fridgePresent: undefined, fridgeCleaning: "non_verifie" }
      : { microwave: "non_verifie", microwaveCleaning: "non_verifie" }),
  };
}

export function RoomInspectionDialog({ room, nextRoom, onClose, onSaved, onDefer, recovery }: {
  room: string; nextRoom?: string | ((complete: boolean, visitDate: string, occupied?: boolean | null) => string | undefined);
  onClose: () => void; onSaved: (next: boolean, visitDate: string, destination?: string) => void; onDefer?: () => void;
  recovery?: { originalId: string; entry: RoomEntry; onSubmit: (entry: RoomEntry) => Promise<void> };
}) {
  const { issues, role } = useAppContext();
  const { enqueue, pending } = useEntries();
  const { history, day } = useRoomObservations();
  const { events } = useWorkEvents();
  const theme = useTheme();
  const mobile = useMediaQuery(theme.breakpoints.down("sm"));
  const content = useRef<HTMLDivElement>(null);
  const submitting = useRef(false);
  const preparingPhotos = useRef(false);
  const draft = useDeviceDraft<Draft>(recovery ? `draft:room-recovery:${recovery.originalId}` : `draft:room:${room}`,
    () => recovery ? { ...normalizeRoomDraft(recovery.entry), schemaVersion: 9,
      distinctProblemKeys: recovery.entry.schemaVersion === 9 ? recovery.entry.distinctProblemKeys : undefined } : newRoomDraft(room),
    value => ({ ...normalizeRoomDraft({ ...value, cleaning: value.cleaning || null }), schemaVersion: 9,
      distinctProblemKeys: value.schemaVersion === 9 ? value.distinctProblemKeys : undefined }));
  const stored = draft.value;
  const lookup = useInspectionInventory(room, stored?.date);
  // The chosen equipment stays with the visit through later moves, offline retries and recovery.
  const savedChoices = stored?.inventoryChoices?.date === stored?.date ? stored?.inventoryChoices : undefined;
  const frozen = (!!recovery && recovery.entry.date === stored?.date) || !!stored?.inspectedAt;
  const snapshot = savedChoices ?? (stored && frozen ? {
    room, date: stored.date,
    items: applianceKinds.flatMap(kind => stored.inventoryEquipment?.[kind] ? [{ kind, ...stored.inventoryEquipment[kind] }] : []),
  } : lookup?.snapshot);
  const value: Draft | null = stored && (snapshot ? { ...stored, inventoryChoices: snapshot,
    inventoryEquipment: inspectionEquipment(snapshot, stored.inventoryEquipment) } : stored);
  const submitted = !recovery && !!value && (history.some(entry => entry.id === value.id) || pending.some(item => item.entry.id === value.id));
  const currentDay = today();
  const needsDateReview = !recovery && !!value?.date && value.date < currentDay && value.dateReviewedOn !== currentDay;
  const fridgeResult = value?.checks.find(check => check.key === "fridge")?.result;
  const fridgePresence = fridgeResult === "absent" ? "non" : fridgeResult === "ok" || fridgeResult === "probleme" || value?.fridgePresent ? "oui" : "";
  const [step, setStep] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [compressing, setCompressing] = useState(false);
  const [photoProgress, setPhotoProgress] = useState({ completed: 0, total: 0 });
  const [validationAttempted, setValidationAttempted] = useState(false);
  const [showIssues, setShowIssues] = useState(false);
  const [repairKey, setRepairKey] = useState("");
  const [showMetadata, setShowMetadata] = useState(false);
  const [inventoryNotice, setInventoryNotice] = useState("");
  const known = useMemo(() => openRoomIssues(issues, room).filter(hasPendingRoomProblem), [issues, room]);
  const lastToday = useMemo(() => latestRoomRecords(history.filter(record => record.room === room && record.date === day)).get(room), [history, room, day]);
  const previousPartial = !recovery && lastToday && !completeRoomInspection(lastToday) ? lastToday : undefined;
  const previouslyUnchecked = previousPartial && roomChecks.filter(check =>
    previousPartial.checks.some(answer => answer.key === check.key && answer.result === "non_verifie"));
  const cafardCase = useMemo(() => cafardCases(history.filter(record => record.room === room), events.filter(event => event.room === room), cafardSeedsFromIssues(issues).filter(seed => seed.room === room))[0], [history, events, issues, room]);
  const cafardReminder = cafardCase ? cafardTreatmentReminder(cafardCase, day) : null;
  const lastDetection = cafardCase?.lastDetectedOn ?? cafardCase?.detectedOn;
  const review: RoomEntry | undefined = value ? { ...value, condition: value.condition || "bon", carpet: value.carpet || "ok" } : undefined;
  const destination = typeof nextRoom === "function" ? review && nextRoom(completeRoomInspection(review), review.date, review.occupied) : nextRoom;
  const absences = safetyEquipment.filter(key => value?.checks.some(check => check.key === key && check.result === "absent"));
  const findings = review ? roomFindings(review) : [];
  const findingLabels = new Set(findings.flatMap(finding => {
    const check = roomChecks.find(item => item.key === finding.key);
    return [finding.label, ...(check ? [`${check.label} : ${roomCheckResultLabel(check.key, "probleme")}`] : [])];
  }));
  for (const key of absences) findingLabels.add(`${roomChecks.find(check => check.key === key)?.label} : ${roomCheckResultLabel(key, "absent")}`);
  findingLabels.add("Cafards / nuisibles détectés");
  const candidate = review && roomIssue({ ...review, version: 1, updatedAt: "", submissionHash: "", photoIds: [], photoId: null });
  const initialPlan = value && planRoomIssue(candidate, value, issues);
  const links = (value?.issueLinks || []).map(link => {
    const issue = !link.outcome && known.find(item => item.id === link.issueId);
    const finding = findings.find(item => item.key === link.key);
    return issue && finding && canLinkRoomIssue(issue, finding) ? linkToIssue(finding, issue, "present") : link;
  });
  // Freeze each suggested target and the version displayed at confirmation.
  // The server must detect a later edit even when the text still matches.
  for (const association of initialPlan?.associations || []) {
    if (association.source !== "existing" || links.some(link => link.key === association.key)) continue;
    const issue = known.find(item => item.id === association.issueId);
    const finding = findings.find(item => item.key === association.key);
    if (issue && finding) links.push(linkToIssue(finding, issue, "present", association.findingKey));
  }
  const plan = value && planRoomIssue(candidate, { ...value, issueLinks: links }, issues);
  const duplicate = duplicateVisitFinding(findings, links);
  const duplicateExtra = value?.extraProblems?.findIndex(extra => extra.id === duplicate?.item.key) ?? -1;
  const resolved = links.filter(link => link.outcome === "resolved");
  const unlinked = known.flatMap(issue => {
    const associated = links.filter(link => link.issueId === issue.id);
    if (issue.roomFindingsActive === false || !issue.roomFindings?.length) return associated.length ? [] : [issue.title];
    return issue.roomFindings.filter(item => findingKind(item) !== "cafards" && issueFindingStatus(issue, item) !== "resolu" &&
      !associated.some(link => link.findingKey === item.key || (!link.findingKey && issue.roomFindings?.length === 1)))
      .map(item => item.label);
  });
  const inspectionChecks = value?.checks.some(check => check.key === microwaveCheck.key) ? [...roomChecks, microwaveCheck] : roomChecks;
  const repairChecks = inspectionChecks.filter(check =>
    value?.checks.some(answer => answer.key === check.key && answer.result === "ok") && !resolved.some(link => link.key === check.key));
  const resolutionRows = [...resolved.map(link => link.key), ...(repairChecks.some(check => check.key === repairKey) ? [repairKey] : [])];
  const optionalRows = roomChecks.filter(check => value?.checks.some(answer => answer.key === check.key && answer.result === "probleme") &&
    !findings.some(finding => finding.key === check.key) && (known.length || links.some(link => link.key === check.key)));
  for (const check of optionalRows) findingLabels.add(`${check.label} : ${roomCheckResultLabel(check.key, "probleme")}`);
  const observations = review ? roomProblems(review) : [];
  const otherProblems = observations.filter(label => !findingLabels.has(label));
  const unchecked = roomChecks.filter(check => value?.checks.some(answer => answer.key === check.key && answer.result === "non_verifie"));
  const rows: Finding[] = [...findings, ...[...optionalRows, ...resolutionRows.map(key => ({ key, label: inspectionChecks.find(check => check.key === key)?.label || key }))]
    .map(row => ({ ...row, inventoryItem: value ? inspectionFindingItem(value, row.key) : undefined }))];
  const orphanedLinks = links.filter(link => !rows.some(row => row.key === link.key));
  const needsIssueChoice = !!plan?.requiresChoice.length;
  const knownFor = (key: RoomCheckKey) => known.filter(issue => matchesRoomFinding(issue, {
    key, label: "", inventoryItem: value ? inspectionFindingItem(value, key) : undefined,
  }));
  const issuePlanError = plan?.conflicts[0] || (role !== "direction" && resolved.length
    ? "Seule la direction peut confirmer une résolution. Retirez la résolution pour transmettre ce contrôle avec vos observations." : undefined);
  const schemaVersion = 9;
  const validation = validationAttempted && value
    ? roomEntrySchema.safeParse({ ...value, schemaVersion, issueLinks: links, inspectedAt: value.inspectedAt || undefined }) : undefined;
  const validationProblems = validation && !validation.success ? validation.error.issues : [];
  const invalid = validationProblems.map(issue => issue.path.join("."));
  const invalidField = (field: string) => invalid.some(item => item === field || item.startsWith(field + "."));
  const fieldMessage = (field: string) => validationProblems.find(problem => problem.path.join(".") === field)?.message;
  function goStep(next: number) {
    // Keep the version shown for review, even if a background refresh changes the suggestion.
    if (next === 2 && step !== 2 && links.length) update({ issueLinks: links });
    setStep(next);
    content.current?.scrollTo({ top: 0 });
  }
  function update(patch: Partial<Draft>) { if (value) draft.update({ ...value, ...patch }); }
  function reviseDuplicate() {
    if (!duplicate) return;
    const target = duplicate.previous.description ? duplicate.item.key : duplicate.previous.key;
    goStep(0);
    requestAnimationFrame(() => {
      const field = content.current?.querySelector<HTMLElement>(`[data-check="${target}"]`);
      field?.scrollIntoView({ block: "center" });
      field?.querySelector<HTMLElement>('textarea, [role="combobox"]')?.focus({ preventScroll: true });
    });
  }
  function chooseVisitDate(date: string) {
    if (!value) return;
    // A previous submission attempt may still have a receipt on another device.
    const changedAttempt = !recovery && value.inspectedAt && value.date !== date;
    const dated = date !== value.date;
    const linkedKinds = applianceKinds.filter(kind => value.inventoryEquipment?.[kind]);
    const next = dated ? linkedKinds.reduce(clearApplianceAnswer, value) : value;
    update({ ...next, date, dateReviewedOn: today(), ...(changedAttempt ? { id: createId(), inspectedAt: undefined } : {}),
      ...(dated ? { inventoryChoices: undefined, inventoryEquipment: undefined } : {}) });
    if (dated && linkedKinds.length) setInventoryNotice("Date modifiée. Vérifiez à nouveau les appareils pour cette visite.");
    setError("");
  }
  function chooseItem(kind: InventoryKind, item?: {id: string; number: string}) {
    if (!value) return;
    const previous = value.inventoryEquipment?.[kind];
    if (previous?.id === item?.id) return;
    const selected = { ...value.inventoryEquipment };
    if (item) selected[kind] = { id: item.id, number: item.number };
    else delete selected[kind];
    update({ ...(previous ? clearApplianceAnswer(value, kind) : {}), inventoryEquipment: selected });
    if (previous) setInventoryNotice("Numéro modifié. Vérifiez à nouveau l’appareil sélectionné.");
  }
  function changeLink(key: string, link: IssueLink | undefined, distinct = false) {
    if (!value) return;
    const wasResolved = value.issueLinks?.some(previous => previous.key === key && previous.outcome === "resolved");
    const absent = value.reportedAbsences?.some(item => item === key);
    const nextResult = absent ? "absent" : link?.outcome === "resolved" ? "ok" : link?.outcome === "present" ? "probleme" : undefined;
    update({
      checks: value.checks.map(check => check.key === key && nextResult ? { ...check, result: nextResult } : check),
      issueLinks: [...(value.issueLinks || []).filter(previous => previous.key !== key), ...(link ? [link] : [])],
      distinctProblemKeys: [...(value.distinctProblemKeys || []).filter(item => item !== key), ...(distinct ? [key] : [])],
      ...(wasResolved && !link ? { problemDetails: value.problemDetails?.filter(detail => detail.key !== key) } : {}),
    });
    if (repairKey === key) setRepairKey("");
  }
  function reportAbsence(key: SafetyEquipment, report: boolean) {
    if (!value || !!value.reportedAbsences?.includes(key) === report) return;
    update({
      reportedAbsences: safetyEquipment.filter(item => item === key ? report : value.reportedAbsences?.includes(item)),
      issueLinks: value.issueLinks?.filter(link => link.key !== key),
      distinctProblemKeys: value.distinctProblemKeys?.filter(item => item !== key),
    });
  }
  function updateCheck(key: RoomCheckKey, result: RoomEntry["checks"][number]["result"]) {
    if (!value) return;
    if (value.checks.find(check => check.key === key)?.result === result) return;
    update({ checks: value.checks.map(check => check.key === key ? { ...check, result } : check),
      ...(key === "room_clutter" && result === "probleme" ? {
        problemDetails: [...(value.problemDetails || []).filter(detail => detail.key !== key),
          { key, problemType: "room_cluttered", ...value.problemDetails?.find(detail => detail.key === key) }],
      } : {}),
      ...(result !== "probleme" || value.reportedAbsences?.some(item => item === key) || value.issueLinks?.some(link => link.key === key && link.outcome === "resolved") ? {
        reportedAbsences: value.reportedAbsences?.filter(item => item !== key),
        ...(result !== "probleme" ? { problemDetails: value.problemDetails?.filter(detail => detail.key !== key) } : {}),
        issueLinks: value.issueLinks?.filter(link => link.key !== key),
        distinctProblemKeys: value.distinctProblemKeys?.filter(item => item !== key),
      } : {}),
    });
  }
  function selectProblem(key: RoomCheckKey, problemType: string) {
    if (!value) return;
    const previous = value.problemDetails?.find(detail => detail.key === key);
    update({ problemDetails: [...(value.problemDetails || []).filter(detail => detail.key !== key),
      ...(problemType ? [{ key, problemType, ...(previous?.description ? { description: previous.description } : {}) }] : [])],
      issueLinks: value.issueLinks?.filter(link => link.key !== key),
      distinctProblemKeys: value.distinctProblemKeys?.filter(item => item !== key),
    });
  }
  function describeProblem(key: RoomCheckKey, description: string) {
    if (!value) return;
    update({ problemDetails: value.problemDetails?.map(detail => detail.key === key ? { ...detail, description } : detail) });
  }
  function changeExtra(id: string, patch?: Partial<Pick<ExtraProblem, "description" | "problemType">>) {
    if (!value) return;
    update({
      extraProblems: patch ? value.extraProblems?.map(extra => extra.id === id ? { ...extra, ...patch } : extra)
        : value.extraProblems?.filter(extra => extra.id !== id),
      ...(!patch || patch.problemType !== undefined ? {
        issueLinks: value.issueLinks?.filter(link => link.key !== id),
        distinctProblemKeys: value.distinctProblemKeys?.filter(key => key !== id),
      } : {}),
    });
  }
  function updateFridgePresence(present: "oui" | "non") {
    if (!value) return;
    update({
      checks: value.checks.map(check => check.key === "fridge"
        ? { ...check, result: present === "non" ? "absent" : check.result === "absent" ? "non_verifie" : check.result }
        : check),
      fridgePresent: present === "oui",
      fridgeCleaning: present === "non" ? null : value.fridgeCleaning || "non_verifie",
      ...(present === "non" ? { issueLinks: value.issueLinks?.filter(link => link.key !== "fridge"),
        distinctProblemKeys: value.distinctProblemKeys?.filter(key => key !== "fridge") } : {}),
    });
  }
  async function submit(next = false) {
    if (!value || submitting.current || submitted) return;
    // Recheck at the instant of the click: midnight may fall between two renders.
    const saveDay = today();
    if (!recovery && value.date && value.date < saveDay && value.dateReviewedOn !== saveDay) {
      setError("Confirmez la date de cette visite avant de l’enregistrer.");
      content.current?.scrollTo({ top: 0 });
      return;
    }
    setError("");
    const checkedAppliance = (kind: InventoryKind) => value.checks.some(check =>
      check.key === (kind === "fridge" ? "fridge" : microwaveCheck.key) &&
      (check.result === "probleme" || (kind === "microwave" && check.result === "ok"))) ||
      links.some(link => link.key === (kind === "fridge" ? "fridge" : microwaveCheck.key));
    if (applianceKinds.some(kind => checkedAppliance(kind) && !value.inventoryEquipment?.[kind] &&
      (!snapshot && !lookup || snapshot?.items.some(item => item.kind === kind)))) {
      setError(!snapshot && !lookup ? "Recherche des équipements en cours. Réessayez dans un instant." : "Choisissez le numéro de l’étiquette de l’appareil contrôlé.");
      goStep(0);
      return;
    }
    const parsed = roomEntrySchema.safeParse({ ...value, schemaVersion, issueLinks: links, inspectedAt: value.inspectedAt || new Date().toISOString() });
    if (!parsed.success) {
      const fields = parsed.error.issues.map(i => i.path.join("."));
      setValidationAttempted(true);
      const equipmentError = parsed.error.issues.some(issue => {
        if (issue.path[0] === "extraProblems") return true;
        if (issue.path[0] === "checks") return issue.path[1] !== "room_clutter";
        if (issue.path[0] === "problemDetails") {
          const index = issue.path[1];
          return typeof index !== "number" || value.problemDetails?.[index]?.key !== "room_clutter";
        }
        return false;
      });
      goStep(equipmentError ? 0 : fields.some(f => !["actor", "date", "notes", "issueLinks"].some(key => f === key || f.startsWith(key + "."))) ? 1 : 2);
      setShowMetadata(true);
      setTimeout(() => content.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(), 0);
      return;
    }
    if (issuePlanError || needsIssueChoice) {
      setError(issuePlanError || "Choisissez une fiche existante ou créez une fiche distincte pour chaque constat à vérifier.");
      goStep(2);
      return;
    }
    setValidationAttempted(false); submitting.current = true; setBusy(true);
    try {
      draft.update({ ...value, issueLinks: links, inspectedAt: parsed.data.inspectedAt });
      if (recovery) await recovery.onSubmit(parsed.data);
      else await enqueue(parsed.data);
      try { localStorage.setItem("room-inspector", parsed.data.actor); } catch { /* Optional convenience. */ }
      try { await draft.clear(); } catch { /* The entry is already durable. Reopening a leftover draft checks its submitted ID. */ }
      onSaved(next, parsed.data.date, next ? destination : undefined);
    } catch (e) { setError((e as Error).message); }
    finally { submitting.current = false; setBusy(false); }
  }
  async function addPhotos(files: File[]) {
    if (!value || !files.length || preparingPhotos.current) return;
    if (value.photosData.length + files.length > 3) { setError("Ajoutez au maximum 3 photos."); return; }
    preparingPhotos.current = true;
    setCompressing(true); setPhotoProgress({ completed: 0, total: files.length }); setError("");
    try { const photos = await preparePhotos(files, setPhotoProgress); update({ photosData: [...value.photosData, ...photos] }); }
    catch (e) { setError((e as Error).message); }
    finally { preparingPhotos.current = false; setCompressing(false); }
  }
  const checked = value?.checks.filter(c => c.key !== microwaveCheck.key && c.result !== "non_verifie").length || 0;
  return <Dialog open fullWidth fullScreen={mobile} maxWidth="sm" onClose={busy || compressing ? undefined : onClose} aria-labelledby="inspection-title">
    <DialogTitle id="inspection-title" sx={{ pb: 1 }}>
      <Stack direction="row" sx={{ alignItems: "center", justifyContent: "space-between" }}>
        <Box><Typography component="span" variant="h5" sx={{ fontWeight: 800 }}>Chambre {room}</Typography><Typography variant="body2" color="text.secondary">{value && `Visite du ${displayDate(value.date)} · `}{checked}/{roomChecks.length} points vérifiés</Typography></Box>
        <Button disabled={busy || compressing} onClick={onClose}>Fermer</Button>
      </Stack>
      <LinearProgress variant="determinate" value={checked / roomChecks.length * 100} sx={{ my: 1.5, height: 5, borderRadius: 4 }} />
      <Stack direction="row" spacing={0.5} role="navigation" aria-label="Étapes du contrôle">{sections.map((section, index) => <Button key={section} disabled={busy || compressing} onClick={() => goStep(index)} variant={step === index ? "contained" : "text"} aria-current={step === index ? "step" : undefined} sx={{ flex: 1, px: 0.5 }}>{index + 1}. {section}</Button>)}</Stack>
    </DialogTitle>
    <DialogContent ref={content} dividers sx={{ px: { xs: 2, sm: 3 } }}>
      {value && submitted && !busy && <Alert severity="info" sx={{ mb: 2 }}>
        Ce contrôle du {displayDate(value.date)} figure déjà dans les enregistrements ou les envois de cet appareil.
        <Button onClick={() => { draft.update(newRoomDraft(room)); setError(""); setValidationAttempted(false); goStep(0); }}>Commencer un nouveau contrôle</Button>
      </Alert>}
      {value && needsDateReview && !submitted && !busy && <Alert severity="warning" sx={{ mb: 2 }}>
        Ce brouillon est daté du {displayDate(value.date)}. Quel jour avez-vous effectué la visite ? Vos réponses et vos photos seront conservées.
        <Stack direction={{ xs: "column", sm: "row" }} spacing={1} sx={{ mt: 1 }}>
          <Button variant="contained" disabled={compressing} onClick={() => chooseVisitDate(today())}>Visite d’aujourd’hui · {displayDate(currentDay)}</Button>
          <Button variant="outlined" disabled={compressing} onClick={() => chooseVisitDate(value.date)}>Garder le {displayDate(value.date)}</Button>
        </Stack>
      </Alert>}
      {invalid.length > 0 && <Alert severity="error" sx={{ mb: 2 }}>Il reste des points à vérifier. Aucun contrôle n’a été enregistré.</Alert>}
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {inventoryNotice && <Alert severity="info" sx={{ mb: 2 }} onClose={() => setInventoryNotice("")}>{inventoryNotice}</Alert>}
      {draft.error && <Alert severity="error">{draft.error}</Alert>}
      {recovery && <Alert severity="info" sx={{ mb: 2 }}>Correction d’un envoi refusé. Les réponses, photos et date du contrôle sont conservées. La demande précédente restera disponible jusqu’à l’enregistrement de cette correction.</Alert>}
      {!value ? <Typography>Chargement du brouillon…</Typography> : <Box component="fieldset" disabled={busy || compressing || submitted} sx={{ border: 0, p: 0, m: 0, minWidth: 0 }}>
        <Stack spacing={2}>
          {known.length > 0 && <Box>
            <Button color="warning" onClick={() => setShowIssues(!showIssues)} aria-expanded={showIssues}>{known.length} {known.length === 1 ? "signalement ouvert" : "signalements ouverts"} dans cette chambre</Button>
            {showIssues && <Stack spacing={1}>{known.map(issue => <Alert key={issue.id} severity="warning" icon={false}><strong>{issue.title}</strong><Typography variant="body2" sx={{ whiteSpace: "pre-wrap" }}>{issue.description}</Typography><Typography variant="caption">{statuses[issue.status]} · {issueResponsible(issue) || "Non attribuée"}</Typography></Alert>)}</Stack>}
          </Box>}
          {cafardCase && <Alert severity={cafardCase.status === "resolu" ? "success" : cafardReminder?.due ? "warning" : "info"}>
            <Typography variant="subtitle2">Suivi des cafards déjà existant · {cafardStatusLabels[cafardCase.status]}</Typography>
            {lastDetection && <Typography variant="body2">Dernière détection le {displayDate(lastDetection)}</Typography>}
            {cafardCase.treatedOn && <Typography variant="body2">{cafardCase.historicalTreatedOn ? "Ancien traitement du" : "Dernière application le"} {displayDate(cafardCase.treatedOn)}</Typography>}
            {cafardReminder && <Typography variant="body2" sx={{ fontWeight: cafardReminder.due ? 700 : 400 }}>
              Vérification après traitement {cafardReminder.due ? "à faire depuis le" : "prévue le"} {displayDate(cafardReminder.dueOn)}.
            </Typography>}
            <Typography variant="body2">{cafardCase.status === "resolu" ? "Une nouvelle détection rouvrira ce même suivi, en conservant son historique." : "Une nouvelle détection complétera ce même suivi, sans créer de doublon."}</Typography>
            {cafardCase.status !== "resolu" && <Typography variant="caption">Si vous choisissez « Aucun », confirmez aussi la résolution dans « Suivi des cafards » pour clore le suivi.</Typography>}
          </Alert>}
          {step === 0 && <>
            {previousPartial && <Alert severity="info">
              Le dernier contrôle du jour est partiel. Vérifiez chaque point de cette nouvelle visite. Les réponses précédentes restent dans l’historique.
              {!!previouslyUnchecked?.length && <Typography variant="body2">Points restés sans réponse · {previouslyUnchecked.map(check => check.label).join(", ")}</Typography>}
            </Alert>}
            <InspectionInventory snapshot={snapshot} selected={value.inventoryEquipment} loading={!lookup} onChoose={chooseItem}
              microwaveCheck={value.checks.find(check => check.key === microwaveCheck.key)?.result}
              onMicrowaveCheck={result => update({ microwave: "oui",
                checks: [...value.checks.filter(check => check.key !== microwaveCheck.key), { key: microwaveCheck.key, result }],
                issueLinks: value.issueLinks?.filter(link => link.key !== microwaveCheck.key),
                distinctProblemKeys: value.distinctProblemKeys?.filter(key => key !== microwaveCheck.key) })} />
            <Typography variant="body2" color="text.secondary">Un toucher par résultat. « Absent » indique que l’équipement n’existe pas dans la chambre.</Typography>
            <Button variant="outlined" onClick={() => update({ checks: value.checks.map(c => c.key !== "room_clutter" && c.key !== microwaveCheck.key && c.result === "non_verifie" && !knownFor(c.key).length ? { ...c, result: "ok" } : c) })}>J’ai vérifié : les équipements restants sont OK</Button>
            <Typography variant="caption" color="text.secondary">Les équipements déjà signalés restent à vérifier individuellement. Pour le radiateur, OK signifie « Libre ». Vérifiez l’encombrement de la chambre à l’étape suivante.</Typography>
            {equipmentChecks.map(check => {
              const result = value.checks.find(item => item.key === check.key)?.result;
              const detailIndex = value.problemDetails?.findIndex(detail => detail.key === check.key) ?? -1;
              const detail = detailIndex >= 0 ? value.problemDetails?.[detailIndex] : undefined;
              const presets = problemPresetsForCheck(check.key);
              const problemError = fieldMessage(`problemDetails.${detailIndex}.problemType`) || (check.key === "damage" ? fieldMessage("problemDetails") : undefined);
              const descriptionError = fieldMessage(`problemDetails.${detailIndex}.description`);
              return <Stack key={check.key} spacing={1.5} data-check={check.key}>
              <QuickChoice label={check.label} value={result} error={invalidField(`checks.${check.key}`)}
              options={check.key === "radiator_clear"
                ? [{ value: "ok", label: "Libre", color: "success" }, { value: "probleme", label: "Caché", color: "error" }]
                : [{ value: "ok", label: "OK", color: "success" }, { value: "probleme", label: "Problème", color: "error" }, { value: "absent", label: "Absent" }]}
              onChange={answer => updateCheck(check.key, answer)}
              hint={<>
                {check.key === "damage" && <Typography variant="caption" sx={{ display: "block" }}>Vérifiez les meubles et leurs fixations. Si vous constatez un défaut, précisez l’élément concerné.</Typography>}
                {check.key === "door_closer" && <Typography variant="caption" sx={{ display: "block" }}>Ouvrez puis relâchez la porte pour vérifier sa fermeture. Si le mécanisme manque, choisissez « Absent ».</Typography>}
                {absences.some(key => key === check.key) && <Typography variant="body2" color="warning.main">Équipement absent. Vous pourrez ouvrir ou associer une fiche technique dans le résumé.</Typography>}
                {check.key === "radiator_clear" && <Typography variant="caption" sx={{ display: "block" }}>Choisissez « Caché » si des meubles, des vêtements ou des bagages couvrent le radiateur. Ce risque d’incendie ajoute la chambre aux « Priorités à contrôler » et le constat aux « Problèmes techniques ».</Typography>}
                {check.key === "fridge" && value.inventoryEquipment?.fridge && <Typography variant="caption">Nº d’inventaire {value.inventoryEquipment.fridge.number}</Typography>}
                {knownFor(check.key).map(i => <Typography key={i.id} variant="caption" color="warning.main" sx={{ display: "block" }}>Déjà signalé : {i.title}</Typography>)}
              </>} />
              {result === "probleme" && presets.length > 0 && <Stack spacing={1.5} sx={{ pl: { xs: 0, sm: 2 } }}>
                <ProblemTypeSelect label={`Problème constaté · ${check.label}`} value={detail?.problemType || ""}
                  onChange={problemType => selectProblem(check.key, problemType)} options={presets} emptyLabel="Préciser le problème" disabled={busy || compressing}
                  helperText={problemError || "Choisissez le problème constaté. Vous pourrez le relier à une fiche déjà ouverte dans le résumé."}
                  error={!!problemError} />
                {detail && <TextField label={detail.problemType === "other" ? `Décrivez le problème · ${check.label}` : `Précision / emplacement · ${check.label}`}
                  required={detail.problemType === "other"} multiline minRows={2} value={detail.description || ""}
                  onChange={event => describeProblem(check.key, event.target.value)} error={invalidField(`problemDetails.${detailIndex}.description`)}
                  helperText={descriptionError || (detail.problemType === "other" ? "Décrivez ce qui ne va pas, en 1 000 caractères maximum." : "Facultatif, par exemple : prise près du lit, fenêtre côté rue. 1 000 caractères maximum.")}
                  slotProps={{ htmlInput: { maxLength: 1000 } }} />}
              </Stack>}
              </Stack>;
            })}
            {value.extraProblems?.map((extra, index) => {
              const label = `Problème supplémentaire ${index + 1}`;
              const path = `extraProblems.${index}`;
              return <Stack key={extra.id} spacing={1.5} role="group" aria-label={label} data-check={extra.id}
                sx={{ p: 1.5, bgcolor: "action.hover", borderRadius: 2, minWidth: 0 }}>
                <ProblemTypeSelect label={label} options={extraProblemPresets} value={extra.problemType}
                  emptyLabel="Choisir le type de problème" disabled={busy || compressing}
                  onChange={problemType => changeExtra(extra.id, { problemType })}
                  error={invalidField(`${path}.problemType`)} helperText={fieldMessage(`${path}.problemType`)} />
                <TextField label={`Détail ou emplacement · ${index + 1}`} required multiline minRows={2}
                  value={extra.description} onChange={event => changeExtra(extra.id, { description: event.target.value })}
                  slotProps={{ htmlInput: { maxLength: 1000 } }} error={invalidField(`${path}.description`)}
                  helperText={fieldMessage(`${path}.description`) || "Précisez le défaut ou son emplacement pour distinguer les suivis."} />
                <Button color="error" onClick={() => changeExtra(extra.id)}>Retirer le problème supplémentaire {index + 1}</Button>
              </Stack>;
            })}
            {duplicate && <Alert severity="warning">Deux constats se ressemblent · {duplicate.previous.label} / {duplicate.item.label}. Précisez les emplacements ou retirez le constat répété.</Alert>}
            {(value.extraProblems?.length || 0) < 15 && <Button variant="outlined" onClick={() => {
              update({ extraProblems: [...(value.extraProblems || []), { id: createId(), problemType: "", description: "" }] });
              requestAnimationFrame(() => content.current?.scrollTo({ top: content.current.scrollHeight }));
            }}>Ajouter un autre problème technique</Button>}
          </>}
          {step === 1 && <>
            <QuickChoice label="Chambre occupée" value={value.occupied === true ? "oui" : value.occupied === false ? "non" : ""} options={[{ value: "oui", label: "Occupée" }, { value: "non", label: "Libre" }]} error={invalidField("occupied")} onChange={v => update({ occupied: v === "oui", cleaning: v === "oui" ? null : value.cleaning })} />
            <QuickChoice label="État général de la chambre" value={value.condition} options={[{ value: "bon", label: "Bon", color: "success" }, { value: "a_revoir", label: "À revoir", color: "warning" }, { value: "mauvais", label: "Mauvais", color: "error" }]} error={invalidField("condition")} onChange={condition => update({ condition })} />
            <Typography variant="caption" color="text.secondary">Le prochain contrôle est prévu sept jours après le dernier contrôle complet.</Typography>
            <QuickChoice label="Chambre encombrée d’affaires" value={value.checks.find(check => check.key === "room_clutter")?.result}
              options={[{ value: "ok", label: "Non", color: "success" }, { value: "probleme", label: "Oui", color: "error" }]}
              error={invalidField("checks.room_clutter")} onChange={result => updateCheck("room_clutter", result)}
              hint={<><Typography variant="caption" sx={{ display: "block" }}>Trop de bagages ou d’affaires qui encombrent fortement la chambre. « Oui » ajoute un constat dans « Chambres encombrées ». Joignez les photos à l’étape Résumé pour les retrouver dans les rapports.</Typography>
                {known.filter(issue => matchesRoomFinding(issue, { key: "room_clutter", label: "" })).map(issue => <Typography key={issue.id} variant="caption" color="warning.main" sx={{ display: "block" }}>Déjà signalé : {issue.title} · le suivi existant sera proposé dans le résumé.</Typography>)}</>} />
            {value.occupied === false && <QuickChoice label="Nettoyage / ménage" value={value.cleaning} options={[{ value: "faite", label: "Fait", color: "success" }, { value: "non_faite", label: "Non fait", color: "warning" }]} error={invalidField("cleaning")} onChange={cleaning => update({ cleaning })} />}
            <QuickChoice label="Présence de cafards ou nuisibles" value={value.bugs} options={[{ value: "non", label: "Aucun", color: "success" }, { value: "oui", label: "Détectés", color: "error" }]} error={invalidField("bugs")} onChange={bugs => update({ bugs })} />
            {value.bugs === "oui" && <Alert severity="info">{cafardCase ? "Cette détection sera ajoutée au suivi existant de cette chambre, sans créer de doublon." : "Après enregistrement, cette détection apparaîtra dans « Suivi des cafards » pour noter le traitement et les vérifications."}</Alert>}
            <QuickChoice label="État de la moquette" value={value.carpet} options={[{ value: "ok", label: "OK", color: "success" }, { value: "tachee", label: "Tachée", color: "warning" }, { value: "sale", label: "Sale", color: "warning" }]} error={invalidField("carpet")} onChange={carpet => update({ carpet })} />
            {value.carpet && value.carpet !== "ok" && <TextField label="Précisez les taches ou salissures" multiline minRows={2} value={value.carpetNotes} onChange={e => update({ carpetNotes: e.target.value })} slotProps={{ htmlInput: { maxLength: 4000 } }} />}
            <QuickChoice label="Micro-ondes présent ?" value={value.microwave} options={[...yesNo]} error={invalidField("microwave")} onChange={microwave => update({ microwave,
              ...(microwave === "non" ? { checks: value.checks.filter(check => check.key !== microwaveCheck.key),
                issueLinks: value.issueLinks?.filter(link => link.key !== microwaveCheck.key),
                distinctProblemKeys: value.distinctProblemKeys?.filter(key => key !== microwaveCheck.key) } : {}) })} />
            {value.microwave === "oui" && <QuickChoice label="Propreté du micro-ondes" value={value.microwaveCleaning} options={[...cleanliness]} error={invalidField("microwaveCleaning")} onChange={microwaveCleaning => update({ microwaveCleaning })} />}
            <QuickChoice label="Minibar / réfrigérateur présent ?" value={fridgePresence}
              options={[...yesNo]} error={!fridgePresence && invalidField("checks.fridge")} onChange={updateFridgePresence}
              hint={<Typography variant="caption">« Non » marque le minibar absent dans les équipements. Sa propreté n’est alors pas demandée.</Typography>} />
            {fridgePresence === "oui" && fridgeResult === "non_verifie" && <QuickChoice label="Minibar fonctionnel" value={fridgeResult}
              options={[{ value: "ok", label: "OK", color: "success" }, { value: "probleme", label: "Problème", color: "error" }]}
              error={invalidField("checks.fridge")} onChange={result => update({ checks: value.checks.map(check => check.key === "fridge" ? { ...check, result } : check) })} />}
            {fridgePresence === "oui" && <QuickChoice label="Propreté du minibar" value={value.fridgeCleaning} options={[...cleanliness]} error={invalidField("fridgeCleaning")} onChange={fridgeCleaning => update({ fridgeCleaning })} />}
          </>}
          {step === 2 && <>
            <TextField required label="Inspecteur" value={value.actor} error={invalidField("actor")} onChange={e => update({ actor: e.target.value })} slotProps={{ htmlInput: { maxLength: 200 } }} helperText="Mémorisé sur cet appareil pour le prochain contrôle." />
            <Button onClick={() => setShowMetadata(!showMetadata)} aria-expanded={showMetadata}>Date : {value.date.split("-").reverse().join("/")} · Modifier</Button>
            {showMetadata && <TextField required label="Date du contrôle" type="date" value={value.date} error={invalidField("date")} onChange={e => chooseVisitDate(e.target.value)} slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: currentDay } }} />}
            {value.date && value.date !== currentDay && <Alert severity="info">Ce contrôle comptera pour la tournée du {displayDate(value.date)}.</Alert>}
            <Typography variant="h6">Constats du contrôle · {observations.length + resolved.length}</Typography>
            {!issuePlanError && !!plan?.associations.length && <Typography variant="body2">
              {plan.associations.filter(item => item.source === "created").length} à créer · {links.length - resolved.length} à rattacher · {resolved.length} à résoudre
            </Typography>}
            {unchecked.length > 0 && <Alert severity="warning">
              Points à vérifier · {unchecked.map(check => check.label).join(", ")}
            </Alert>}
            {absences.map(key => <QuickChoice key={key} label={absenceLabel(key)} value={value.reportedAbsences?.includes(key) ? "report" : "history"}
              options={[{ value: "history", label: "Historique seul" }, { value: "report", label: "Ouvrir ou associer une fiche", color: "warning" }]}
              onChange={choice => reportAbsence(key, choice === "report")}
              hint={<Typography variant="body2" color="warning.main">{value.reportedAbsences?.includes(key)
                ? "Vérifiez le suivi technique ci-dessous. Le contrôle gardera la réponse « Absent »."
                : "Absence conservée dans ce contrôle. Aucune fiche technique ne sera créée ni modifiée."}</Typography>} />)}
            {value.bugs === "oui" && <Alert severity="info">{cafardCase ? "Cafards détectés : constat ajouté au suivi existant de cette chambre. Aucun doublon." : "Cafards détectés : le suivi sera ajouté dans « Suivi des cafards »."}</Alert>}
            {!findings.length && !links.length && !absences.length && value.bugs !== "oui" && <Alert severity="info">Aucune anomalie automatique à signaler. Les autres constats restent dans l’historique du contrôle.</Alert>}
            {duplicate ? <Alert severity="warning">
              <strong>Doublon possible dans ce contrôle</strong>
              <Typography variant="body2">{duplicate.previous.label} / {duplicate.item.label}</Typography>
              <Typography variant="body2">S’il s’agit de deux problèmes, précisez chaque emplacement ou défaut. Sinon, retirez la répétition.</Typography>
              <Button onClick={reviseDuplicate}>Préciser les emplacements</Button>
              {duplicateExtra >= 0 && <Button color="error" onClick={() => changeExtra(duplicate.item.key)}>Retirer le problème supplémentaire {duplicateExtra + 1}</Button>}
            </Alert> : issuePlanError && <Alert severity={needsIssueChoice ? "warning" : "error"}>{issuePlanError} Vérifiez les associations ci-dessous.</Alert>}
            {orphanedLinks.map(link => <Alert key={link.key} severity="warning">
              Association sans constat correspondant · {roomChecks.find(check => check.key === link.key)?.label || link.key}
              <Button onClick={() => changeLink(link.key, undefined)}>Retirer cette association</Button>
            </Alert>)}
            {needsIssueChoice && !issuePlanError && <Alert severity="warning">Un problème déjà signalé peut correspondre à votre constat. Choisissez sa fiche ou créez une fiche distincte.</Alert>}
            {role === "direction" && known.length > 0 && repairChecks.length > 0 && <TextField select
              label="Associer une réparation effectuée" value={repairChecks.some(check => check.key === repairKey) ? repairKey : ""}
              helperText="Choisissez un point vérifié OK pour enregistrer la résolution d’un problème déjà signalé."
              onChange={event => setRepairKey(event.target.value)}>
              <MenuItem value="">Choisir le point vérifié</MenuItem>
              {repairChecks.map(check => <MenuItem key={check.key} value={check.key}>{check.label}</MenuItem>)}
            </TextField>}
            {rows.map(finding => {
              const eligible = known.filter(issue => canLinkRoomIssue(issue, finding));
              const matching = eligible.filter(issue => matchesRoomFinding(issue, finding));
              const link = links.find(item => item.key === finding.key);
              const explicit = value.issueLinks?.find(item => item.key === finding.key)?.issueId;
              const repair = resolutionRows.includes(finding.key);
              const optional = optionalRows.some(row => row.key === finding.key);
              const needsChoice = !!plan?.requiresChoice.includes(finding.key);
              const options = [...matching, ...eligible.filter(issue => !matching.includes(issue))];
              const linked = options.find(issue => issue.id === link?.issueId);
              const unavailable = !!explicit && !linked;
              const extraIndex = value.extraProblems?.findIndex(extra => extra.id === finding.key) ?? -1;
              const checkLabel = extraIndex >= 0 ? `Problème supplémentaire ${extraIndex + 1}` : inspectionChecks.find(item => item.key === finding.key)?.label || finding.label;
              const distinct = value.distinctProblemKeys?.includes(finding.key);
              const canDistinguish = !repair && !optional && (matching.length > 0 || distinct || needsChoice);
              const openFindings = linked ? linkableRoomIssueFindings(linked, finding) : [];
              const selectedFinding = openFindings.find(item => item.key === link?.findingKey);
              return <Stack key={finding.key} spacing={1.5} sx={{ p: 1.5, bgcolor: "action.hover", borderRadius: 2, overflowWrap: "anywhere" }}>
                <Typography sx={{ fontWeight: 700 }}>{finding.label}{finding.inventoryItem && ` · ${finding.inventoryItem.number}`}</Typography>
                <Typography variant="caption" color={linked ? "warning.main" : needsChoice || unavailable ? "error.main" : "text.secondary"}>
                  {linked && repair ? `Résolution prévue · ${linked.title}` : linked ? `Déjà signalé : ${linked.title} · aucun doublon` : needsChoice ? "Choix du suivi nécessaire" : unavailable ? "Vérifiez la fiche associée à ce constat." : repair ? "Choisissez la fiche à résoudre." : optional ? "Constat conservé dans le contrôle. Association facultative." : "Nouveau signalement"}
                </Typography>
                {(options.length > 0 || unavailable || canDistinguish) && <TextField select fullWidth label={`Associer au problème existant · ${checkLabel}`} value={distinct ? "distinct" : link?.issueId || ""} disabled={busy || compressing}
                  error={needsChoice || unavailable} helperText={selectedFinding ? `Élément suivi · ${selectedFinding.label}`
                    : linked && linked.description !== finding.label && linked.description !== linked.title ? linked.description : undefined}
                  onChange={event => {
                    const issue = options.find(item => item.id === event.target.value);
                    changeLink(finding.key, issue ? linkToIssue(finding, issue, repair ? "resolved" : "present") : undefined, event.target.value === "distinct");
                  }}
                  sx={{ "& .MuiSelect-select": { whiteSpace: "normal", overflowWrap: "anywhere" } }}>
                  {(!linked || explicit) && <MenuItem value="" sx={{ whiteSpace: "normal" }}>{repair ? "Aucune résolution" : optional ? "Conserver uniquement dans le contrôle" : needsChoice ? "Choisir le problème déjà signalé" : matching.length ? "Reprendre la suggestion du contrôle" : "Nouveau problème, aucune fiche sélectionnée"}</MenuItem>}
                  {canDistinguish && <MenuItem value="distinct" sx={{ whiteSpace: "normal" }}>Créer une fiche distincte</MenuItem>}
                  {unavailable && <MenuItem value={explicit} disabled>Association précédente à corriger</MenuItem>}
                  {options.map(issue => <MenuItem key={issue.id} value={issue.id} sx={{ whiteSpace: "normal", overflowWrap: "anywhere", maxWidth: "calc(100vw - 32px)" }}>
                    {issue.title} · {statuses[issue.status]} · {displayDate(issue.date)}{issue.description && issue.description !== issue.title ? ` · ${issue.description.slice(0, 100)}` : ""}{matching.some(candidate => candidate.id === issue.id) ? " · Correspondance possible" : ""}
                  </MenuItem>)}
                </TextField>}
                {linked && link && <>
                  {(openFindings.length > 1 || (openFindings.length === 1 && !selectedFinding)) && <TextField select label={`Élément de la fiche · ${checkLabel}`}
                    value={openFindings.some(item => item.key === link.findingKey) ? link.findingKey : ""} required
                    onChange={event => changeLink(finding.key, { ...link, expectedVersion: linked.version, findingKey: event.target.value })}>
                    {openFindings.map(item => <MenuItem key={item.key} value={item.key} sx={{ whiteSpace: "normal" }}>{item.label}</MenuItem>)}
                  </TextField>}
                  {role === "direction" && extraIndex < 0 && !absences.some(key => key === finding.key)
                    ? <QuickChoice label={`État après contrôle · ${checkLabel}`} value={link.outcome || "present"}
                      options={[{ value: "present", label: "Toujours présent", color: "warning" }, { value: "resolved", label: "Résolu", color: "success" }]}
                      onChange={outcome => changeLink(finding.key, { ...link, outcome, expectedVersion: linked.version })} />
                    : <Typography variant="body2">{repair ? "Résolution à confirmer par la direction." : "Toujours présent · la fiche reste ouverte."}</Typography>}
                  {link.expectedVersion !== undefined && link.expectedVersion !== linked.version &&
                    <Button variant="outlined" onClick={() => changeLink(finding.key, { ...link, expectedVersion: linked.version })}>Confirmer la version actuelle de cette fiche</Button>}
                  <TextField label={`Observation sur la fiche · ${checkLabel}`} value={link.note || ""} multiline
                    slotProps={{ htmlInput: { maxLength: 1000 } }}
                    onChange={event => changeLink(finding.key, { ...link, note: event.target.value })} />
                </>}
              </Stack>;
            })}
            {links.length > 0 && <Chip label={`${links.length - resolved.length} constat(s) lié(s) encore présent(s) · ${resolved.length} résolu(s)`} color="primary" variant="outlined" />}
            {!!unlinked.length && <Alert severity="warning">
              <Typography variant="subtitle2">Restent à suivre · {unlinked.length}</Typography>
              <Typography variant="body2">Ces problèmes ouverts ne sont pas associés à cette visite. Une réponse « OK » seule ne les clôture pas.</Typography>
              <Box component="ul" sx={{ mt: 0.5, mb: 0, pl: 2 }}>{unlinked.map((label, index) => <li key={index}>{label}</li>)}</Box>
            </Alert>}
            {!!otherProblems.length && <Box>
              <Typography variant="subtitle2">Autres constats conservés dans le contrôle</Typography>
              <Box component="ul" sx={{ mt: 0.5, mb: 0, pl: 3 }}>{otherProblems.map(label => <Typography component="li" variant="body2" key={label}>{label}</Typography>)}</Box>
            </Box>}
            {value.condition === "mauvais" && <Alert severity="info">Chambre en mauvais état. Elle reste signalée comme prioritaire. Seul un contrôle complet relance le délai de sept jours.</Alert>}
            <TextField label="Observations et problèmes constatés" multiline minRows={2} value={value.notes} onChange={e => update({ notes: e.target.value })} slotProps={{ htmlInput: { maxLength: 4000 } }} helperText="Facultatif : les boutons décrivent déjà les constats. Les détails restent dans l’historique." />
            <Typography variant="subtitle2">Photos · {value.photosData.length}/3</Typography>
            <Stack direction="row" spacing={1}>
              <PhotoCaptureButton disabled={compressing || value.photosData.length >= 3} onCapture={file => { void addPhotos([file]); }} />
              <Button component="label" disabled={compressing || value.photosData.length >= 3}>Galerie<input hidden multiple type="file" accept="image/*" onChange={e => { void addPhotos(Array.from(e.target.files || [])); e.target.value = ""; }} /></Button>
            </Stack>
            {compressing && <LinearProgress aria-label="Préparation des photos" variant="determinate" value={photoProgress.total ? photoProgress.completed / photoProgress.total * 100 : 0} />}
            {value.photosData.map((photo, i) => <Box key={i}><Box component="img" src={photo} alt={`Photo du contrôle ${i + 1}`} decoding="async" sx={{ width: "100%", maxHeight: 180, objectFit: "contain" }} /><Button color="error" onClick={() => update({ photosData: value.photosData.filter((_, index) => index !== i) })}>Retirer la photo {i + 1}</Button></Box>)}
            <Typography variant="caption">Les photos restent dans ce contrôle. Les associations sont confirmées à l’enregistrement sur le serveur.</Typography>
          </>}
          <Typography variant="caption" color="text.secondary" role={compressing ? "status" : undefined}>{compressing ? `Préparation des photos… ${photoProgress.completed} / ${photoProgress.total}` : draft.saving ? "Sauvegarde du brouillon…" : "Brouillon conservé sur cet appareil."}</Typography>
        </Stack>
      </Box>}
    </DialogContent>
    <DialogActions sx={{ p: 2, flexDirection: "column", gap: 1, alignItems: "stretch", "& > :not(style) ~ :not(style)": { ml: 0 } }}>
      {step < 2 ? <Button variant="contained" size="large" disabled={!value || busy || compressing} onClick={() => goStep(step + 1)}>Continuer · {sections[step + 1]}</Button> : <>
        <Button variant="contained" size="large" disabled={!value || busy || compressing || submitted || needsIssueChoice || !!issuePlanError} onClick={() => void submit(false)}>{busy ? "Enregistrement…" : "Enregistrer le contrôle"}</Button>
        {destination && <Button variant="outlined" disabled={!value || busy || compressing || submitted || needsIssueChoice || !!issuePlanError} onClick={() => void submit(true)}>Enregistrer et passer à {destination}</Button>}
      </>}
      <Stack direction="row" sx={{ justifyContent: "space-between" }}>
        {step > 0 && <Button disabled={busy || compressing} onClick={() => goStep(step - 1)}>Retour</Button>}
        {!recovery && onDefer && <Button disabled={busy || compressing} onClick={onDefer}>Reporter à demain</Button>}
      </Stack>
    </DialogActions>
  </Dialog>;
}

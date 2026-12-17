"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Box, Button, Collapse, Dialog, DialogActions, DialogContent, DialogTitle, LinearProgress, MenuItem, Stack, TextField, Typography, useMediaQuery, useTheme } from "@mui/material";
import PhotoCameraOutlined from "@mui/icons-material/PhotoCameraOutlined";
import { useAppContext } from "@/context/AppContext";
import { preparePhotos, type PhotoProgress } from "@/lib/photos";
import { categories, commandSchema, displayDate, issuePhotoIds, issueResponsible, issueUpdateCandidate, MAX_ISSUE_PHOTOS, createId, priorities, statuses, today, type Issue, type IssueFields, type Status } from "@/lib/domain";
import { duplicateRoomIssueMessage, findDuplicateOpenIssue, isCafardTechnicalReport, issueRoom, openRoomIssues, shouldCheckIssueDuplicate } from "@/lib/roomIssueMatching";
import { getProblemPreset, problemPresets } from "@/lib/problemPresets";
import { cafardCases, emptyCafardCase, type CafardCase } from "@/lib/cafards";
import { cafardSeedsFromIssues } from "@/lib/cafardsLegacy";
import { useRoomObservations } from "@/lib/useRoomObservations";
import { useWorkEvents } from "@/lib/useWorkEvents";
import { eventStatus, interventionLabel } from "@/lib/maintenance";
import { hasPendingRoomProblem } from "@/lib/issueCategory";
import { rooms } from "@/lib/rooms";
import { CafardFollowupDialog } from "./CafardFollowupDialog";
import { IssueBadges } from "./HotelUI";
import { InventoryItemLink } from "./InventoryItemLink";
import { IssuePhoto } from "./IssuePhoto";
import { PhotoCaptureButton } from "./PhotoCaptureButton";
import { QuickChoice } from "./QuickChoice";
import { ProblemTypeSelect } from "./ProblemTypeSelect";
import { flushDeviceDrafts, useDeviceDraft } from "@/lib/useDeviceDraft";
import { deviceStore } from "@/lib/deviceStore";
import { freshIssueDraft, isMissingIssueError, issueDraftCommand, issueDraftIsStale, issueDraftKey, type ActiveIssueDraft, type IssueDefaults, type IssueDraft } from "@/lib/issueDraft";
import { aggregateFindingStatus, findingDetailsText, issueFindingStates, type FindingDetail, type FindingState } from "@/lib/issueFindings";

const problemOptions = [...problemPresets.filter(preset => preset.id !== "other"),
  { id: "cafards", label: "Cafards / nuisibles · suivi dédié" }, ...problemPresets.filter(preset => preset.id === "other")];

type IssueDialogProps = {
  issue?: Issue;
  defaults?: IssueDefaults;
  draftKey?: string;
  draftIssueId?: string;
  onClose: () => void; onSaved?: (issue: Issue) => void;
  onOpenExisting?: (issue: Issue) => void;
};

export function IssueDialog(props: IssueDialogProps) {
  const { role, mutate, verifyIssue } = useAppContext();
  const [verifiedIssue, setVerifiedIssue] = useState<Issue>();
  const issue = verifiedIssue || props.issue;
  const targetId = props.issue?.id || props.draftIssueId;
  const key = props.draftKey || issueDraftKey(props.issue, props.defaults);
  const draft = useDeviceDraft<IssueDraft>(key, () => freshIssueDraft(props.issue, props.defaults));
  const activeWritten = useRef(false);
  async function persist(value: IssueDraft) {
    draft.update(value);
    await flushDeviceDrafts();
    if (!activeWritten.current) {
      await deviceStore<ActiveIssueDraft>("put", "active-issue-draft", { key, ...(targetId ? { issueId: targetId } : {}) });
      activeWritten.current = true;
      window.dispatchEvent(new Event("issue-draft-change"));
    }
  }
  async function clear() {
    await draft.clear();
    const active = await deviceStore<ActiveIssueDraft | undefined>("get", "active-issue-draft");
    if (active?.key === key) await deviceStore("delete", "active-issue-draft");
    window.dispatchEvent(new Event("issue-draft-change"));
  }
  if (!draft.value) return <Dialog open fullWidth maxWidth="sm"><DialogTitle>Chargement du brouillon…</DialogTitle><DialogContent>{draft.error && <Alert severity="error">{draft.error}</Alert>}</DialogContent></Dialog>;
  const value = draft.value;
  if (targetId && (value.id !== targetId || (!issue && role !== "direction"))) {
    return <Dialog open onClose={props.onClose}><DialogTitle>Suivi de l’anomalie</DialogTitle>
      <DialogContent>{draft.error || "Ce brouillon de suivi est indisponible."}</DialogContent>
      <DialogActions><Button onClick={props.onClose}>Fermer</Button></DialogActions></Dialog>;
  }
  if (targetId && role === "direction" && (value.missingIssue || !issue)) {
    const attempted = value.attempt;
    async function checkTarget(rejected: boolean) {
      const found = await verifyIssue(value.id);
      if (!found) { await persist({ ...value, missingIssue: true }); return; }
      // Another request may already have recorded this command while the reply was lost.
      const resumeExact = !rejected || found.history.some(event => event.commandId === value.commandId);
      await persist({ ...value, missingIssue: undefined, ...(!resumeExact && { attempt: undefined, commandId: createId() }) });
      setVerifiedIssue(found);
    }
    return <UnavailableIssueDraft draft={value} storageError={draft.error} onClose={props.onClose}
      onDiscard={async () => { await clear(); props.onClose(); }}
      onCheck={() => checkTarget(!!value.missingIssue)}
      onRetry={!value.missingIssue && attempted?.type === "updateIssue" && attempted.id === targetId ? async () => {
        try {
          const result = await mutate(attempted);
          const saved = result.issues.find(item => item.id === targetId);
          if (!saved) throw new Error("Confirmation d’enregistrement absente. Le brouillon est conservé.");
          await clear();
          props.onSaved?.(saved); props.onClose();
        } catch (error) {
          if (!isMissingIssueError(error)) throw error;
          await checkTarget(true);
        }
      } : undefined} />;
  }
  return <IssueDialogForm {...props} issue={issue} storedDraft={issue && role !== "direction" ? freshIssueDraft(issue) : value} persistDraft={persist} clearDraft={clear} draftError={draft.error} draftSaving={draft.saving} />;
}

function UnavailableIssueDraft({ draft, storageError, onClose, onCheck, onRetry, onDiscard }: {
  draft: IssueDraft; storageError: string; onClose: () => void; onCheck: () => Promise<void>; onRetry?: () => Promise<void>; onDiscard: () => Promise<void>;
}) {
  const [checking, setChecking] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  async function run(action: () => Promise<void>) {
    setChecking(true); setError(""); setMessage("");
    try { await action(); } catch (e) { setError((e as Error).message); }
    finally { setChecking(false); }
  }
  const note = draft.note || (draft.attempt?.type === "updateIssue" ? draft.attempt.note : "");
  return <Dialog open fullWidth maxWidth="sm" onClose={checking ? undefined : onClose} aria-labelledby="unavailable-issue-title">
    <DialogTitle id="unavailable-issue-title">Suivi de l’anomalie</DialogTitle>
    <DialogContent><Stack spacing={2} sx={{ pt: 1 }}>
      <Typography>{draft.fields.location} · {draft.fields.title}</Typography>
      <Alert severity="warning">{draft.missingIssue ? "Cette anomalie est absente des données actuelles. Votre intervention reste dans le brouillon de cet appareil."
        : "La fiche de cette intervention doit être vérifiée. Votre brouillon est conservé sur cet appareil."}</Alert>
      <Typography variant="body2">{statuses[draft.status]}{draft.actor ? ` · ${draft.actor}` : ""}</Typography>
      <TextField label="Note d’intervention conservée" multiline value={note} slotProps={{ input: { readOnly: true } }} />
      {note && <Button onClick={() => void run(async () => {
        try { await navigator.clipboard.writeText(note); setMessage("Note copiée."); }
        catch { throw new Error("Sélectionnez le texte de la note pour le copier."); }
      })} disabled={checking}>Copier la note</Button>}
      {draft.photos.map((src, index) => <Box component="img" key={index} src={src} alt={`Photo du brouillon ${index + 1}`}
        sx={{ maxHeight: 180, maxWidth: "100%", objectFit: "contain" }} />)}
      {message && <Typography role="status">{message}</Typography>}
      {(error || storageError) && <Alert severity="error">{error || storageError}</Alert>}
      {confirmDiscard && <Alert severity="warning">Supprimer définitivement la note et les photos de ce brouillon sur cet appareil ?</Alert>}
    </Stack></DialogContent>
    <DialogActions sx={{ flexWrap: "wrap" }}>
      <Button disabled={checking} onClick={onClose}>Fermer</Button>
      {confirmDiscard ? <>
        <Button disabled={checking} onClick={() => setConfirmDiscard(false)}>Conserver le brouillon</Button>
        <Button disabled={checking} color="error" onClick={() => void run(onDiscard)}>Confirmer la suppression</Button>
      </> : <>
        {draft.missingIssue && <Button disabled={checking} color="error" onClick={() => setConfirmDiscard(true)}>Supprimer le brouillon</Button>}
        {onRetry && <Button disabled={checking} onClick={() => void run(onRetry)}>Réessayer le même envoi</Button>}
        <Button disabled={checking} variant="contained" onClick={() => void run(onCheck)}>Vérifier la fiche</Button>
      </>}
    </DialogActions>
  </Dialog>;
}

function VisitPhotos({ inspection, ids }: { inspection: { id: string; date: string; room: string }; ids: string[] }) {
  const [open, setOpen] = useState(false);
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <Box component="summary" sx={{ cursor: "pointer", py: 1 }}>Photos du contrôle du {displayDate(inspection.date)} ({ids.length})</Box>
    {open && ids.map((id, index) => <IssuePhoto key={id} issueId={inspection.id} collection="roomInspections"
      index={index} photoCount={ids.length} lazy={false} alt={`Chambre ${inspection.room} · photo ${index + 1} du contrôle`} />)}
  </details>;
}

function IssueDialogForm({ issue, onClose, onSaved, onOpenExisting, storedDraft, persistDraft, clearDraft, draftError, draftSaving }: IssueDialogProps & {
  storedDraft: IssueDraft; persistDraft: (value: IssueDraft) => Promise<void>; clearDraft: () => Promise<void>; draftError: string; draftSaving: boolean;
}) {
  const { mutate, busy, role, issues, refresh, verifyIssue } = useAppContext();
  const { history: roomHistory } = useRoomObservations();
  const { events: workEvents } = useWorkEvents();
  const readOnly = !!issue && role !== "direction";
  const theme = useTheme(), mobile = useMediaQuery(theme.breakpoints.down("sm"));
  const [id] = useState(storedDraft.id);
  const [initial, setInitial] = useState<IssueFields>(storedDraft.baseline);
  const [expectedVersion, setExpectedVersion] = useState(storedDraft.expectedVersion);
  const [commandId, setCommandId] = useState(storedDraft.commandId);
  const [initialDate] = useState(storedDraft.baselineDate);
  const [initialActor] = useState(storedDraft.baselineActor);
  const [fields, setFields] = useState<IssueFields>(storedDraft.fields);
  const [customTitle, setCustomTitle] = useState(storedDraft.customTitle);
  const [cafardMode, setCafardMode] = useState(storedDraft.cafardMode);
  const [cafardDialog, setCafardDialog] = useState<CafardCase | null>(null);
  const [embeddedIssue, setEmbeddedIssue] = useState<Issue | null>(null);
  const [feedback, setFeedback] = useState("");
  const [date, setDate] = useState(storedDraft.date);
  const [actor, setActor] = useState(storedDraft.actor);
  const [status, setStatus] = useState<Status>(storedDraft.status);
  const [note, setNote] = useState(storedDraft.note);
  const [photos, setPhotos] = useState<string[]>(storedDraft.photos);
  const [findingStates, setFindingStates] = useState<FindingState[]>(storedDraft.findingStates);
  const [findingDetails, setFindingDetails] = useState<FindingDetail[]>(storedDraft.findingDetails);
  const [findingDetailsReviewed, setFindingDetailsReviewed] = useState(storedDraft.findingDetailsReviewed);
  const [distinctFromIssueIds, setDistinctFromIssueIds] = useState(storedDraft.distinctFromIssueIds);
  const [distinctReason, setDistinctReason] = useState(storedDraft.distinctReason);
  const [attempt, setAttempt] = useState(storedDraft.attempt);
  const [processing, setProcessing] = useState(false);
  const [photoProgress, setPhotoProgress] = useState<PhotoProgress>({ completed: 0, total: 0 });
  const [error, setError] = useState("");
  const [detailsOpen, setDetailsOpen] = useState(!issue || readOnly);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyKey, setHistoryKey] = useState("");
  const [confirmAll, setConfirmAll] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [nextIssue, setNextIssue] = useState<Issue | null>(null);
  const content = useRef<HTMLDivElement>(null);
  const submitting = useRef(false);
  const finished = useRef(false);
  const dirty = !readOnly && (JSON.stringify(fields) !== JSON.stringify(initial) || actor !== initialActor || !!note || !!photos.length || status !== storedDraft.baselineStatus || date !== initialDate || distinctFromIssueIds.length !== (issue?.distinctFromIssueIds?.length || 0) ||
    JSON.stringify(findingStates) !== JSON.stringify(issue ? issueFindingStates(issue) : []) || distinctReason !== (issue?.distinctReason || "") || findingDetailsReviewed !== (issue?.roomFindingsActive !== false));
  const snapshot = useMemo<IssueDraft>(() => ({ id, commandId, expectedVersion, fields, baseline: initial, baselineStatus: storedDraft.baselineStatus, baselineDate: initialDate, baselineActor: initialActor,
    date, actor, status, note, photos, customTitle, cafardMode, findingStates, findingDetails, findingDetailsReviewed, distinctFromIssueIds, distinctReason, ...(attempt ? { attempt } : {}) }),
  [id, commandId, expectedVersion, fields, initial, storedDraft.baselineStatus, initialDate, initialActor, date, actor, status, note, photos, customTitle, cafardMode, findingStates, findingDetails, findingDetailsReviewed, distinctFromIssueIds, distinctReason, attempt]);
  const persistence = useRef(persistDraft);
  useEffect(() => { persistence.current = persistDraft; }, [persistDraft]);
  useEffect(() => {
    if (!readOnly && !finished.current && (dirty || attempt)) void persistence.current(snapshot).catch(() => {});
  }, [snapshot, dirty, attempt, readOnly]);
  const currentIssue = issue ? issues.find(record => record.id === issue.id) || issue : undefined;
  const stale = issueDraftIsStale(snapshot, currentIssue);
  const frozen = !!attempt;
  const grouped = findingDetails.length > 1;
  const room = issueRoom({ location: fields.location });
  const validCafardRoom = !!room && rooms.includes(room);
  const known = !issue && room ? openRoomIssues(issues, room).filter(hasPendingRoomProblem) : [];
  const command = issueDraftCommand(snapshot, currentIssue);
  const edited = currentIssue && command.type === "updateIssue" ? issueUpdateCandidate(currentIssue, command) : undefined;
  const candidate = edited || { ...(command.type === "createIssue" ? command.fields : fields), id, distinctFromIssueIds, distinctReason };
  const cafardReport = !issue && (cafardMode || isCafardTechnicalReport(candidate));
  const presetSelected = !issue && !!fields.problemType && fields.problemType !== "other";
  const cafardRecords = useMemo(() => cafardCases(roomHistory, workEvents, cafardSeedsFromIssues(issues)), [roomHistory, workEvents, issues]);
  const existingCafard = room ? cafardRecords.find(record => record.room === room) : undefined;
  const checkDuplicate = !readOnly && !stale && !frozen && (!edited || shouldCheckIssueDuplicate(edited, currentIssue));
  const duplicate = checkDuplicate && !cafardReport ? findDuplicateOpenIssue(candidate, issues) : undefined;
  const newDistinction = distinctFromIssueIds.some(id => !currentIssue?.distinctFromIssueIds?.includes(id));
  function resetDistinction() {
    setDistinctFromIssueIds(currentIssue?.distinctFromIssueIds || []);
    setDistinctReason(currentIssue?.distinctReason || "");
  }
  function changeStatus(next: Status) {
    setStatus(next);
    setFindingStates(current => current.map(finding => ({ ...finding, status: next })));
  }
  function changeFindingState(key: string, next: Status) {
    const values = findingStates.map(finding => finding.key === key ? { ...finding, status: next } : finding);
    setFindingStates(values); setStatus(aggregateFindingStatus(values, status));
  }
  function changeFindingDetail(key: string, description: string) {
    const values = findingDetails.map(finding => finding.key === key ? { ...finding, label: getProblemPreset(finding.problemType)?.label || finding.label, description } : finding);
    setFindingDetails(values); setFields(current => ({ ...current, description: findingDetailsText(values).slice(0, 4000) }));
  }
  function changeFindingType(key: string, problemType: string) {
    const preset = getProblemPreset(problemType);
    if (!preset) return;
    const values = findingDetails.map(finding => finding.key === key ? { ...finding, label: preset.label, problemType } : finding);
    setFindingDetails(values); setFields(current => ({ ...current, description: findingDetailsText(values).slice(0, 4000) }));
  }
  function useCurrentVersion() {
    if (!currentIssue || frozen) return;
    const fresh = freshIssueDraft(currentIssue);
    setInitial(fresh.fields); setFields(fresh.fields); setExpectedVersion(fresh.expectedVersion); setCommandId(fresh.commandId);
    setStatus(fresh.status); setFindingStates(fresh.findingStates); setFindingDetails(fresh.findingDetails);
    setFindingDetailsReviewed(fresh.findingDetailsReviewed);
    setDistinctFromIssueIds(fresh.distinctFromIssueIds); setDistinctReason(fresh.distinctReason); setCustomTitle(fresh.customTitle);
    setError("");
  }
  function change<K extends keyof IssueFields>(key: K, value: IssueFields[K]) {
    if (newDistinction && key === "location" && room !== issueRoom({ location: value || "" })) resetDistinction();
    setFields(current => ({ ...current, [key]: value }));
  }
  function changeTitle(title: string) {
    setCustomTitle(title);
    setFields(current => ({ ...current, title,
      ...(issue && current.problemType && title.trim() !== current.title.trim() ? { problemType: "other" } : {}),
    }));
  }
  function close() { if (!busy && !processing) { setNextIssue(null); if (dirty) setConfirmClose(true); else onClose(); } }
  async function leaveForm(discard = false) {
    try {
      if (discard) {
        if (frozen) { showError("Confirmez d’abord le résultat de l’envoi en réessayant. Le brouillon reste conservé."); return; }
        finished.current = true;
        await clearDraft();
      } else if (dirty) await persistDraft(snapshot);
      if (nextIssue && onOpenExisting) onOpenExisting(nextIssue); else onClose();
    } catch (error) { finished.current = false; showError((error as Error).message); setConfirmClose(false); }
  }
  function openExisting(existing: Issue) {
    if (busy || processing) return;
    if (!onOpenExisting) { setEmbeddedIssue(existing); return; }
    if (dirty) { setNextIssue(existing); setConfirmClose(true); }
    else onOpenExisting(existing);
  }
  function openCafardFollowup() {
    if (busy || processing) return;
    if (!room || !validCafardRoom) { showError("Indiquez une chambre de l’hôtel dans « Lieu précis » pour ouvrir son suivi des cafards."); return; }
    setError("");
    setCafardDialog(existingCafard || emptyCafardCase(room));
  }
  function selectProblem(problemType: string) {
    if (busy || processing) return;
    if (newDistinction && problemType !== fields.problemType) resetDistinction();
    setError(""); setFeedback("");
    if (problemType === "cafards") {
      setCafardMode(true);
      if (validCafardRoom) openCafardFollowup();
      return;
    }
    setCafardMode(false);
    const preset = getProblemPreset(problemType);
    if (!preset) return;
    const previousPreset = getProblemPreset(fields.problemType);
    const automaticDescription = !fields.description.trim() || fields.description === previousPreset?.label;
    setFields(current => ({ ...current, problemType,
      title: problemType === "other" ? customTitle : preset.label,
      category: problemType === "other" ? current.category : preset.category,
      description: automaticDescription ? problemType === "other" ? "" : preset.label : current.description,
    }));
  }
  function showError(message: string) { setError(message); content.current?.scrollTo({ top: 0 }); }
  async function loadPhotos(files: File[]) {
    if (!files.length || processing || busy) return;
    if (photos.length + files.length > MAX_ISSUE_PHOTOS) { showError(`Ajoutez au maximum ${MAX_ISSUE_PHOTOS} photos.`); return; }
    setProcessing(true); setError("");
    try { const added = await preparePhotos(files, setPhotoProgress); setPhotos(current => [...current, ...added]); }
    catch (e) { showError((e as Error).message); }
    finally { setProcessing(false); }
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (readOnly || processing || busy || submitting.current) return;
    setError("");
    if (!attempt && stale) { showError("Cette fiche a changé. Rechargez sa version actuelle en conservant votre note avant de continuer."); return; }
    if (!attempt && cafardReport) { openCafardFollowup(); return; }
    if (!attempt && duplicate) { showError(duplicateRoomIssueMessage(duplicate)); return; }
    const parsed = commandSchema.safeParse(command);
    if (!parsed.success) {
      if (parsed.error.issues.some(i => i.path[0] === "fields")) setDetailsOpen(true);
      showError(issue ? "Vérifiez les champs obligatoires : titre, lieu, description, nom de la personne qui saisit l’intervention et note d’intervention." : "Vérifiez les champs obligatoires : titre, lieu, description, nom de la personne qui signale et date du constat.");
      return;
    }
    submitting.current = true;
    try {
      const submitted = { ...snapshot, attempt: parsed.data };
      setAttempt(parsed.data);
      // The exact request, including compressed photos and its identifier, must
      // survive an expired session or an uncertain HTTP response.
      await persistDraft(submitted);
      const result = await mutate(parsed.data);
      const saved = result.issues.find(i => i.id === id);
      if (!saved) throw new Error("Confirmation d’enregistrement absente. Le brouillon est conservé ; réessayez.");
      finished.current = true;
      try { await clearDraft(); } catch { /* A confirmed request can safely be replayed if local cleanup fails. */ }
      onSaved?.(saved); onClose();
    } catch (e) {
      const command = parsed.data;
      if (command.type === "updateIssue" && command.id === issue?.id && isMissingIssueError(e)) {
        setProcessing(true);
        try {
          const current = await verifyIssue(command.id);
          if (!current) {
            await persistDraft({ ...snapshot, attempt: command, missingIssue: true });
          } else if (current.history.some(event => command.commandId && event.commandId === command.commandId)) {
            showError("La fiche a été retrouvée. Réessayez le même envoi pour vérifier si votre intervention est déjà enregistrée.");
          } else {
            const nextCommandId = createId();
            setAttempt(undefined); setCommandId(nextCommandId);
            await persistDraft({ ...snapshot, commandId: nextCommandId, attempt: undefined });
            showError("La fiche a été retrouvée. Vérifiez son état et votre intervention avant de confirmer l’enregistrement.");
          }
        } catch (verificationError) { showError((verificationError as Error).message); }
        finally { setProcessing(false); }
        return;
      }
      const responseStatus = (e as Error & { status?: number }).status;
      if ([400, 403, 409, 422].includes(responseStatus || 0)) {
        const nextCommandId = createId();
        setAttempt(undefined); setCommandId(nextCommandId);
        await persistDraft({ ...snapshot, commandId: nextCommandId, attempt: undefined }).catch(() => {});
      }
      showError((e as Error).message);
    }
    finally { submitting.current = false; }
  }
  const existingPhotos = issue ? issuePhotoIds(issue) : [];
  const planning = role === "direction" && !cafardReport && <Stack spacing={2} direction={{ xs: "column", sm: "row" }}>
    <TextField fullWidth label="Technicien chargé du suivi" value={fields.technician || ""}
      onChange={event => change("technician", event.target.value)} slotProps={{ htmlInput: { maxLength: 200 } }} />
    <TextField fullWidth type="date" label="Réparation prévue le" value={fields.repairBy || ""}
      onChange={event => change("repairBy", event.target.value)}
      slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: issue?.date || date } }} />
  </Stack>;
  return <>
    <Dialog open={!embeddedIssue && !cafardDialog} fullWidth fullScreen={mobile} maxWidth="sm" onClose={busy || processing ? undefined : close} aria-labelledby="issue-dialog-title">
      <Box component="form" noValidate onSubmit={submit} sx={{ display: "flex", flexDirection: "column", minHeight: 0, height: mobile ? "100%" : undefined, maxHeight: "100%" }}>
        <DialogTitle id="issue-dialog-title" sx={{ pb: 1.5 }}>
          {readOnly ? "Consulter l’anomalie" : issue ? "Suivi de l’anomalie" : "Signaler une anomalie"}
          {issue && <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>{issue.location} · {issue.title}</Typography>}
        </DialogTitle>
        <DialogContent ref={content} dividers sx={{ px: { xs: 2, sm: 3 } }}>
          <Stack spacing={2}>
            {error && <Alert severity="error">{error}</Alert>}
            {draftError && <Alert severity="error">{draftError}</Alert>}
            {feedback && <Alert severity="success">{feedback}</Alert>}
            {!readOnly && frozen && <Alert severity="warning">L’envoi reste à confirmer. Votre texte et vos photos sont conservés. Réessayez le même envoi avant de modifier ou supprimer ce brouillon.</Alert>}
            {!readOnly && stale && !frozen && <Alert severity="warning">
              Cette fiche a été modifiée depuis ce brouillon. Votre note est conservée ; vérifiez les informations actuelles avant d’ajouter votre intervention.
              <Stack direction="row" useFlexGap sx={{ flexWrap: "wrap", gap: 1, mt: 1 }}>
                <Button color="inherit" onClick={() => void refresh()}>Actualiser les données</Button>
                <Button color="inherit" onClick={useCurrentVersion}>Recharger la fiche en conservant ma note</Button>
              </Stack>
            </Alert>}
            {duplicate && <Alert severity="warning">
              {duplicateRoomIssueMessage(duplicate)}
              <Button color="inherit" disabled={busy || processing || frozen} onClick={() => openExisting(duplicate)} sx={{ display: "flex", mt: 1 }}>Ouvrir le signalement existant</Button>
               <Button color="inherit" disabled={busy || processing || frozen} onClick={() => setDistinctFromIssueIds(values => [...new Set([...values, duplicate.id])])} sx={{ display: "flex", mt: 1 }}>{issue ? "Il s’agit d’un autre problème" : "Créer une fiche distincte"}</Button>
            </Alert>}
            {newDistinction && !readOnly ? <Stack spacing={1}>
              <TextField required disabled={busy || processing || frozen} label="Défaut ou emplacement distinct" value={distinctReason} multiline minRows={2}
                helperText="Précisez ce qui distingue ce problème, même sur le même équipement. Au moins 8 caractères."
                onChange={event => setDistinctReason(event.target.value)} slotProps={{ htmlInput: { minLength: 8, maxLength: 1000 } }} />
              <Button disabled={busy || processing || frozen} onClick={resetDistinction}>Revoir les correspondances</Button>
            </Stack> : !!distinctReason && <Typography variant="body2">Défaut ou emplacement distinct · {distinctReason}</Typography>}
            {issue && <><IssueBadges issue={issue} /><Typography variant="body2" sx={{ fontWeight: 600 }}>Responsable : {issueResponsible(issue) || "Non renseigné"}</Typography><Typography variant="caption" color="text.secondary">Signalée le {displayDate(issue.date)}</Typography></>}
            {readOnly && <Typography variant="body2" color="text.secondary">La direction gère les interventions et les changements d’état.</Typography>}
            {readOnly && issue && <Typography variant="body2">{issue.technician ? "Technicien · " + issue.technician : "Technicien non renseigné"} · {issue.repairBy ? "Échéance du " + displayDate(issue.repairBy) : "Sans échéance"}</Typography>}
            {readOnly && issue?.roomFindingsActive === false && <Typography variant="caption">La fiche a été corrigée. Les constats ci-dessous proviennent du contrôle d’origine.</Typography>}
            {readOnly && issue?.roomFindings?.map(finding => <Typography key={finding.key} variant="body2">{finding.label}<InventoryItemLink item={finding.inventoryItem} /> · {statuses[issueFindingStates(issue).find(value => value.key === finding.key)!.status]}</Typography>)}
            <Box component="fieldset" disabled={busy || processing || frozen} sx={{ border: 0, p: 0, m: 0, minWidth: 0 }}>
              <Stack spacing={2.5}>
                {issue && !readOnly && <Stack spacing={2}>
                  <Typography variant="h6">Ajouter une intervention</Typography>
                  {findingDetails.length > 0 && <Stack spacing={2}>
                    {!grouped && currentIssue?.roomFindingsActive === false && <Typography variant="caption">Constat du contrôle d’origine ci-dessous. La description corrigée de la fiche fait foi pour les prochains signalements.</Typography>}
                    {grouped && !findingDetailsReviewed && <Alert severity="warning">Les constats d’origine précèdent une correction de la fiche. Vérifiez chaque détail avant de les réutiliser pour les rapprochements.
                      <Button color="inherit" onClick={() => setFindingDetailsReviewed(true)}>Je confirme la liste des problèmes ci-dessous</Button>
                    </Alert>}
                    <Typography variant="subtitle2">{findingStates.filter(finding => finding.status !== "resolu").length} / {findingStates.length} problème(s) restant(s)</Typography>
                    {findingDetails.map(finding => <Box key={finding.key} sx={{ p: 1.5, border: "1px solid", borderColor: "divider", borderRadius: 1.5 }}>
                      <Typography sx={{ fontWeight: 600 }}>{finding.label}<InventoryItemLink item={issue.roomFindings?.find(item => item.key === finding.key)?.inventoryItem} /></Typography>
                      {finding.description && <Typography variant="body2" sx={{ whiteSpace: "pre-wrap" }}>{finding.description}</Typography>}
                      {grouped && <QuickChoice label={`État · ${finding.label}`} value={findingStates.find(item => item.key === finding.key)?.status || status}
                        options={[{ value: "ouvert", label: "À traiter", color: "warning" }, { value: "en_cours", label: "En cours" }, { value: "resolu", label: "Résolu", color: "success" }]}
                        onChange={next => changeFindingState(finding.key, next)} />}
                      {grouped && <Stack spacing={1.5} sx={{ mt: 1.5 }}>
                        <ProblemTypeSelect label={`Type · ${finding.label}`} value={finding.problemType || "other"} options={problemPresets} onChange={type => changeFindingType(finding.key, type)} />
                        <TextField label={`Détail / emplacement · ${finding.label}`} multiline value={finding.description || ""} onChange={event => changeFindingDetail(finding.key, event.target.value)} slotProps={{ htmlInput: { maxLength: 1000 } }} />
                      </Stack>}
                    </Box>)}
                  </Stack>}
                  {grouped ? <Stack spacing={1}>
                    <Typography variant="subtitle2" role="status">État global : {statuses[status]}</Typography>
                    <Typography variant="caption">La fiche devient résolue quand tous ses problèmes sont terminés. Utilisez chaque ligne pour une réparation partielle.</Typography>
                    <Button variant="outlined" color="success" disabled={status === "resolu"} onClick={() => setConfirmAll(true)}>
                      Marquer tous les problèmes résolus
                    </Button>
                  </Stack> : <QuickChoice label="État de résolution" value={status} options={[{ value: "ouvert", label: "À traiter", color: "warning" }, { value: "en_cours", label: "En cours" }, { value: "resolu", label: "Résolu", color: "success" }]} onChange={changeStatus} />}
                  {planning}
                  <TextField label="Intervention saisie par" required value={actor} onChange={e => setActor(e.target.value)} helperText="Votre nom sera enregistré dans l’historique de cette intervention." slotProps={{ htmlInput: { maxLength: 200 } }} />
                  <TextField required label={status === "resolu" ? "Travaux effectués / résolution" : "Intervention ou modification effectuée"} multiline minRows={3} value={note} onChange={e => setNote(e.target.value)} helperText="La date, votre nom et cette note seront ajoutés à l’historique et au bilan mensuel." slotProps={{ htmlInput: { maxLength: 4000 } }} />
                  {status === "resolu" && issue.status !== "resolu" && <Alert severity="info">Après enregistrement, l’anomalie sera accessible avec le filtre « Résolu ».</Alert>}
                </Stack>}
                {issue && <Button onClick={() => setDetailsOpen(!detailsOpen)} aria-expanded={detailsOpen} sx={{ justifyContent: "flex-start" }}>{readOnly ? "Fiche et photos" : "Modifier la fiche / voir les photos"}{existingPhotos.length ? ` (${existingPhotos.length})` : ""}</Button>}
                <Collapse in={detailsOpen} unmountOnExit>
                  <Stack spacing={2}>
                    {!issue && <ProblemTypeSelect value={cafardMode ? "cafards" : fields.problemType || "other"} onChange={selectProblem} options={problemOptions} disabled={busy || processing}
                      helperText="Choisissez un problème fréquent ou « Autre problème » pour le décrire librement." />}
                    {!cafardMode && (issue || !fields.problemType || fields.problemType === "other") && <TextField required label="Titre" disabled={readOnly} placeholder="Ex. : Fuite sous le lavabo" value={fields.title} onChange={e => changeTitle(e.target.value)} slotProps={{ htmlInput: { maxLength: 200 } }} />}
                    <TextField required label="Lieu précis" disabled={readOnly} placeholder="Ex. : Chambre 204 · salle de bain" value={fields.location} onChange={e => change("location", e.target.value)}
                      error={cafardReport && !!fields.location.trim() && !validCafardRoom} helperText={cafardReport && !!fields.location.trim() && !validCafardRoom ? "Indiquez le numéro d’une chambre de l’hôtel." : undefined}
                      slotProps={{ htmlInput: { maxLength: 200 } }} />
                    {cafardReport && <Alert severity="info">
                      <Typography variant="subtitle2">{existingCafard ? `Un suivi des cafards existe déjà pour la chambre ${room}.` : "Les cafards ont leur propre suivi par chambre."}</Typography>
                      <Typography variant="body2">Utilisez ce suivi pour conserver les détections, les applications et les vérifications au même endroit. Votre saisie technique reste disponible en revenant.</Typography>
                      <Button color="inherit" disabled={!validCafardRoom || busy || processing} onClick={openCafardFollowup} sx={{ mt: 1 }}>{existingCafard ? "Ouvrir le suivi des cafards existant" : "Ouvrir le suivi des cafards"}</Button>
                      {!validCafardRoom && <Typography variant="caption" sx={{ display: "block" }}>Renseignez d’abord le numéro de chambre dans « Lieu précis ».</Typography>}
                    </Alert>}
                    {!cafardMode && <>
                    {known.length > 0 && <Alert severity="info">
                      <Typography variant="subtitle2">{known.length} problème(s) déjà ouvert(s) dans cette chambre</Typography>
                      <Typography variant="body2">Si le problème est déjà signalé, ouvrez sa fiche pour consulter le suivi.</Typography>
                      <Stack spacing={1} sx={{ mt: 1 }}>{known.map(item => <Box key={item.id}>
                        <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>{item.title} · {statuses[item.status]}</Typography>
                        <Button color="inherit" disabled={busy || processing} onClick={() => openExisting(item)} aria-label={`Ouvrir le suivi · ${item.title}`} sx={{ justifyContent: "flex-start", textAlign: "left" }}>Ouvrir ce suivi</Button>
                      </Box>)}</Stack>
                    </Alert>}
                    <TextField required={!presetSelected} disabled={readOnly || grouped} label="Description du problème" placeholder="Ex. : fuite sous le lavabo, eau au sol…" multiline minRows={3} value={fields.description} onChange={e => change("description", e.target.value)}
                      helperText={grouped ? "Modifiez chaque problème ci-dessus pour conserver ses détails et son état individuel." : presetSelected ? "Facultatif : le problème choisi suffit. Précisez l’emplacement ou le défaut si nécessaire." : undefined}
                      slotProps={{ htmlInput: { maxLength: 4000 } }} />
                    <TextField select label="Catégorie" disabled={readOnly} value={fields.category} onChange={e => change("category", e.target.value as IssueFields["category"])}>{categories.map(category => <MenuItem key={category} value={category}>{category}</MenuItem>)}</TextField>
                    {readOnly ? <Typography variant="body2">Priorité : {priorities[fields.priority]}</Typography>
                      : <QuickChoice label="Priorité" value={fields.priority} options={[{ value: "normale", label: "Normale" }, { value: "haute", label: "Haute", color: "warning" }, { value: "critique", label: "Critique", color: "error" }]} onChange={value => change("priority", value)} />}
                    {!issue && <>
                      {planning}
                      <TextField required label="Signalé par" value={actor} onChange={e => setActor(e.target.value)} helperText="La personne qui signale devient automatiquement responsable de cette anomalie." slotProps={{ htmlInput: { maxLength: 200 } }} />
                      <TextField fullWidth type="date" required label="Date du constat" value={date} onChange={e => setDate(e.target.value)} slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: today() } }} />
                      <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>Photos · facultatif</Typography>
                      <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
                        <PhotoCaptureButton startIcon={<PhotoCameraOutlined />} disabled={processing || busy || photos.length >= MAX_ISSUE_PHOTOS} onCapture={file => { void loadPhotos([file]); }} />
                        <Button component="label" disabled={processing || busy || photos.length >= MAX_ISSUE_PHOTOS}>Choisir des photos<input hidden type="file" accept="image/*" multiple onChange={e => { void loadPhotos(Array.from(e.target.files || [])); e.target.value = ""; }} /></Button>
                      </Stack>
                      <Typography variant="body2" color="text.secondary">{photos.length} / {MAX_ISSUE_PHOTOS} photos · facultatif</Typography>
                      {processing && <Box role="status"><Typography variant="body2">Préparation de la photo {Math.min(photoProgress.completed + 1, photoProgress.total)} / {photoProgress.total}…</Typography><LinearProgress variant="determinate" value={photoProgress.total ? 100 * photoProgress.completed / photoProgress.total : 0} sx={{ mt: 1 }} /></Box>}
                      {photos.map((src, index) => <Box key={index}><Box component="img" className="photo-preview" src={src} alt={`Photo ${index + 1} du problème signalé`} /><Button disabled={busy || processing} onClick={() => setPhotos(current => current.filter((_, i) => i !== index))}>Retirer la photo {index + 1}</Button></Box>)}
                    </>}
                    {issue && existingPhotos.map((photoId, index) => <IssuePhoto key={photoId} issueId={issue.id} index={index} photoCount={existingPhotos.length} alt={`Photo ${index + 1} du problème signalé`} lazy={false} />)}
                    </>}
                  </Stack>
                </Collapse>
              </Stack>
            </Box>
            {issue && <Box>
              <Button onClick={() => setHistoryOpen(!historyOpen)} aria-expanded={historyOpen}>Historique ({issue.history.length})</Button>
              <Collapse in={historyOpen} unmountOnExit><Stack spacing={2} sx={{ pt: 1 }}>
                {grouped && <TextField select size="small" label="Historique par problème" value={historyKey}
                  onChange={event => setHistoryKey(event.target.value)} helperText="Les notes et photos sont communes à la fiche.">
                  <MenuItem value="">Tous les problèmes</MenuItem>
                  {issue.roomFindings?.map(item => <MenuItem key={item.key} value={item.key}>{item.label}</MenuItem>)}
                </TextField>}
                {issue.history.length === 0 && <Typography variant="body2">Aucune intervention enregistrée.</Typography>}
                {issue.history.toReversed().map((event, index) => {
                  const previous = issue.history[issue.history.length - index - 2];
                  const selected = eventStatus(event, historyKey);
                  // A repair of another item alone is not an intervention on the selected defect.
                  if (historyKey && previous && eventStatus(previous, historyKey) === selected &&
                      event.findingStates?.some(item => item.key !== historyKey && eventStatus(previous, item.key) !== eventStatus(event, item.key)) &&
                      event.technician === previous.technician && event.repairBy === previous.repairBy &&
                      event.findingDetails?.find(item => item.key === historyKey)?.description === previous.findingDetails?.find(item => item.key === historyKey)?.description)
                    return null;
                  const transition = interventionLabel(previous, event, historyKey);
                  const assignment = event.assignee?.trim();
                  const inspection = event.inspectionId ? roomHistory.find(record => record.id === event.inspectionId) : undefined;
                  const visitPhotos = inspection && "photoIds" in inspection ? issuePhotoIds(inspection) : [];
                  return <Box key={`${event.at}-${index}`} sx={{ borderLeft: "3px solid", borderColor: selected === "resolu" ? "success.main" : transition === "Réouverture" ? "warning.main" : "primary.main", pl: 2 }}>
                    <Typography color="text.secondary" variant="overline">{transition}</Typography>
                    <Typography variant="subtitle2">{event.actor} · {statuses[selected]}</Typography>
                    {event.technician !== undefined && <Typography variant="body2">{event.technician ? "Technicien · " + event.technician : "Technicien non renseigné"}</Typography>}
                    {event.repairBy !== undefined && <Typography variant="body2">{event.repairBy ? "Échéance du " + displayDate(event.repairBy) : "Sans échéance"}</Typography>}
                    <Typography variant="caption" color="text.secondary">{new Date(event.at).toLocaleString("fr-FR", { timeZone: "Europe/Paris" })}</Typography>
                    <Typography sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", my: 0.5 }}>{event.note}</Typography>
                    {inspection && visitPhotos.length > 0 && <VisitPhotos inspection={inspection} ids={visitPhotos} />}
                    {event.findingStates?.filter(item => !historyKey || item.key === historyKey).map(finding => <Typography key={finding.key} variant="body2">
                      {event.findingDetails?.find(detail => detail.key === finding.key)?.label || issue.roomFindings?.find(detail => detail.key === finding.key)?.label || finding.key} · {statuses[eventStatus(event, finding.key)]}
                      {previous && eventStatus(previous, finding.key) !== eventStatus(event, finding.key) && " · " + interventionLabel(previous, event, finding.key)}
                    </Typography>)}
                    <Typography variant="caption" color="text.secondary">{priorities[event.priority]}{assignment && assignment !== event.actor?.trim() ? ` · Responsable indiqué à cette date : ${assignment}` : ""}</Typography>
                  </Box>;
                })}
              </Stack></Collapse>
            </Box>}
            {!readOnly && <Typography variant="caption" color="text.secondary">{draftSaving ? "Sauvegarde du brouillon…" : "Brouillon et photos conservés sur cet appareil jusqu’à confirmation de l’enregistrement."}</Typography>}
          </Stack>
        </DialogContent>
        <DialogActions sx={{ p: 2, flexWrap: "wrap", gap: 1 }}>
          <Button disabled={busy || processing} onClick={close}>{readOnly ? "Fermer" : "Annuler"}</Button>
          {!readOnly && <Button disabled={busy || processing || (!attempt && (stale || !!duplicate || (newDistinction && distinctReason.trim().length < 8) || (cafardReport && !validCafardRoom)))} variant="contained" type="submit">{busy ? "Enregistrement…" : attempt ? "Réessayer le même envoi" : cafardReport ? "Continuer dans le suivi des cafards" : issue ? "Enregistrer le suivi" : "Enregistrer l’anomalie"}</Button>}
        </DialogActions>
      </Box>
    </Dialog>
    <Dialog open={confirmAll} onClose={() => setConfirmAll(false)} fullWidth maxWidth="xs" aria-labelledby="finish-issue-title">
      <DialogTitle id="finish-issue-title">Résoudre les problèmes restants ?</DialogTitle>
      <DialogContent>
        <Typography>Ces éléments seront clôturés à l’enregistrement du suivi.</Typography>
        <ul>{findingDetails.filter(item => findingStates.some(state => state.key === item.key && state.status !== "resolu"))
          .map(item => <li key={item.key}>{findingDetailsText([item])}</li>)}</ul>
      </DialogContent>
      <DialogActions sx={{ flexWrap: "wrap" }}>
        <Button onClick={() => setConfirmAll(false)}>Revenir au suivi</Button>
        <Button variant="contained" color="success" onClick={() => { changeStatus("resolu"); setConfirmAll(false); }}>Confirmer la résolution</Button>
      </DialogActions>
    </Dialog>
    <Dialog open={confirmClose} onClose={() => setConfirmClose(false)} fullWidth maxWidth="xs" aria-labelledby="discard-issue-title">
      <DialogTitle id="discard-issue-title">{nextIssue ? "Ouvrir le suivi existant ?" : "Fermer sans enregistrer ?"}</DialogTitle>
      <DialogContent>Votre texte et vos photos peuvent rester sur cet appareil pour reprendre la saisie.{nextIssue ? " Le texte et les photos de cette nouvelle saisie ne seront pas ajoutés automatiquement au signalement existant." : ""}</DialogContent>
      <DialogActions sx={{ flexWrap: "wrap" }}><Button disabled={busy || processing} onClick={() => { setConfirmClose(false); setNextIssue(null); }}>Continuer la saisie</Button>
        {!frozen && <Button color="error" disabled={busy || processing} onClick={() => void leaveForm(true)}>Abandonner les modifications</Button>}
        <Button disabled={busy || processing} onClick={() => void leaveForm()}>Fermer et conserver</Button></DialogActions>
    </Dialog>
    {embeddedIssue && <IssueDialog key={embeddedIssue.id} issue={embeddedIssue} onClose={() => setEmbeddedIssue(null)}
      onSaved={() => { setEmbeddedIssue(null); setFeedback("Le suivi existant a été mis à jour. Votre nouvelle saisie est conservée."); }} />}
    {cafardDialog && <CafardFollowupDialog key={cafardDialog.room} record={cafardDialog}
      onClose={() => { setCafardDialog(null); setCafardMode(false); }}
      onSaved={() => { setFeedback(`Suivi des cafards conservé pour la chambre ${cafardDialog.room}. Vérifiez l’état des envois pour confirmer la synchronisation.`); setCafardDialog(null); setCafardMode(false); }} />}
  </>;
}

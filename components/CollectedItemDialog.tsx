"use client";

import { useRef, useState } from "react";
import { Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Paper, Stack, TextField, Typography, useMediaQuery, useTheme } from "@mui/material";
import { RoomSelect } from "@/components/RoomSelect";
import { collectedItemRoomLabel, type CollectedItemRecord } from "@/lib/collectedItems";
import { deviceStore } from "@/lib/deviceStore";
import { createId, displayDate, today } from "@/lib/domain";
import type { PendingEntry } from "@/lib/entryQueue";
import { isCompleteEntryReceipt } from "@/lib/entryRecovery";
import { workEntrySchema, type WorkEntry, type WorkEvent } from "@/lib/rooms";
import { CollectedItemPhotosButton } from "./CollectedItemPhotosButton";
import { PhotoCaptureButton } from "./PhotoCaptureButton";
import { preparePhotos, type PhotoProgress } from "@/lib/photos";
import { useDeviceDraft } from "@/lib/useDeviceDraft";
import { useWorkEvents } from "@/lib/useWorkEvents";

export type CollectedItemAction = "create" | "edit" | "return" | "restore";
type Draft = WorkEntry & {
  kind: "collectedItem";
  itemName: string;
  collectedOn: string;
  collectedBy: string;
  returnedOn: string | null;
  returnedBy: string;
};
type Saved = { room: string; itemName: string; returned: boolean };
const titles = { create: "Ajouter un objet", edit: "Corriger la fiche", return: "Restituer l’objet", restore: "Annuler la restitution" };
const submitLabels = { create: "Enregistrer l’objet", edit: "Enregistrer la correction", return: "Confirmer la restitution", restore: "Confirmer l’annulation" };
const suggestions = ["Plaque de cuisson", "Multiprise", "Appareil > 100 W"];
const unidentifiedRoomOption = "unidentified";

// Compare the editable content, ignoring the submission envelope. A retry must
// never report that changed input was saved when this UUID is already durable.
async function sameDetails(draft: Draft, previous: WorkEntry | WorkEvent) {
  const photos = draft.photosData || [];
  // An accepted event has only photo references. A matching receipt can be
  // verified from the draft even offline, without downloading those photos.
  if ("version" in previous && (previous.photoIds?.length || photos.length)) {
    const parsed = workEntrySchema.safeParse(draft);
    return parsed.success && isCompleteEntryReceipt({ entry: parsed.data, protocol: 2 }, { collection: "workEvents", record: previous });
  }
  const previousPhotos = "photosData" in previous ? previous.photosData || [] : [];
  return draft.targetId === previous.targetId && draft.expectedRevision === previous.expectedRevision &&
    draft.room === previous.room && draft.roomUnidentified === previous.roomUnidentified && draft.itemName.trim() === previous.itemName &&
    draft.collectedOn === previous.collectedOn && draft.collectedBy.trim() === previous.collectedBy &&
    draft.notes.trim() === previous.notes && draft.returnedOn === previous.returnedOn &&
    draft.returnedBy.trim() === previous.returnedBy && photos.length === previousPhotos.length &&
    photos.every((photo, index) => photo === previousPhotos[index]);
}

export function CollectedItemDialog({ action, record, onClose, onSaved }: {
  action: CollectedItemAction;
  record?: CollectedItemRecord;
  onClose: () => void;
  onSaved: (saved: Saved) => void;
}) {
  const { actor: profile, enqueue, events } = useWorkEvents();
  const theme = useTheme();
  const mobile = useMediaQuery(theme.breakpoints.down("sm"));
  function initial(): Draft {
    return {
      type: "createWorkEvent", kind: "collectedItem", id: createId(), targetId: record?.id || createId(),
      expectedRevision: record?.revision || 0, expectedPreviousEventId: record?.lastEventId || null, room: record?.room || "", date: today(), occurredAt: new Date().toISOString(),
      roomUnidentified: record?.roomUnidentified ? true : undefined,
      actor: action === "edit" ? profile : "", itemName: record?.itemName || "",
      collectedOn: record?.collectedOn || today(), collectedBy: record?.collectedBy || "", notes: record?.reason || "",
      returnedOn: action === "return" ? today() : action === "restore" ? null : record?.returnedOn || null,
      returnedBy: action === "return" || action === "restore" ? "" : record?.returnedBy || "",
    };
  }
  const draft = useDeviceDraft<Draft>("draft:collected-item:" + (record ? record.id + ":" + record.revision : "new") + ":" + action,
    initial,
    // Cleanup may fail after an accepted save. Opening “Ajouter” still starts a
    // new physical object instead of recycling the previous object's identity.
    async value => {
      const previous = events.find(event => event.id === value.id);
      return action === "create" && previous && await sameDetails(value, previous) ? initial() : value;
    });
  const value = draft.value;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [alreadySaved, setAlreadySaved] = useState(false);
  const [validationAttempted, setValidationAttempted] = useState(false);
  const [photoError, setPhotoError] = useState("");
  const [photoProgress, setPhotoProgress] = useState<PhotoProgress | null>(null);
  const preparing = useRef(false);
  const gallery = useRef<HTMLInputElement>(null);
  const saving = useRef(false);
  const attemptedHere = useRef(new Set<string>());
  const content = useRef<HTMLDivElement>(null);
  const collectionFields = action === "create" || action === "edit";
  const returnFields = action === "return" || (action === "edit" && !!record?.returnedOn);
  const photos = value?.photosData || [];
  const locked = busy || !!photoProgress;
  function candidate(current: Draft): Draft {
    return { ...current, date: today(), occurredAt: new Date().toISOString(),
      actor: action === "create" ? current.collectedBy : action === "return" ? current.returnedBy : action === "edit" ? profile : current.actor };
  }
  // Keystrokes only revalidate the editable text. Validate all photo bytes once at submission.
  const validation = validationAttempted && value ? workEntrySchema.safeParse({ ...candidate(value), photosData: undefined }) : undefined;
  const problems = [
    ...(validation && !validation.success ? validation.error.issues.filter(problem =>
      !(returnFields && !value?.returnedOn && value?.returnedBy.trim() && problem.path[0] === "returnedBy")) : []),
    ...(validationAttempted && returnFields && !value?.returnedOn ? [{ path: ["returnedOn"], message: "Renseignez la date de restitution." }] : []),
    ...(validationAttempted && returnFields && !value?.returnedBy.trim() ? [{ path: ["returnedBy"], message: "Indiquez qui a restitué l’objet." }] : []),
  ];
  const fieldError = (field: string) => problems.find(problem => problem.path[0] === field)?.message;
  const unchanged = action === "edit" && value && record && value.room === record.room && !!value.roomUnidentified === record.roomUnidentified && value.itemName.trim() === record.itemName &&
    value.collectedOn === record.collectedOn && value.collectedBy.trim() === record.collectedBy && value.notes.trim() === record.reason &&
    value.returnedOn === record.returnedOn && value.returnedBy.trim() === record.returnedBy && !photos.length;
  function update(patch: Partial<Draft>) { if (value) draft.update({ ...value, ...patch }); }
  async function addPhotos(files: File[]) {
    if (!value || !files.length || saving.current || preparing.current) return;
    if (files.length + photos.length > 3) {
      setPhotoError("Vous pouvez ajouter jusqu’à 3 photos par enregistrement. Sélectionnez moins de fichiers.");
      return;
    }
    preparing.current = true;
    setPhotoError("");
    try {
      const added = await preparePhotos(files, setPhotoProgress);
      update({ photosData: [...photos, ...added] });
    } catch (failure) {
      setPhotoError(failure instanceof Error ? failure.message : "Impossible de préparer la photo.");
    } finally {
      preparing.current = false;
      setPhotoProgress(null);
    }
  }
  function startAnother() {
    const next = initial();
    // The user explicitly chose another physical object. Keep their entered
    // details while allocating both a new object ID and a new event ID.
    if (value) Object.assign(next, { room: value.room, roomUnidentified: value.roomUnidentified, itemName: value.itemName, collectedOn: value.collectedOn, collectedBy: value.collectedBy, notes: value.notes, photosData: value.photosData });
    draft.update(next);
    setAlreadySaved(false);
    setError("");
    setValidationAttempted(false);
    content.current?.scrollTo({ top: 0 });
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!value || saving.current || preparing.current) return;
    setError("");
    saving.current = true;
    setBusy(true);
    try {
      const queued = await deviceStore<PendingEntry | undefined>("get", "queue:" + value.id);
      const previous = queued?.entry.type === "createWorkEvent" ? queued.entry : events.find(event => event.id === value.id);
      if (queued?.blocked) {
        setError("Cet envoi n’a pas été accepté. Fermez cette fenêtre et consultez le message d’envoi en haut de la page avant de reprendre la fiche.");
        content.current?.scrollTo({ top: 0 });
        return;
      }
      if (previous && ((action === "create" && !attemptedHere.current.has(value.id)) || !(await sameDetails(value, previous)) || (action === "restore" && value.actor.trim() !== previous.actor))) {
        setAlreadySaved(true);
        setError("Cette fiche a déjà été enregistrée. Fermez-la et retrouvez l’objet dans la liste pour le corriger. Votre nouvelle saisie n’a pas été envoyée." +
          (action === "create" ? " Pour un autre objet, choisissez « Ajouter un autre objet ». Les champs saisis et les photos sélectionnées seront repris." : ""));
        content.current?.scrollTo({ top: 0 });
        return;
      }
      if (previous && "version" in previous) {
        try { await draft.clear(); } catch { /* The event was confirmed. */ }
        onSaved({ room: previous.room, itemName: previous.itemName!, returned: !!previous.returnedOn });
        return;
      }
      // Keep the FULL accepted payload on retries: changing a date, timestamp or
      // normalized field would change its hash after a durable offline save.
      const parsed = workEntrySchema.safeParse(previous || candidate(value));
      if (!parsed.success || (returnFields && (!parsed.data.returnedOn || !parsed.data.returnedBy))) {
        if (!parsed.success && parsed.error.issues.some(issue => issue.path[0] === "photosData"))
          setPhotoError("Une photo du brouillon est illisible. Retirez-la et choisissez de nouveau le fichier.");
        setValidationAttempted(true);
        content.current?.scrollTo({ top: 0 });
        return;
      }
      draft.update(parsed.data as Draft);
      attemptedHere.current.add(parsed.data.id);
      await enqueue(parsed.data);
      try { await draft.clear(); } catch { /* The complete event is already durable. */ }
      onSaved({ room: parsed.data.room, itemName: parsed.data.itemName!, returned: !!parsed.data.returnedOn });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Enregistrement impossible. Votre saisie est conservée.");
      content.current?.scrollTo({ top: 0 });
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  return <Dialog open fullWidth fullScreen={mobile} maxWidth="sm" onClose={locked ? undefined : onClose} aria-labelledby="collected-item-title">
    <Box component="form" noValidate onSubmit={submit} sx={{ display: "flex", flexDirection: "column", minHeight: 0, height: mobile ? "100%" : undefined }}>
      <DialogTitle id="collected-item-title">{titles[action]}</DialogTitle>
      <DialogContent ref={content} dividers>
        <Stack spacing={2.5}>
          {error && <Alert severity="error">{error}
            {alreadySaved && action === "create" && <Button onClick={startAnother} disabled={busy} sx={{ display: "block", mt: 1 }}>Ajouter un autre objet</Button>}
          </Alert>}
          {draft.error && <Alert severity="error">{draft.error}</Alert>}
          {!!problems.length && <Alert severity="error">Vérifiez les champs indiqués avant d’enregistrer.</Alert>}
          {!value ? <Typography role="status">Chargement du brouillon…</Typography> : <Box component="fieldset" disabled={locked} sx={{ border: 0, m: 0, p: 0, minWidth: 0 }}>
            <Stack spacing={2.5}>
              {!collectionFields && <Paper variant="outlined" sx={{ p: 2 }}>
                <Chip size="small" label={collectedItemRoomLabel(value.room)} sx={{ mb: 1 }} />
                <Typography variant="h6" sx={{ overflowWrap: "anywhere" }}>{value.itemName}</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, overflowWrap: "anywhere" }}>Récupéré le {displayDate(value.collectedOn)} par {value.collectedBy}.</Typography>
                {record && <CollectedItemPhotosButton photos={record.photos} itemName={record.itemName} />}
              </Paper>}
              {action === "return" && <Typography variant="body2">Confirmez seulement après avoir remis cet objet au résident.</Typography>}
              {action === "restore" && <Alert severity="info">
                À utiliser si la restitution a été saisie par erreur et que l’objet est toujours dans l’armoire.
                {record?.returnedOn && <> La restitution du {displayDate(record.returnedOn)} par {record.returnedBy} restera dans l’historique.</>}
              </Alert>}
              {collectionFields && <>
                <Box>
                  <RoomSelect value={value.roomUnidentified ? unidentifiedRoomOption : value.room}
                    extraOption={{ value: unidentifiedRoomOption, label: collectedItemRoomLabel("") }}
                    onChange={room => update(room === unidentifiedRoomOption ? { room: "", roomUnidentified: true } : { room, roomUnidentified: undefined })} />
                  {fieldError("room") && <Typography role="alert" variant="caption" color="error" sx={{ display: "block", mt: 0.5 }}>{fieldError("room")}</Typography>}
                  {value.roomUnidentified && <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.75 }}>Vous pourrez renseigner le numéro plus tard avec « Corriger la fiche ».</Typography>}
                </Box>
                <Stack spacing={1}>
                  <TextField required label="Objet" name="itemName" value={value.itemName} onChange={event => update({ itemName: event.target.value })}
                    placeholder="Multiprise blanche, 3 prises" error={!!fieldError("itemName")}
                    helperText={fieldError("itemName") || "Un objet par fiche. Ajoutez une précision pour le reconnaître."} slotProps={{ htmlInput: { maxLength: 200 } }} />
                  {action === "create" && <Box role="group" aria-label="Objets fréquents" sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
                    {suggestions.map(name => <Button key={name} size="small" variant="outlined" onClick={() => update({ itemName: name })} sx={{ minHeight: 44 }}>{name}</Button>)}
                  </Box>}
                </Stack>
                <Box sx={{ display: "grid", gridTemplateColumns: { xs: "minmax(0, 1fr)", sm: "minmax(0, 1fr) minmax(0, 1.2fr)" }, gap: 2.5 }}>
                  <TextField required type="date" label="Date de récupération" value={value.collectedOn} onChange={event => update({ collectedOn: event.target.value })}
                    error={!!fieldError("collectedOn")} helperText={fieldError("collectedOn")}
                    slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: value.returnedOn || today() } }} />
                  <TextField required label="Récupéré par" value={value.collectedBy} onChange={event => update({ collectedBy: event.target.value })}
                    placeholder="Prénom et nom" error={!!fieldError("collectedBy")} helperText={fieldError("collectedBy")}
                    slotProps={{ htmlInput: { maxLength: 200, autoComplete: "off" } }} />
                </Box>
                <TextField label="Motif (facultatif)" value={value.notes} multiline minRows={2} onChange={event => update({ notes: event.target.value })}
                  error={!!fieldError("notes")} helperText={fieldError("notes") || "Raison du retrait ou détail utile."} slotProps={{ htmlInput: { maxLength: 4000 } }} />
                <Stack component="section" aria-label="Photos de l’objet" spacing={1}>
                  <Typography variant="subtitle2">Photos de l’objet (facultatif)</Typography>
                  {record && <CollectedItemPhotosButton photos={record.photos} itemName={record.itemName} />}
                  <Typography variant="body2" color="text.secondary">
                    {action === "edit" ? "Ajoutez jusqu’à 3 photos à cette correction." : "Ajoutez jusqu’à 3 photos pour reconnaître l’objet."}
                  </Typography>
                  <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
                    <PhotoCaptureButton disabled={locked || photos.length >= 3} onCapture={file => { void addPhotos([file]); }} />
                    <Button disabled={locked || photos.length >= 3} onClick={() => gallery.current?.click()} sx={{ minHeight: 44 }}>Choisir dans la galerie</Button>
                    <input ref={gallery} hidden multiple type="file" accept="image/*" disabled={locked || photos.length >= 3}
                      onChange={event => {
                        const files = Array.from(event.currentTarget.files || []);
                        event.currentTarget.value = "";
                        void addPhotos(files);
                      }} />
                  </Stack>
                  {photoProgress && <Typography role="status" variant="body2">Préparation des photos… {photoProgress.completed} / {photoProgress.total}</Typography>}
                  {(photoError || fieldError("photosData")) && <Alert severity="error">{photoError || fieldError("photosData")}</Alert>}
                  {photos.map((src, index) => <Box key={index}>
                    <Box component="img" src={src} alt={`Photo sélectionnée ${index + 1}`} decoding="async"
                      sx={{ width: "100%", height: 160, objectFit: "contain", bgcolor: "action.hover", borderRadius: 2 }} />
                    <Button color="error" disabled={locked} onClick={() => {
                      const remaining = photos.filter((_, position) => position !== index);
                      update({ photosData: remaining.length ? remaining : undefined });
                      setPhotoError("");
                    }} sx={{ minHeight: 44 }}>Retirer la photo {index + 1}</Button>
                  </Box>)}
                </Stack>
              </>}
              {returnFields && <>
                {action === "edit" && <Typography variant="subtitle2">Restitution enregistrée</Typography>}
                <TextField required type="date" label="Date de restitution" value={value.returnedOn || ""} onChange={event => update({ returnedOn: event.target.value || null })}
                  error={!!fieldError("returnedOn")} helperText={fieldError("returnedOn")}
                  slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: value.collectedOn, max: today() } }} />
                <TextField required label="Restitué par" value={value.returnedBy} onChange={event => update({ returnedBy: event.target.value })}
                  placeholder="Prénom et nom" error={!!fieldError("returnedBy")} helperText={fieldError("returnedBy")}
                  slotProps={{ htmlInput: { maxLength: 200, autoComplete: "off" } }} />
              </>}
              {action === "restore" && <TextField required label="Annulation enregistrée par" value={value.actor} onChange={event => update({ actor: event.target.value })}
                placeholder="Prénom et nom" error={!!fieldError("actor")} helperText={fieldError("actor")}
                slotProps={{ htmlInput: { maxLength: 200, autoComplete: "off" } }} />}
              <Typography variant="caption" color="text.secondary">
                {draft.saving ? "Sauvegarde du brouillon…" : "Brouillon conservé sur cet appareil."}
                {action === "edit" ? ` Correction enregistrée avec le profil ${profile}. Les anciennes informations restent dans l’historique.` :
                  action === "create" ? (value.roomUnidentified ? " Ajoutez une description précise pour retrouver cet objet sans numéro de chambre." : " Pensez à étiqueter l’objet avec le numéro de chambre avant de le ranger.") : " Le nom de la personne qui a récupéré l’objet reste conservé."}
              </Typography>
            </Stack>
          </Box>}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ p: 2, gap: 1, flexWrap: "wrap" }}>
        <Button disabled={locked} onClick={onClose} sx={{ minHeight: 48 }}>Fermer</Button>
        <Button variant="contained" type="submit" disabled={locked || !value || !!unchanged || alreadySaved} sx={{ minHeight: 48, flex: { xs: 1, sm: "none" } }}>
          {busy ? "Enregistrement…" : submitLabels[action]}
        </Button>
      </DialogActions>
    </Box>
  </Dialog>;
}

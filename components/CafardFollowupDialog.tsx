"use client";

import { useMemo, useRef, useState } from "react";
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography, useMediaQuery, useTheme } from "@mui/material";
import { cafardCases, cafardStatusLabels, cafardTreatmentReminder, emptyCafardCase, type CafardCase, type CafardStatus } from "@/lib/cafards";
import { cafardSeedsFromIssues } from "@/lib/cafardsLegacy";
import { cafardFormDates, changeCafardStatus, hasCafardDraftIdentityMixup, reloadCafardDraft, type CafardDraft as Draft } from "@/lib/cafardDraft";
import { useAppContext } from "@/context/AppContext";
import { deviceStore } from "@/lib/deviceStore";
import { createId, displayDate, today } from "@/lib/domain";
import type { PendingEntry } from "@/lib/entryQueue";
import { workEntrySchema, type WorkEntry } from "@/lib/rooms";
import { roomObservations } from "@/lib/roomObservations";
import { useDeviceDraft } from "@/lib/useDeviceDraft";
import { useWorkEvents } from "@/lib/useWorkEvents";
import { useRoomObservations } from "@/lib/useRoomObservations";
import { validateWorkEntry } from "@/lib/work";

const statusColors = { a_verifier: "warning", signale: "error", traite: "primary", resolu: "success" } as const;

export function CafardFollowupDialog({ record, onClose, onSaved }: { record: CafardCase; onClose: () => void; onSaved: (status: CafardStatus, id: string) => void }) {
  const { actor, enqueue, events } = useWorkEvents();
  const { history } = useRoomObservations();
  const { issues, readRecoveryState } = useAppContext();
  const theme = useTheme();
  const mobile = useMediaQuery(theme.breakpoints.down("sm"));
  const freshDraft = (source = record): Draft => ({
    type: "createWorkEvent", id: createId(), kind: "cafardFollowup", targetId: record.room, room: record.room,
    expectedRevision: source.revision, expectedPreviousEventId: source.lastFollowupEventId,
    date: today(), occurredAt: new Date().toISOString(), actor: "",
    cafardStatus: source.status, ...cafardFormDates(source), notes: "",
    cafardObservationId: source.observationId ?? null,
  });
  const draft = useDeviceDraft<Draft>("draft:cafard-room:" + record.room, freshDraft,
    value => events.some(event => event.id === value.id) ? freshDraft()
      : ["Employé", "Direction"].includes(value.actor) ? { ...value, actor: "" } : value,
    ["draft:cafard:" + record.room + ":" + record.revision]);
  const value = draft.value;
  const stale = !!value && !events.some(event => event.id === value.id) &&
    (value.cafardObservationId === undefined || value.expectedPreviousEventId === undefined || !!validateWorkEntry(value, events, [], [], history));
  const currentFollowup = useMemo(() => cafardCases(history, events, cafardSeedsFromIssues(issues)).find(item => item.room === record.room) || record,
    [history, events, issues, record]);
  const canKeepAnswers = !!value && hasCafardDraftIdentityMixup(value, currentFollowup);
  const baseline = cafardFormDates(currentFollowup);
  const application = !!value && (value.newApplication === true || !!value.treatedOn &&
    (value.treatedOn !== baseline.treatedOn || value.product !== baseline.product));
  const earlyResolution = !!value?.resolvedOn && !!currentFollowup.lastDetectedOn && value.resolvedOn < currentFollowup.lastDetectedOn;
  const reminder = value ? cafardTreatmentReminder({ status: value.cafardStatus, treatedOn: value.treatedOn }) : null;
  const [confirming, setConfirming] = useState<"apply" | "discard" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [recoveryNotice, setRecoveryNotice] = useState("");
  const [validationAttempted, setValidationAttempted] = useState(false);
  const saving = useRef(false);
  const content = useRef<HTMLDivElement>(null);
  const validation = validationAttempted && value ? workEntrySchema.safeParse(value) : undefined;
  const problems = validation && !validation.success ? validation.error.issues : [];
  const fieldError = (field: string) => problems.find(problem => problem.path[0] === field)?.message;
  function update(patch: Partial<Draft>) { if (value) draft.update({ ...value, ...patch }); }
  async function reloadCurrentFollowup() {
    if (!value || saving.current) return;
    saving.current = true;
    setBusy(true);
    setError("");
    setRecoveryNotice("");
    try {
      // A queued request is immutable; correcting an unsent draft must never
      // manufacture a second operation for a save whose outcome is uncertain.
      if (await deviceStore<PendingEntry | undefined>("get", "queue:" + value.id))
        throw new Error("Cette demande est déjà dans les envois en attente. Fermez cette fiche et utilisez « Voir tous les envois » pour la vérifier.");
      const state = await readRecoveryState();
      const pending = await deviceStore<PendingEntry[]>("all");
      if (pending.some(item => item.entry.id === value.id) || state.workEvents?.some(event => event.id === value.id))
        throw new Error("Cette demande a déjà été envoyée. Fermez cette fiche et vérifiez son enregistrement dans l’historique ou les envois en attente.");
      const currentEvents = [...(state.workEvents || []), ...pending.filter(item => !item.blocked && item.entry.type === "createWorkEvent").map(item => item.entry as WorkEntry)];
      const observations = roomObservations(state.roomInspections || [], pending, today()).history;
      const current = cafardCases(observations, currentEvents, cafardSeedsFromIssues(state.issues)).find(item => item.room === record.room)
        || (record.revision === 0 ? emptyCafardCase(record.room) : undefined);
      if (!current) throw new Error("Ce suivi n’a pas pu être retrouvé. Vos observations sont conservées ; actualisez la liste avant de réessayer.");
      const preserveAnswers = hasCafardDraftIdentityMixup(value, current);
      draft.update(reloadCafardDraft(value, current, { id: createId(), date: today(), occurredAt: new Date().toISOString() }));
      setValidationAttempted(false);
      setRecoveryNotice(preserveAnswers
        ? "Votre brouillon est à jour. Vos réponses, dates et observations ont été conservées."
        : "Suivi actuel rechargé. Vos observations sont conservées. Vérifiez l’état et les dates avant d’enregistrer.");
    } catch (error) {
      setError(error instanceof Error ? error.message : "Le suivi actuel n’a pas pu être rechargé. Votre saisie est conservée.");
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  function changeStatus(status: CafardStatus) {
    if (!value || value.cafardStatus === status || stale) return;
    draft.update(changeCafardStatus(value, currentFollowup, status));
  }
  async function resetDraft() {
    if (!value || saving.current) return;
    setConfirming(null);
    saving.current = true;
    setBusy(true);
    try {
      if (await deviceStore<PendingEntry | undefined>("get", "queue:" + value.id))
        throw new Error("Cette demande est déjà en attente d’envoi. Vérifiez les envois avant de recommencer.");
      draft.update(freshDraft(currentFollowup));
      setRecoveryNotice("");
      setError("");
      setValidationAttempted(false);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Le brouillon n’a pas pu être réinitialisé.");
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  async function submit(confirmed = false) {
    if (!value || saving.current) return;
    setConfirming(null);
    setError("");
    saving.current = true;
    setBusy(true);
    try {
      // A failed local refresh may leave an accepted entry in the queue. Reuse
      // its original envelope so retrying never changes the submission hash.
      const queued = await deviceStore<PendingEntry | undefined>("get", "queue:" + value.id);
      if (queued?.blocked) throw new Error("Cette demande est à vérifier dans les envois en attente.");
      const previous = queued?.entry.type === "createWorkEvent" ? queued.entry : events.find(event => event.id === value.id);
      if (!previous && earlyResolution) throw new Error("La résolution ne peut pas précéder la dernière détection.");
      if (!previous && stale) throw new Error("Ce suivi a changé depuis l’ouverture. Fermez cette fiche puis rouvrez le suivi existant pour utiliser les dernières informations.");
      const parsed = workEntrySchema.safeParse(previous ?? { ...value, occurredAt: new Date().toISOString() });
      if (!parsed.success) {
        setValidationAttempted(true);
        content.current?.scrollTo({ top: 0 });
        return;
      }
      if (!previous && application && !confirmed) {
        setConfirming("apply");
        return;
      }
      draft.update({ ...value, actor: parsed.data.actor, occurredAt: parsed.data.occurredAt });
      await enqueue(parsed.data);
      // The entry is durable now. An accepted ID in a leftover draft is replaced
      // by a fresh draft on reopening, even if local cleanup failed.
      try { await draft.clear(); } catch { /* The queued entry remains available. */ }
      onSaved(parsed.data.cafardStatus!, parsed.data.id);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Enregistrement impossible. Votre saisie est conservée.");
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  return <Dialog open fullWidth fullScreen={mobile} maxWidth="sm" onClose={busy ? undefined : onClose} aria-labelledby="cafard-followup-title">
    <Box component="form" onSubmit={event => { event.preventDefault(); void submit(); }} sx={{ display: "flex", flexDirection: "column", minHeight: 0, height: mobile ? "100%" : undefined }}>
      <DialogTitle id="cafard-followup-title">Cafards · chambre {record.room}</DialogTitle>
      <DialogContent ref={content} dividers>
        <Stack spacing={2.5}>
          {error && <Alert severity="error">{error}</Alert>}
          {draft.error && <Alert severity="error">{draft.error}</Alert>}
          {stale && <Alert severity="warning">
            {canKeepAnswers
              ? "Ce brouillon doit être actualisé avant l’enregistrement. Votre choix, vos dates et vos observations seront conservés."
              : "Ce brouillon utilise une ancienne version du suivi. Rechargez l’état et les dates actuels avant de continuer. Vos observations seront conservées."}
            <Button color="inherit" disabled={busy} onClick={() => void reloadCurrentFollowup()} sx={{ display: "flex", mt: 1 }}>Recharger le suivi en conservant mes observations</Button>
          </Alert>}
          {!stale && recoveryNotice && <Alert severity="success">{recoveryNotice}</Alert>}
          {currentFollowup.needsReview && <Alert severity="warning">L’historique est ambigu. Vérifiez les observations et confirmez la situation sur place.</Alert>}
          {value && value.date && value.date < today() && <Alert severity="warning">
            Mise à jour datée du {displayDate(value.date)}. Vérifiez la date de la visite avant d’enregistrer.
          </Alert>}
          {earlyResolution &&
            <Alert severity="warning">Une détection est plus récente que cette résolution. Vérifiez les dates avant de clôturer.</Alert>}
          {!!problems.length && <Alert severity="error">Vérifiez les champs indiqués avant d’enregistrer.</Alert>}
          {!value ? <Typography>Chargement du brouillon…</Typography> : <Box component="fieldset" disabled={busy} sx={{ border: 0, m: 0, p: 0, minWidth: 0 }}>
            <Stack spacing={2.5}>
              <Box role="radiogroup" aria-label="État du suivi" aria-invalid={!!fieldError("cafardStatus") || undefined}>
                <Typography sx={{ fontWeight: 700, mb: 1 }}>État du suivi</Typography>
                <Box sx={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 1 }}>
                  {(Object.keys(cafardStatusLabels) as CafardStatus[]).map(status => <Button key={status} disabled={stale} role="radio" aria-checked={value.cafardStatus === status}
                    color={statusColors[status]} variant={value.cafardStatus === status ? "contained" : "outlined"} onClick={() => changeStatus(status)}
                    sx={{ minHeight: 48, px: 1, lineHeight: 1.3 }}>
                    {cafardStatusLabels[status]}
                  </Button>)}
                </Box>
              </Box>
              <TextField required label="Intervenant" value={value.actor} onChange={event => update({ actor: event.target.value })}
                error={!!fieldError("actor")} helperText={fieldError("actor") || "Votre nom ou vos initiales figureront dans l’historique."}
                slotProps={{ htmlInput: { maxLength: 200, autoComplete: "off" } }} />
              <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" } }}>
              <TextField required type="date" label="Date de la mise à jour" value={value.date} onChange={event => update({ date: event.target.value })}
                error={!!fieldError("date")} helperText={fieldError("date") || "Jour de la vérification ou de l’intervention."}
                slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: today() } }} />
              <TextField type="date" label="Date de détection" value={value.detectedOn || ""} onChange={event => update({ detectedOn: event.target.value || null })}
                error={!!fieldError("detectedOn")} helperText={fieldError("detectedOn") || "Laissez vide si la date n’est pas connue."}
                slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: value.date || today() } }} />
              </Box>
              <Stack spacing={2} sx={{ p: 1.5, border: "1px solid", borderColor: application ? "primary.main" : "divider", borderRadius: 2 }}>
                <Stack direction="row" sx={{ alignItems: "center", flexWrap: "wrap", justifyContent: "space-between", gap: 1 }}>
                  <Typography variant="subtitle2">{application ? "Application à confirmer" : "Traitement"}</Typography>
                  {application ? <Button disabled={stale} onClick={() => update({ ...baseline, cafardStatus: currentFollowup.status, newApplication: false })}>
                    Annuler l’application
                  </Button> : <Button disabled={stale} variant="outlined" onClick={() => update({
                    ...changeCafardStatus(value, currentFollowup, "traite"), newApplication: true, treatedOn: value.date, product: "",
                  })}>Nouvelle application</Button>}
                </Stack>
                {(application || value.treatedOn) && <>
                  <TextField type="date" label="Date d’application du produit" required={!!application}
                    value={value.treatedOn || ""} onChange={event => update({ treatedOn: event.target.value || null })}
                    error={!!fieldError("treatedOn")} helperText={fieldError("treatedOn") || (reminder
                      ? `Vérification prévue le ${displayDate(reminder.dueOn)} (J+7).`
                      : "Application conservée dans l’historique.")}
                    slotProps={{ inputLabel: { shrink: true }, input: { readOnly: !application },
                      htmlInput: { min: value.detectedOn || undefined, max: value.date || today() } }} />
                  <TextField label="Produit utilisé (facultatif)" value={value.product} onChange={event => update({ product: event.target.value })}
                    error={!!fieldError("product")} helperText={fieldError("product")}
                    slotProps={{ input: { readOnly: !application }, htmlInput: { maxLength: 200 } }} />
                </>}
                {!application && !value.treatedOn && <Typography variant="body2" color="text.secondary">Aucune application renseignée pour cet épisode.</Typography>}
              </Stack>
              {value.cafardStatus === "resolu" && <TextField required type="date" label="Date de résolution" value={value.resolvedOn || ""} onChange={event => update({ resolvedOn: event.target.value || null })}
                error={earlyResolution || !!fieldError("resolvedOn")} helperText={earlyResolution ? "La résolution ne peut pas précéder la dernière détection." : fieldError("resolvedOn") || "Date de la vérification confirmant l’absence de cafards."}
                slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: value.treatedOn || value.detectedOn || undefined, max: value.date || today() } }} />}
              <TextField label="Observations" multiline minRows={3} value={value.notes} onChange={event => update({ notes: event.target.value })}
                error={!!fieldError("notes")} helperText={fieldError("notes") || "Facultatif : endroit vérifié, résultat, détails de l’application…"}
                slotProps={{ htmlInput: { maxLength: 4000 } }} />
              <Typography variant="caption" color="text.secondary">
                {!draft.error && (draft.saving ? "Sauvegarde du brouillon…" : "Brouillon sur cet appareil.")} Profil {actor}.
              </Typography>
              <Button color="inherit" disabled={busy || stale} onClick={() => setConfirming("discard")}>Réinitialiser le brouillon</Button>
            </Stack>
          </Box>}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ p: 2, gap: 1 }}>
        <Button disabled={busy} onClick={onClose}>Fermer</Button>
        <Button variant="contained" type="submit" disabled={busy || !value || stale || earlyResolution} sx={{ minHeight: 48 }}>{busy ? "Enregistrement…" : "Enregistrer le suivi"}</Button>
      </DialogActions>
    </Box>
    {confirming && <Dialog open maxWidth="xs" onClose={() => setConfirming(null)} aria-labelledby="confirm-cafard">
      <DialogTitle id="confirm-cafard">{confirming === "apply" ? "Confirmer l’application" : "Réinitialiser le brouillon"}</DialogTitle>
      <DialogContent>
        {confirming === "apply" ? <Stack spacing={1}>
          <Typography sx={{ overflowWrap: "anywhere" }}>Chambre {record.room} · {value?.treatedOn && displayDate(value.treatedOn)} · {value?.actor}</Typography>
          <Typography sx={{ overflowWrap: "anywhere" }}>{value?.product || "Produit non précisé"}</Typography>
          {reminder && <Typography>Retour prévu le {displayDate(reminder.dueOn)}.</Typography>}
          <Typography>Confirmez uniquement si le produit a bien été appliqué.</Typography>
        </Stack> : "Les modifications et observations non enregistrées de cette fiche seront effacées."}
      </DialogContent>
      <DialogActions sx={{ flexWrap: "wrap" }}>
        <Button onClick={() => setConfirming(null)}>Revenir</Button>
        {confirming === "apply"
          ? <Button variant="contained" disabled={busy || stale} onClick={() => void submit(true)}>Confirmer l’application</Button>
          : <Button color="error" onClick={() => void resetDraft()}>Réinitialiser</Button>}
      </DialogActions>
    </Dialog>}
  </Dialog>;
}

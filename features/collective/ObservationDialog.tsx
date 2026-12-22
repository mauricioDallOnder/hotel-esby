"use client";

import { useId, useRef, useState } from "react";
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography, useMediaQuery, useTheme } from "@mui/material";
import VolumeUpRounded from "@mui/icons-material/VolumeUpRounded";
import ChildCareRounded from "@mui/icons-material/ChildCareRounded";
import DirectionsRunRounded from "@mui/icons-material/DirectionsRunRounded";
import RecordVoiceOverRounded from "@mui/icons-material/RecordVoiceOverRounded";
import ReportProblemRounded from "@mui/icons-material/ReportProblemRounded";
import SpeakerNotesOffRounded from "@mui/icons-material/SpeakerNotesOffRounded";
import RuleRounded from "@mui/icons-material/RuleRounded";
import BedtimeRounded from "@mui/icons-material/BedtimeRounded";
import ConstructionRounded from "@mui/icons-material/ConstructionRounded";
import CleaningServicesRounded from "@mui/icons-material/CleaningServicesRounded";
import Inventory2Rounded from "@mui/icons-material/Inventory2Rounded";
import ForumRounded from "@mui/icons-material/ForumRounded";
import WarningAmberRounded from "@mui/icons-material/WarningAmberRounded";
import TaskAltRounded from "@mui/icons-material/TaskAltRounded";
import DirectionsWalkRounded from "@mui/icons-material/DirectionsWalkRounded";
import EditNoteRounded from "@mui/icons-material/EditNoteRounded";
import {
  activeCategoryLabels, categoryLabels, fitsStay, interventionLabels, originLabels, parisNow, statusLabels,
  type Category, type CollectiveCommand, type CollectiveData, type CollectiveStatus, type CollectiveStay,
  type Intervention, type Observation, type ObservationFields,
} from "@/lib/collective";
import { createId } from "@/lib/domain";
import { dateTime, RoomField, SelectField, statuses } from "./CollectiveFields";

const icons = {
  noise: VolumeUpRounded, children: ChildCareRounded, running: DirectionsRunRounded,
  shouting: RecordVoiceOverRounded, incivility: ReportProblemRounded, disrespect: SpeakerNotesOffRounded,
  rules: RuleRounded, quiet: BedtimeRounded, damage: ConstructionRounded, cleanliness: CleaningServicesRounded,
  clutter: Inventory2Rounded, conflict: ForumRounded, aggression: WarningAmberRounded, absence: DirectionsWalkRounded,
  improvement: TaskAltRounded, other: EditNoteRounded,
};

function toggle<T extends string>(values: T[], key: T) {
  return values.includes(key) ? values.filter(k => k !== key) : [...values, key];
}

function initialValues(room: string, record?: Observation, follow?: boolean): ObservationFields {
  return {
    room: record?.room || room, occurredAt: record?.occurredAt || parisNow(), categories: record?.categories || [],
    description: follow ? "" : record?.description || "", interventions: follow ? ["none"] : record?.interventions || ["none"],
    origin: record?.origin || "direct", status: record?.status || "pending",
  };
}

type Props = Pick<CollectiveData, "stays" | "actor" | "unverified" | "vacant"> & {
  room?: string; stay?: CollectiveStay; record?: Observation; follow?: boolean;
  save: (command: CollectiveCommand) => Promise<void>; busy: boolean;
  onClose: () => void; onSaved: (message: string) => void;
};

export function ObservationDialog({ room = "", stay, stays, vacant, unverified, record, follow, actor, save, busy, onClose, onSaved }: Props) {
  const title = useId();
  const mobile = useMediaQuery(useTheme().breakpoints.down("sm"));
  const [values, setValues] = useState(() => initialValues(room, record, follow));
  const [id, setId] = useState(createId);
  const [selectedId, setSelectedId] = useState(record?.stayId || stay?.id);
  const [allTypes, setAllTypes] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const content = useRef<HTMLDivElement>(null);
  const saving = useRef(false);

  // The chosen stay is pinned when the room is entered. A refresh must never
  // reassign a draft to the next occupants, even while the dialog is open.
  const selected = stay || stays.find(s => s.id === selectedId);
  const options = (record || stay) && selected ? [...new Set(selected.segments.map(s => s.room))] : undefined;
  const { occurredAt, categories, interventions, status, description } = values;
  const choices = record?.categories.includes("improvement") ? categoryLabels : activeCategoryLabels;
  function update(patch: Partial<ObservationFields>) {
    setValues(current => ({ ...current, ...patch }));
    setError("");
    setNotice("");
  }
  function chooseRoom(value: string) {
    if (!stay && !record) setSelectedId(stays.find(s => s.rooms.includes(value))?.id);
    update({ room: value });
  }
  function chooseIntervention(key: Intervention) {
    const next = key === "none" ? [] : toggle(interventions, key).filter(k => k !== "none");
    update({ interventions: next.length ? next : ["none"] });
  }
  function checkStay() {
    if (values.room.length !== 3) return "Choisissez une chambre.";
    if (!selected || selected.id !== selectedId) {
      if (vacant.includes(values.room)) return "Cette chambre est actuellement inoccupée.";
      if (unverified.includes(values.room)) return "Vérifiez la synchronisation de cette occupation avant la saisie.";
      return "Occupation à vérifier. Recherchez la chambre dans « Vie collective » et demandez une vérification à la direction.";
    }
    if (!occurredAt || occurredAt > parisNow()) return "Vérifiez la date et l’heure des faits. La saisie dans le futur est impossible.";
    if (!fitsStay(selected, values.room, occurredAt)) return "Cette chambre et cette date ne correspondent pas au séjour sélectionné. Vérifiez le lieu et l’heure des faits.";
  }
  const problem = values.room.length === 3 && !follow ? checkStay() : undefined;
  async function submit(again = false) {
    if (busy || saving.current) return;
    const message = follow ? !description.trim() && "Décrivez le suivi effectué." :
      checkStay() || (!categories.length && "Sélectionnez au moins un type d’observation.");
    if (message || !selected || selected.id !== selectedId) {
      setError(message || "Vérifiez le séjour avant d’enregistrer.");
      content.current?.scrollTo({ top: 0 });
      return;
    }
    saving.current = true;
    setError("");
    setNotice("");
    try {
      if (!record) await save({ type: "create", id, stayId: selected.id, ...values });
      else if (follow) await save({ type: "follow", id: record.id, version: record.version, notes: description, interventions, status });
      else await save({ type: "edit", id: record.id, version: record.version, ...values });
      const confirmation = follow ? "Suivi enregistré." : record ? "Observation modifiée." : "Observation enregistrée.";
      if (again) {
        setId(createId());
        setValues(initialValues(room));
        setSelectedId(stay?.id);
        setNotice(confirmation);
        setAllTypes(false);
        content.current?.scrollTo({ top: 0 });
      } else onSaved(confirmation);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Enregistrement impossible. Veuillez réessayer.");
      content.current?.scrollTo({ top: 0 });
    } finally { saving.current = false; }
  }

  return <Dialog open fullWidth maxWidth="md" fullScreen={mobile} aria-labelledby={title}
    onClose={busy ? undefined : onClose} slotProps={{ paper: { sx: { overflowWrap: "anywhere" } } }}>
    <DialogTitle id={title} sx={{ py: 1.5 }}>{follow ? "Ajouter un suivi" : record ? "Modifier l’observation" : "Ajouter une observation"}</DialogTitle>
    <DialogContent ref={content} dividers sx={{ px: { xs: 2, sm: 3 } }}>
      <Stack spacing={2} component="fieldset" disabled={busy} sx={{ p: 0, m: 0, border: 0, minWidth: 0 }}>
        {error && <Alert severity="error">{error}</Alert>}
        {notice && <Alert severity="success" role="status">{notice}</Alert>}
        {follow ? <Box>
          <Typography sx={{ fontWeight: 700 }}>Chambre {values.room} · {dateTime(occurredAt)}</Typography>
          <Typography>{categories.map(key => categoryLabels[key]).join(" · ")}</Typography>
          <Typography variant="body2" color="text.secondary">Le suivi sera ajouté à cette observation sans en modifier la description.</Typography>
        </Box> : <>
          <Stack spacing={1}>
            <Box sx={{ display: "grid", gap: 1.5, gridTemplateColumns: { xs: "minmax(0, 1fr)", sm: "minmax(0, 1fr) minmax(0, 1.4fr)" } }}>
              <RoomField value={values.room} onChange={chooseRoom} stays={stays} options={options} />
              <TextField required label="Date et heure (Paris)" type="datetime-local" value={occurredAt}
                onChange={e => update({ occurredAt: e.target.value })} slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: parisNow() } }} />
            </Box>
            {selected && <Typography variant="body2" color="text.secondary">
              Séjour depuis le {dateTime(selected.from)}{selected.until && ` · Fin le ${dateTime(selected.until)}`}
              {options && options.length > 1 && ` · Chambres du séjour : ${options.join(", ")}`}
            </Typography>}
            {problem && problem !== error && <Alert severity="warning">{problem}</Alert>}
          </Stack>
          <Box role="group" aria-label="Type d’observation">
            <Typography sx={{ fontWeight: 700, mb: 1 }}>Type d’observation <Typography variant="caption" color="text.secondary">· Plusieurs choix possibles</Typography></Typography>
            <Box sx={{ display: "grid", gap: 0.75, gridTemplateColumns: { xs: "repeat(2, minmax(0, 1fr))", sm: "repeat(3, minmax(0, 1fr))" } }}>
              {(Object.keys(choices) as Category[]).map((key, index) => {
                const active = categories.includes(key);
                if (mobile && !allTypes && index >= 4 && !active) return null;
                const Icon = icons[key];
                return <Button key={key} startIcon={<Icon />} aria-pressed={active} variant={active ? "contained" : "outlined"}
                  sx={{ px: 1, lineHeight: 1.25, textAlign: "left", justifyContent: "flex-start", "& .MuiButton-startIcon": { mx: 0.5, mr: 1 } }}
                  onClick={() => update({ categories: toggle(categories, key) })}>{categoryLabels[key]}</Button>;
              })}
              {mobile && <Button onClick={() => setAllTypes(!allTypes)} aria-expanded={allTypes} sx={{ gridColumn: "1 / -1" }}>
                {allTypes ? "Réduire la liste" : "Afficher tous les types"}
              </Button>}
            </Box>
          </Box>
        </>}
        <Box role="group" aria-label="Intervention effectuée">
          <Typography sx={{ fontWeight: 700, mb: 1 }}>Intervention effectuée</Typography>
          <Stack direction="row" useFlexGap sx={{ gap: 0.75, flexWrap: "wrap" }}>
            {(Object.keys(interventionLabels) as Intervention[]).map(key =>
              <Button key={key} aria-pressed={interventions.includes(key)} variant={interventions.includes(key) ? "contained" : "outlined"}
                sx={{ lineHeight: 1.3, flex: "1 1 auto", px: 1.25 }} onClick={() => chooseIntervention(key)}>{interventionLabels[key]}</Button>)}
          </Stack>
        </Box>
        <Box role="group" aria-label="Statut">
          <Typography sx={{ fontWeight: 700, mb: 1 }}>Statut</Typography>
          <Stack direction="row" spacing={0.75}>
            {(Object.keys(statusLabels) as CollectiveStatus[]).map(key => {
              const { icon: Icon, color } = statuses[key];
              return <Button key={key} aria-pressed={status === key} color={color} variant={status === key ? "contained" : "outlined"}
                startIcon={<Icon />} sx={{ flex: 1, minWidth: 0, px: 0.5, lineHeight: 1.25, "& .MuiButton-startIcon": { mx: 0.5 } }}
                onClick={() => update({ status: key })}>{statusLabels[key]}</Button>;
            })}
          </Stack>
        </Box>
        {!follow && <SelectField choices={originLabels} value={values.origin} label="Origine de l’observation" onChange={origin => update({ origin })} />}
        <TextField label={follow ? "Détail du suivi" : "Description"} required={follow} multiline minRows={2}
          value={description} onChange={e => update({ description: e.target.value })} slotProps={{ htmlInput: { maxLength: 3000 } }}
          placeholder={follow ? "Décrivez l’intervention ou les faits nouveaux..." : "Décrivez les faits observés..."}
          helperText="Décrivez uniquement les faits observés, de manière précise et objective, sans jugement personnel. Ne mentionnez pas les noms des enfants." />
        <Typography variant="body2" color="text.secondary">{record && !follow ? "Modification par" : "Enregistré par"} {actor}</Typography>
      </Stack>
    </DialogContent>
    <DialogActions disableSpacing sx={{ p: 1.5, gap: 0.5, flexWrap: "wrap", pb: "max(12px, env(safe-area-inset-bottom))" }}>
      <Button color="inherit" disabled={busy} onClick={onClose}>Annuler</Button>
      {!record && <Button disabled={busy} onClick={() => void submit(true)} sx={{ flex: { xs: 1, sm: "none" }, px: 1, lineHeight: 1.25 }}>Enregistrer et ajouter une autre</Button>}
      <Button variant="contained" disabled={busy} onClick={() => void submit()} sx={{ width: { xs: record ? "auto" : "100%", sm: "auto" } }}>
        {busy ? "Enregistrement…" : follow ? "Enregistrer le suivi" : record ? "Enregistrer les modifications" : "Enregistrer l’observation"}
      </Button>
    </DialogActions>
  </Dialog>;
}

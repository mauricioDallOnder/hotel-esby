"use client";

import { useRef, useState, type FormEvent } from "react";
import {
  Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Stack,
  TextField, Typography, useMediaQuery, useTheme,
} from "@mui/material";
import CameraAltOutlined from "@mui/icons-material/CameraAltOutlined";
import { PhotoCaptureButton } from "@/components/PhotoCaptureButton";
import { useAppContext } from "@/context/AppContext";
import { createId, today } from "@/lib/domain";
import { inventoryKindLabels, inventoryLocationLabel, inventoryNotesLimit, receptionLocation, type InventoryItem, type InventoryKind } from "@/lib/inventory";
import { compressPhoto } from "@/lib/photos";
import { roomGroups } from "@/lib/rooms";

export type InventoryDialogAction = { action: "create"; item?: never } | { action: "move" | "setCommissionedOn"; item: InventoryItem };

export function InventoryDialog({ action, item, onSaved, onClose, onConflict }: InventoryDialogAction & {
  onSaved: (item: InventoryItem) => void;
  onClose: () => void;
  onConflict: () => void;
}) {
  const { request } = useAppContext();
  const mobile = useMediaQuery(useTheme().breakpoints.down("sm"));
  const [operationId] = useState(createId);
  const [kind, setKind] = useState<InventoryKind | "">("");
  const [location, setLocation] = useState(item ? "" : "reserve");
  const [actor, setActor] = useState("");
  const [notes, setNotes] = useState("");
  const [serviceDate, setServiceDate] = useState(item?.commissionedOn || "");
  const [notInService, setNotInService] = useState(false);
  const [photo, setPhoto] = useState("");
  const [preparing, setPreparing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const locked = useRef(false);
  const busy = preparing || saving;
  const editingDate = action === "setCommissionedOn";
  const commissionedOn = notInService ? null : serviceDate;
  const title = editingDate ? "Date de mise en service" : item ? "Déplacer l’équipement" : "Ajouter un équipement";

  async function selectPhoto(file: File) {
    setPreparing(true);
    setError("");
    try { setPhoto(await compressPhoto(file, true)); }
    catch (e) { setError(e instanceof Error ? e.message : "Impossible de préparer la photo."); }
    finally { setPreparing(false); }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy || locked.current) return;
    if (!item && !photo) { setError("Prenez une photo de l’équipement ou choisissez-en une dans la galerie."); return; }
    if (!actor.trim()) { setError("Indiquez votre nom."); return; }
    if (action !== "move" && commissionedOn !== null && (!commissionedOn || commissionedOn > today())) {
      setError("Indiquez une date de mise en service passée ou celle d’aujourd’hui.");
      return;
    }
    locked.current = true;
    setSaving(true);
    setError("");
    const room = location === "reserve" ? null : location;
    const placement = { actor: actor.trim(), room, ...(notes.trim() && { notes: notes.trim() }) };
    const command = editingDate
      ? { action, id: item.id, operationId, expectedVersion: item.version, actor: actor.trim(), commissionedOn }
      : item ? { ...placement, action, id: item.id, operationId, expectedVersion: item.version }
      : { ...placement, action, id: operationId, kind, photoData: photo, commissionedOn };
    try {
      const result = await request("/api/inventory", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(command),
      }) as { item: InventoryItem };
      onSaved(result.item);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Enregistrement impossible. Réessayez.");
      if (e instanceof Error && "status" in e && e.status === 409) setConflict(true);
    } finally { locked.current = false; setSaving(false); }
  }

  return <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm" fullScreen={mobile}
    aria-labelledby="inventory-dialog-title">
    <DialogTitle id="inventory-dialog-title">{title}</DialogTitle>
    <Box component="form" onSubmit={save} sx={{ display: "flex", flexDirection: "column", minHeight: 0, flex: 1 }}>
      <DialogContent dividers>
        <Stack spacing={2.5}>
          {item && <Typography>{inventoryKindLabels[item.kind]} · {item.number}<br />
            Emplacement actuel · {inventoryLocationLabel(item.room)}</Typography>}
          {!item && <TextField select required label="Type d’équipement" value={kind} disabled={busy}
            onChange={event => setKind(event.target.value as InventoryKind)} slotProps={{ select: { native: true }, inputLabel: { shrink: true } }}>
            <option value="">Choisir le type</option>
            {Object.entries(inventoryKindLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </TextField>}
          {!editingDate && <TextField select required label={item ? "Nouvel emplacement" : "Emplacement"} value={location} disabled={busy}
            onChange={event => setLocation(event.target.value)} slotProps={{ select: { native: true }, inputLabel: { shrink: true } }}>
            {item && <option value="">Choisir la destination</option>}
            <option value="reserve" disabled={!!item && item.room === null}>Réserve</option>
            <option value={receptionLocation} disabled={item?.room === receptionLocation}>Réception</option>
            {roomGroups.map(group => <optgroup key={group.label} label={group.label}>
              {group.rooms.map(room => <option key={room} value={room} disabled={room === item?.room}>Chambre {room}</option>)}
            </optgroup>)}
          </TextField>}
          {action !== "move" && <Stack spacing={0.25}>
            <TextField type="date" label="Date de mise en service" required={!notInService} disabled={busy || notInService}
              value={notInService ? "" : serviceDate} onChange={event => setServiceDate(event.target.value)}
              slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: today() } }} />
            {(!item || item.commissionedOn === undefined) && <FormControlLabel label="Pas encore mis en service"
              control={<Checkbox checked={notInService} disabled={busy} onChange={event => setNotInService(event.target.checked)} />} />}
          </Stack>}
          <TextField required label="Votre nom" value={actor} disabled={busy} onChange={event => setActor(event.target.value)}
            slotProps={{ htmlInput: { maxLength: 120, autoComplete: "off" } }} />
          {!editingDate && <TextField multiline minRows={2} label="Observations (facultatif)" value={notes} disabled={busy}
            onChange={event => setNotes(event.target.value)} slotProps={{ htmlInput: { maxLength: inventoryNotesLimit } }} />}
          {!item && <Stack spacing={1}>
            <Typography variant="subtitle2">Photo de l’équipement *</Typography>
            {photo && <Box component="img" src={photo} alt="Aperçu de la photo de l’équipement"
              sx={{ width: "100%", height: 150, objectFit: "contain", bgcolor: "action.hover", borderRadius: 2 }} />}
            {preparing && <Typography role="status">Préparation de la photo…</Typography>}
            <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
              <PhotoCaptureButton disabled={busy} onCapture={selectPhoto} startIcon={<CameraAltOutlined />} />
              <Button component="label" disabled={busy} variant="text">Choisir dans la galerie
                <input hidden disabled={busy} type="file" accept="image/*" onChange={event => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = "";
                  if (file) void selectPhoto(file);
                }} />
              </Button>
            </Stack>
          </Stack>}
          {error && <Alert severity="error" action={conflict && <Button onClick={onConflict} color="inherit">Actualiser</Button>}>{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ flexWrap: "wrap", p: 2 }}>
        <Button onClick={onClose} disabled={busy}>Annuler</Button>
        <Button type="submit" variant="contained" disabled={busy || conflict || (editingDate && commissionedOn === item.commissionedOn)}>
          {saving ? "Enregistrement…" : editingDate ? "Enregistrer la date" : item ? "Confirmer le déplacement" : "Enregistrer l’équipement"}
        </Button>
      </DialogActions>
    </Box>
  </Dialog>;
}

"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Alert, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Stack, TextField, Typography } from "@mui/material";
import ManageHistoryOutlined from "@mui/icons-material/ManageHistoryOutlined";
import type { CollectiveCommand, CollectiveData, CollectiveReview, CollectiveStay } from "@/lib/collective";
import { registerRequest } from "@/lib/useCollective";
import { rooms } from "@/lib/rooms";
import { CollectiveDetail } from "@/features/collective/CollectiveView";
import { dateTime } from "@/features/collective/CollectiveFields";

function period(stay: CollectiveStay) {
  return `Du ${dateTime(stay.from)} au ${dateTime(stay.until!)} · Ch. ${[...new Set(stay.segments.map(s => s.room))].join(", ")}`;
}

export default function CollectiveVerification({room, refresh, shortcut}: {
  room: string; refresh: () => Promise<void>;
  shortcut?: { stayId: string; observationId?: string; close: () => void };
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [review, setReview] = useState<CollectiveReview>();
  const [archive, setArchive] = useState<CollectiveData>();
  const [source, setSource] = useState("");
  const [choices, setChoices] = useState<CollectiveStay[]>([]);
  const [previousId, setPreviousId] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(!!shortcut);
  const current = review?.candidate;
  const prior = archive?.stays[0];
  const directId = shortcut?.stayId;
  const blockClose = busy && (!shortcut || !!archive);

  // The overview index has no free text. Authorise and load only the selected stay.
  useEffect(() => {
    if (!directId) return;
    let active = true;
    registerRequest<CollectiveData>({type:"archive", stayId:directId}).then(result => {
      const stay = result.stays[0];
      if (!result.direction || result.stays.length !== 1 || stay.id !== directId || stay.rooms.length ||
          !stay.segments.some(segment => segment.room === room)) throw new Error("Cette archive n’est plus disponible.");
      if (active) setArchive(result);
    }).catch(e => { if (active) setError(e.message); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [directId, room]);

  function close() {
    if (shortcut) shortcut.close();
    else { setOpen(false); setArchive(undefined); }
  }

  async function run(action:()=>Promise<void>) {
    setBusy(true);
    setError("");
    try { await action(); } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  function show() {
    setReview(undefined); setArchive(undefined); setSource(""); setChoices([]);
    setConfirmed(false); setPreviousId(""); setOpen(true);
    void run(async () => setReview(await registerRequest<CollectiveReview>({type:"review", room})));
  }
  async function verify() {
    if (!current || !confirmed) return;
    await registerRequest({type:"verify", room, id:current.id, previousId:previousId || undefined, expectedLink:current.previousId});
    setOpen(false);
    await refresh();
  }
  async function save(command: CollectiveCommand) {
    setBusy(true);
    try {
      const updated = await registerRequest<CollectiveData>(command);
      if (updated.stays.length !== 1 || updated.stays[0].id !== prior?.id || updated.stays[0].rooms.length) {
        setArchive(undefined);
        await refresh();
        throw new Error("Occupation modifiée. Vérifiez la fiche.");
      }
      setArchive(updated);
      void refresh();
    } finally { setBusy(false); }
  }
  return <>
    {!shortcut && <Button startIcon={<ManageHistoryOutlined />} sx={{alignSelf:"flex-start"}} onClick={show}>
      Vérifier l’occupation et consulter les archives
    </Button>}
    <Dialog open={open || !!shortcut} maxWidth={archive || shortcut ? "md" : "sm"} fullWidth onClose={blockClose ? undefined : close}
      aria-labelledby="register-review" sx={{"& .MuiDialog-paper":{m:{xs:1,sm:4},width:"100%"}}}>
      <DialogTitle id="register-review">{archive || shortcut ? "Archive" : "Vérifier l’occupation"} · Chambre {room}</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2} sx={{overflowWrap:"anywhere"}}>
          {error && <Alert severity="error">{error}</Alert>}
          {busy && <Typography role="status">Vérification en cours…</Typography>}
          {archive && prior ? <>
            <Alert severity="info">Séjour terminé · {period(prior)}</Alert>
            <CollectiveDetail room={room} stay={prior} observations={archive.observations} actor={archive.actor} direction busy={busy} save={save}
              historyFirst={!!shortcut} focusId={shortcut?.observationId} />
          </> : review && <>
            {!current ? <>
              <Typography>Vérifiez la fiche de séjours ou renseignez l’occupation avant toute saisie.</Typography>
              <Button component={Link} href={`/occupation?chambre=${room}`}>Ouvrir l’occupation de la chambre</Button>
            </> : <>
              <Typography>Occupation enregistrée depuis le {dateTime(current.from)}.</Typography>
              {current.confirmed && !current.previousId && <>
                <Typography variant="subtitle1">Changement de chambre</Typography>
                <Typography variant="body2">Après avoir clôturé l’occupation précédente, vérifiez dans le registre de l’hôtel qu’il s’agit du même ménage.</Typography>
                <TextField select label="Ancienne chambre" value={source}
                  slotProps={{select:{native:true},inputLabel:{shrink:true}}} disabled={busy}
                  onChange={event => {
                    const value = event.target.value;
                    setSource(value); setChoices([]); setConfirmed(false); setPreviousId("");
                    if (value) void run(async () => {
                      const {archives} = await registerRequest<CollectiveReview>({type:"review",room:value});
                      setChoices(archives.filter(a => a.until && a.until <= current.from && a.from < current.from));
                    });
                  }}>
                  <option value="">Choisir une chambre</option>
                  {rooms.map(n => <option value={n} key={n}>{n}</option>)}
                </TextField>
                {source && !choices.length && !busy && <Typography>Aucun séjour antérieur compatible.</Typography>}
                {!!choices.length && <TextField select label="Occupation précédente" value={previousId} disabled={busy}
                  slotProps={{select:{native:true},inputLabel:{shrink:true}}}
                  onChange={e => { setPreviousId(e.target.value); setConfirmed(false); }}>
                  <option value="">Choisir le séjour vérifié</option>
                  {choices.map(a => <option key={a.id} value={a.id}>{period(a)}</option>)}
                </TextField>}
              </>}
              {(!current.confirmed || current.previousId || previousId) && <>
                <FormControlLabel control={<Checkbox checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />}
                  label={!current.confirmed ? "J’ai vérifié la chambre et le début de cette occupation sur le registre de l’hôtel." :
                    current.previousId ? "J’ai vérifié que ces deux séjours doivent être séparés." :
                      "J’ai vérifié qu’il s’agit de la même famille. Son historique suivra ce changement de chambre."} />
                <Button variant="contained" disabled={busy || !confirmed} onClick={() => void run(verify)}>
                  {!current.confirmed ? "Confirmer l’occupation" : current.previousId ? "Dissocier les séjours" : "Confirmer le transfert"}
                </Button>
              </>}
            </>}
            <Typography variant="subtitle1">Archives de la chambre · Direction</Typography>
            {!review.archives.length && <Typography variant="body2">Aucun séjour archivé.</Typography>}
            {review.archives.map(a => <Button key={a.id} variant="outlined" disabled={busy} onClick={() => void run(async () =>
              setArchive(await registerRequest<CollectiveData>({type:"archive",stayId:a.id})))}>{period(a)}</Button>)}
          </>}
        </Stack>
      </DialogContent>
      <DialogActions>
        {archive && !shortcut && <Button disabled={busy} onClick={() => setArchive(undefined)}>Retour</Button>}
        <Button disabled={blockClose} onClick={close}>Fermer</Button>
      </DialogActions>
    </Dialog>
  </>;
}

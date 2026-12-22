"use client";
import { useMemo, useState } from "react";
import { Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Paper, Stack, TextField, Typography, useMediaQuery, useTheme } from "@mui/material";
import CheckCircleRounded from "@mui/icons-material/CheckCircleRounded";
import CancelRounded from "@mui/icons-material/CancelRounded";
import HelpOutlineRounded from "@mui/icons-material/HelpOutlineRounded";
import { IssuePhoto } from "./IssuePhoto";
import RoomCollectiveSection from "./RoomCollectiveSection";
import { displayDate, issuePhotoIds, statuses, type Issue } from "@/lib/domain";
import { applianceCleaningLabels, carpetLabels, cleaningText, conditionLabels, isSafetyEquipment, microwaveFunctionCheck, roomCheckResultLabel, roomChecks, roomFindings, roomProblems, roomRecordTime, roomVisitChanges, type RoomEntry, type RoomInspection } from "@/lib/rooms";
import { inspectionFindingItem, openRoomIssues } from "@/lib/roomIssueMatching";
import { issueFindingStatus } from "@/lib/issueFindings";
import { hasPendingRoomProblem } from "@/lib/issueCategory";
import { completeRoomInspection } from "@/lib/roomRotation";
import { useEntries } from "@/context/EntriesContext";

type Record = RoomEntry | RoomInspection;
function visitSummary(record: Record) {
  const saved = "updatedAt" in record;
  const links = (saved && record.issueAssociations) || record.issueLinks || [];
  const resolved = links.filter(link => link.outcome === "resolved").length;
  const pending = new Set(links.filter(link => link.outcome !== "resolved").map(link => link.key));
  if (!saved) for (const item of roomFindings(record)) pending.add(item.key);
  return [
    pending.size && `${pending.size} à suivre`,
    resolved && `${resolved} résolution(s)`,
  ].filter(Boolean).join(" · ");
}
function Result({ label, text, status }: { label: string; text: string; status: "ok" | "bad" | "neutral" }) {
  const Icon = status === "ok" ? CheckCircleRounded : status === "bad" ? CancelRounded : HelpOutlineRounded;
  return <Stack direction="row" spacing={1} sx={{ alignItems: "flex-start" }} data-result={status}>
    <Icon aria-hidden color={status === "ok" ? "success" : status === "bad" ? "error" : "disabled"} />
    <Typography sx={{ minWidth: 0 }}>{label} : <strong>{text}</strong></Typography>
  </Stack>;
}
function dateLabel(record: Record) {
  const time = roomRecordTime(record);
  return `${displayDate(record.date)}${Number.isFinite(Date.parse(time)) ? ` · ${timeFormat.format(new Date(time))}` : ""}`;
}
const timeFormat = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" });
export function RoomHistoryDialog({ room, history, issues = [], onClose }: { room?: string; history: Record[]; issues?: Issue[]; onClose: () => void }) {
  const { pending, reviewPending } = useEntries();
  const blockedIds = useMemo(() => new Set(pending.filter(item => item.blocked).map(item => item.entry.id)), [pending]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [photos, setPhotos] = useState(false);
  const [limit, setLimit] = useState(30);
  const mobile = useMediaQuery(useTheme().breakpoints.down("sm"));
  const records = useMemo(() => [...new Map(history.filter(r => !room || r.room === room).map(r => [r.id, r])).values()]
    .sort((a, b) => b.date.localeCompare(a.date) || roomRecordTime(b).localeCompare(roomRecordTime(a)) || a.id.localeCompare(b.id)), [history, room]);
  const record = records.find(r => r.id === selectedId);
  const previous = record ? records.slice(records.indexOf(record) + 1).find(r => r.room === record.room) : undefined;
  const visible = records.filter(r => (!start || r.date >= start) && (!end || r.date <= end) &&
    `${r.room} ${r.actor} ${r.notes} ${roomProblems(r).join(" ")} ${"issueAssociations" in r ? (r.issueAssociations || []).map(item => item.label).join(" ") : ""}`.toLocaleLowerCase("fr").includes(query.toLocaleLowerCase("fr")) &&
    (filter === "all" || (filter === "problems" ? roomProblems(r).length > 0 || !!r.issueLinks?.length : filter === "blocked" ? blockedIds.has(r.id) : !("updatedAt" in r) && !blockedIds.has(r.id))));
  const syncLabel = (record: Record) => blockedIds.has(record.id) ? "À vérifier · envoi suspendu" : "updatedAt" in record ? "Enregistré sur le serveur" : "En attente d’envoi";
  const open = room ? openRoomIssues(issues, room).filter(hasPendingRoomProblem) : [];
  const saved = record && "updatedAt" in record ? record : undefined;
  const associations = saved?.issueAssociations || [];
  const linked = saved ? issues.filter(issue => associations.some(link => link.issueId === issue.id) ||
    saved.relatedIssueIds?.includes(issue.id) || (saved.createdIssue && issue.id === saved.id)) : [];
  const visitChecks = record?.inventoryEquipment?.microwave ? [...roomChecks, microwaveFunctionCheck] : roomChecks;
  const changes = record && previous ? roomVisitChanges(previous, record) : [];
  return <Dialog open fullWidth fullScreen={mobile} maxWidth="md" onClose={onClose} aria-labelledby="room-history-title" slotProps={{ paper: { sx: { overflowWrap: "anywhere" } } }}>
    <DialogTitle id="room-history-title">{room ? `Historique · chambre ${room}` : "Historique des contrôles"}</DialogTitle>
    <DialogContent dividers>
      {!record ? <Stack spacing={2}>
        {room && <RoomCollectiveSection room={room} />}
        <Stack direction="row" useFlexGap sx={{ flexWrap: "wrap", gap: 1 }}><Chip label={`${records.length} contrôle(s)`} />{room && <Chip label={`${open.length} anomalie(s) ouverte(s)`} color={open.length ? "warning" : "default"} />}</Stack>
        {open.length > 0 && <details><summary style={{ cursor: "pointer" }}>Anomalies à suivre actuellement</summary><Stack spacing={1} sx={{ mt: 1 }}>{open.map(i => <Alert severity="warning" key={i.id}><strong>{i.title}</strong> · {statuses[i.status]}<Typography variant="body2">{i.description}</Typography></Alert>)}</Stack></details>}
        <TextField label="Rechercher dans l’historique" placeholder="Chambre, inspecteur, observation…" value={query} onChange={e => { setQuery(e.target.value); setLimit(30); }} />
        <Stack direction="row" spacing={1}><TextField fullWidth label="Du" type="date" value={start} onChange={e => { setStart(e.target.value); setLimit(30); }} slotProps={{ inputLabel: { shrink: true } }} /><TextField fullWidth label="Au" type="date" value={end} onChange={e => { setEnd(e.target.value); setLimit(30); }} slotProps={{ inputLabel: { shrink: true } }} /></Stack>
        <Stack direction="row" useFlexGap sx={{ flexWrap: "wrap", gap: 1 }}>{[["all", "Tous"], ["problems", "Avec constats"], ["pending", "En attente d’envoi"], ["blocked", "À vérifier"]].map(([key, label]) => <Chip key={key} label={label} onClick={() => { setFilter(key); setLimit(30); }} aria-pressed={filter === key} color={filter === key ? "primary" : "default"} />)}</Stack>
        <Typography variant="caption" color="text.secondary" role="status">{Math.min(limit, visible.length)} sur {visible.length} contrôle(s) affiché(s)</Typography>
        {!visible.length && <Typography>Aucun contrôle ne correspond à cette recherche.</Typography>}
        {visible.slice(0, limit).map(r => {
          const problems = roomProblems(r), partial = !completeRoomInspection(r), summary = visitSummary(r);
          return <Paper key={r.id} variant="outlined" sx={{ borderLeft: "4px solid", borderLeftColor: problems.length ? "warning.main" : partial ? "grey.400" : "success.main" }}>
            <Button onClick={() => { setSelectedId(r.id); setShowAll(false); setPhotos(false); }} sx={{ display: "block", width: "100%", textAlign: "left", p: 2, color: "text.primary" }}>
              <Typography component="span" sx={{ fontWeight: 800, display: "block" }}>{!room ? `Ch. ${r.room} · ` : ""}{dateLabel(r)}</Typography>
              <Typography component="span" variant="body2" sx={{ display: "block" }}>{r.actor} · {conditionLabels[r.condition]} · {r.occupied === false ? "Libre" : r.occupied === true ? "Occupée" : "Occupation inconnue"}</Typography>
              {summary && <Typography component="span" variant="body2" sx={{ display: "block", fontWeight: 700, mt: 1 }}>Suivi technique {"updatedAt" in r ? "lors de la visite" : "à confirmer"} · {summary}</Typography>}
              {(problems.length > 0 || partial || !summary) && <Typography component="span" variant="body2" sx={{ display: "block", mt: 1 }}>{problems.length ? `${problems.length} constat(s) · ${problems.slice(0, 2).join(" · ")}` : partial ? "Contrôle partiel" : "Aucun problème signalé"}</Typography>}
              {r.notes && <Typography component="span" variant="body2" color="text.secondary" sx={{ overflow: "hidden", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", mt: 0.5 }}>{r.notes}</Typography>}
              <Typography component="span" variant="caption" color={blockedIds.has(r.id) ? "error.main" : "updatedAt" in r ? "text.secondary" : "warning.main"} sx={{ display: "block", mt: 1 }}>{syncLabel(r)} · {"photoIds" in r ? issuePhotoIds(r).length : r.photosData.length} photo(s)</Typography>
            </Button>
          </Paper>;
        })}
        {visible.length > limit && <Button onClick={() => setLimit(value => value + 30)}>Afficher 30 contrôles de plus</Button>}
      </Stack> : <Stack key={record.id} spacing={2}>
        <Typography variant="h6">Chambre {record.room} · {dateLabel(record)}</Typography>
        <Typography>Inspecteur : {record.actor}</Typography>
        <Chip sx={{ alignSelf: "flex-start" }} label={syncLabel(record)} color={blockedIds.has(record.id) ? "error" : "updatedAt" in record ? "success" : "warning"} variant="outlined" />
        {blockedIds.has(record.id) && <Alert severity="warning" action={<Button color="inherit" onClick={() => { reviewPending(record.id); onClose(); }}>Vérifier l’envoi</Button>}>Ce contrôle reste conservé sur cet appareil. Son envoi attend votre vérification.</Alert>}
        <Result label="Chambre occupée" text={record.occupied === true ? "Oui" : record.occupied === false ? "Non" : "Non renseignée"} status="neutral" />
        <Result label="État général" text={conditionLabels[record.condition]} status={record.condition === "bon" ? "ok" : "bad"} />
        <Result label="Ménage" text={cleaningText(record)} status={record.occupied === true || !record.cleaning ? "neutral" : record.cleaning === "faite" ? "ok" : "bad"} />
        {previous && <Alert severity="info" icon={false}>
          <Typography variant="subtitle2">Évolution depuis la visite du {dateLabel(previous)} · {changes.length} changement(s)</Typography>
          {changes.length ? <Box component="ul" sx={{ my: 0.5, pl: 2 }}>{changes.map(change => <li key={change}>{change}</li>)}</Box>
            : <Typography variant="body2">Mêmes réponses aux points de contrôle.</Typography>}
        </Alert>}
        <Typography variant="h6">Constats lors de cette visite</Typography>
        {roomProblems(record).length ? roomProblems(record).map((p, i) => <Alert severity="warning" key={i}>{p}</Alert>) :
          <Typography>{visitSummary(record) ? "Aucun nouveau problème signalé." : "Aucun problème signalé."}</Typography>}
        {!saved && visitSummary(record) && <Alert severity="warning">
          Actions à confirmer lors de la synchronisation · {visitSummary(record)}
          {record.issueLinks?.map(link => <Typography key={link.key} variant="body2">
            {[issues.find(issue => issue.id === link.issueId)?.title || roomChecks.find(check => check.key === link.key)?.label, link.outcome === "resolved" ? "Résolution demandée" : "Toujours présent", link.note].filter(Boolean).join(" · ")}
          </Typography>)}
        </Alert>}
        {"issueAssociations" in record && !!record.issueAssociations?.length && <Box>
          <Typography variant="subtitle2">Anomalies lors du contrôle</Typography>
          {record.issueAssociations.map(link => <Typography key={link.key} variant="body2">
            {[link.label, inspectionFindingItem(record, link.key)?.number, link.source === "created" ? "Signalé" : link.outcome === "resolved" ? "Résolu lors du contrôle" : "Toujours présent"].filter(Boolean).join(" · ")}
            {record.issueLinks?.find(item => item.key === link.key)?.note && <> · {record.issueLinks.find(item => item.key === link.key)?.note}</>}
          </Typography>)}
        </Box>}
        {linked.length > 0 && <Box><Typography variant="subtitle2">Anomalies associées · statut actuel</Typography>
          {linked.map(issue => {
            const links = associations.filter(link => link.issueId === issue.id);
            const created = links.length ? links.some(link => link.source === "created") : issue.id === record.id;
            const findings = issue.roomFindings?.filter(finding => links.some(link => link.findingKey === finding.key));
            return <Box key={issue.id} sx={{ mt: 1 }}>
              <Typography variant="body2">{issue.title} · {statuses[issue.status]}{created ? "" : " · déjà signalée, non dupliquée"}</Typography>
              {(issue.roomFindings?.length || 0) > 1 && findings?.map(finding => <Typography key={finding.key} variant="body2" sx={{ pl: 2 }}>
                {finding.label} · {statuses[issueFindingStatus(issue, finding)]}
              </Typography>)}
            </Box>;
          })}
        </Box>}
        <Button variant="outlined" onClick={() => setShowAll(!showAll)} aria-expanded={showAll}>{showAll ? "Masquer les points de contrôle" : "Afficher tous les points de contrôle"}</Button>
        {showAll && <Stack spacing={1.5}>
          <Result label="Cafards / nuisibles" text={record.bugs === "oui" ? "Détectés" : record.bugs === "non" ? "Aucun" : "Non vérifié"} status={record.bugs === "non" ? "ok" : record.bugs === "oui" ? "bad" : "neutral"} />
          {visitChecks.map(check => {
            const result = record.checks.find(c => c.key === check.key)?.result;
            const item = inspectionFindingItem(record, check.key);
            const answer = result ? roomCheckResultLabel(check.key, result) : check.key === microwaveFunctionCheck.key ? "Non vérifié" : "Non renseigné (ancien contrôle)";
            return <Result key={check.key} label={item ? `${check.label} · ${item.number}` : check.label} text={answer} status={result === "ok" ? "ok" : result === "probleme" || (result === "absent" && isSafetyEquipment(check.key)) ? "bad" : "neutral"} />;
          })}
          <Result label="Moquette" text={carpetLabels[record.carpet]} status={record.carpet === "ok" ? "ok" : "bad"} />
          {record.carpetNotes && <Typography>{record.carpetNotes}</Typography>}
          <Result label="Micro-ondes" text={record.microwave === "oui" ? "Présent" : record.microwave === "non" ? "Absent" : "Non vérifié"} status="neutral" />
          {record.microwave === "oui" && <Result label="Propreté du micro-ondes" text={record.microwaveCleaning ? applianceCleaningLabels[record.microwaveCleaning] : "Non renseignée"} status={record.microwaveCleaning === "propre" ? "ok" : record.microwaveCleaning === "sale" ? "bad" : "neutral"} />}
          {record.checks.some(c => c.key === "fridge" && ["ok", "probleme"].includes(c.result)) && <Result label="Propreté du minibar" text={record.fridgeCleaning ? applianceCleaningLabels[record.fridgeCleaning] : "Non renseignée"} status={record.fridgeCleaning === "propre" ? "ok" : record.fridgeCleaning === "sale" ? "bad" : "neutral"} />}
        </Stack>}
        <Typography variant="h6">Observations</Typography><Typography sx={{ whiteSpace: "pre-wrap" }}>{record.notes || "Aucune observation"}</Typography>
        <Button variant="outlined" onClick={() => setPhotos(!photos)} aria-expanded={photos}>{photos ? "Masquer les photos" : "Afficher les photos"}</Button>
        {photos && ("photoIds" in record ? (issuePhotoIds(record).length ? issuePhotoIds(record).map((_, index) => <IssuePhoto key={`${record.id}:${index}`} issueId={record.id} index={index} photoCount={issuePhotoIds(record).length} collection="roomInspections" alt={`Chambre ${record.room} · photo ${index + 1}`} />) : <Typography>Aucune photo</Typography>) : (record.photosData.length ? record.photosData.map((src, index) => <Box component="img" key={`${record.id}:${index}`} src={src} alt={`Photo ${index + 1}`} sx={{ width: "100%", objectFit: "contain" }} />) : <Typography>Aucune photo</Typography>))}
      </Stack>}
    </DialogContent>
    <DialogActions>{record && <Button onClick={() => setSelectedId(null)}>← Retour à l’historique</Button>}<Button onClick={onClose}>Fermer</Button></DialogActions>
  </Dialog>;
}

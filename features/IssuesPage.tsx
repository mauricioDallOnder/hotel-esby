"use client";
import { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { Alert, Box, Button, Chip, Collapse, MenuItem, Paper, Stack, TextField, Typography } from "@mui/material";
import Add from "@mui/icons-material/Add";
import { useAppContext } from "@/context/AppContext";
import { categories, displayDate, issueResponsible, priorities, statuses, today, type Issue } from "@/lib/domain";
import { indexReportPhotos, type ReportPhoto } from "@/lib/reportPhotos";
import { defaultIssueFilters, issueAge, issueView, lastIntervention, type IssueFilters } from "@/lib/issueView";
import { findingKind, issueKindLabels } from "@/lib/issueCategory";
import { ConnectionBar, EmptyState, IssueBadges, PageTitle } from "@/components/HotelUI";
import { IssueDialog } from "@/components/IssueDialog";
import { InventoryItemLink } from "@/components/InventoryItemLink";
import { IssuePhoto } from "@/components/IssuePhoto";
import { deviceStore } from "@/lib/deviceStore";
import { type ActiveIssueDraft, type IssueDraft } from "@/lib/issueDraft";
import { aggregateFindingStatus, findingDetailsText, issueFindingProgress, issueFindingStatus } from "@/lib/issueFindings";

const CafardsPage = dynamic(() => import("@/features/CafardsPage"), {
  loading: () => <Typography role="status">Chargement du suivi des cafards…</Typography>,
});

function IssueCard({ issue: original, kind, onOpen, direction, photos }: { issue: Issue; kind: IssueFilters["kind"]; onOpen: () => void; direction: boolean; photos: ReportPhoto[] }) {
  const [photosOpen, setPhotosOpen] = useState(false);
  const findings = original.roomFindingsActive !== false ? original.roomFindings : undefined;
  const matching = findings?.filter(finding => findingKind(finding) === kind);
  // A mixed inspection has one shared history. Only its card is scoped to this page.
  let issue = original;
  if (matching?.length && matching.length !== findings?.length) {
    const states = matching.map(finding => ({ status: issueFindingStatus(original, finding) }));
    issue = { ...original, roomFindings: matching, title: matching.map(finding => finding.label).join(" · "),
      description: findingDetailsText(matching), status: aggregateFindingStatus(states, original.status) };
  }
  const last = lastIntervention(issue), age = issueAge(issue, today()), responsible = issueResponsible(issue);
  const progress = issueFindingProgress(issue);
  return <Paper component="article" aria-label={`${issue.location} · ${issue.title}`} variant="outlined" sx={{ p: 2, minWidth: 0, borderLeft: "4px solid", borderLeftColor: issue.status === "resolu" ? "success.main" : issue.priority === "critique" ? "error.main" : issue.priority === "haute" ? "warning.main" : "divider" }}>
    <Stack spacing={1.5}>
      <Stack direction="row" useFlexGap sx={{ justifyContent: "space-between", flexWrap: "wrap", gap: 1 }}>
        <IssueBadges issue={issue} />
        {issue.status !== "resolu" && <Chip size="small" variant="outlined" color={age >= 7 ? "warning" : "default"} label={age === 0 ? "Signalée aujourd’hui" : `Signalée il y a ${age} j`} />}
      </Stack>
      <Box>
        <Typography color="primary" variant="subtitle2" sx={{ fontWeight: 800, overflowWrap: "anywhere" }}>{issue.location}</Typography>
        <Typography variant="h6" sx={{ lineHeight: 1.3, overflowWrap: "anywhere" }}>{issue.title}</Typography>
        <Typography variant="caption" color="text.secondary">{issue.category} · Signalée le {displayDate(issue.date)}</Typography>
        {issue.roomFindingsActive !== false && issue.roomFindings?.filter(finding => finding.inventoryItem).map(finding =>
          <Typography variant="body2" key={finding.key}>{finding.label}<InventoryItemLink item={finding.inventoryItem} /></Typography>)}
      </Box>
      <Typography variant="body2" sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{issue.description}</Typography>
      {progress.total > 1 && <Typography variant="body2" sx={{ fontWeight: 700 }}>{progress.pending} / {progress.total} problème(s) restant(s) · {progress.resolved} résolu(s)</Typography>}
      {kind !== "all" && issue.roomFindingsActive !== false && progress.total > 1 &&
        issue.roomFindings?.filter(finding => findingKind(finding) === kind).map(finding =>
          <Typography key={finding.key} variant="body2">{finding.label} · {statuses[issueFindingStatus(issue, finding)]}</Typography>)}
      <Box sx={{ bgcolor: "action.hover", borderRadius: 1.5, p: 1.25 }}>
        <Typography variant="body2" sx={{ fontWeight: 600 }}>{responsible ? `Responsable : ${responsible}` : "Responsable non renseigné"}</Typography>
        <Typography variant="caption" color="text.secondary">{last ? `Dernier suivi · ${new Date(last.at).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })} · ${last.actor}` : "Aucune intervention enregistrée"}</Typography>
        {last && <Typography variant="body2" sx={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden", overflowWrap: "anywhere" }}>{last.note}</Typography>}
      </Box>
      <Stack direction="row" useFlexGap sx={{ justifyContent: "space-between", flexWrap: "wrap", gap: 1 }}>
        {photos.length > 0 && <Button size="small" onClick={() => setPhotosOpen(!photosOpen)} aria-expanded={photosOpen}>{photosOpen ? "Masquer les photos" : `Voir les photos (${photos.length})`}</Button>}
        <Button variant="outlined" onClick={onOpen} sx={{ ml: "auto", minHeight: 44 }}>{direction ? "Ouvrir le suivi" : "Consulter"}</Button>
      </Stack>
      <Collapse in={photosOpen} unmountOnExit><Stack spacing={1}>{photos.map((photo, index) => <IssuePhoto key={photo.photoId}
        issueId={photo.sourceId} collection={photo.collection} index={photo.index}
        photoCount={photos.filter(item => item.sourceId === photo.sourceId && item.collection === photo.collection).length}
        alt={`${issue.title} · photo ${index + 1}`} />)}</Stack></Collapse>
    </Stack>
  </Paper>;
}

export default function IssuesPage({ roomCondition = false }: { roomCondition?: boolean }) {
  const { issues, role, roomInspections } = useAppContext();
  const day = today();
  const photosFor = useMemo(() => indexReportPhotos({ roomInspections }, day), [roomInspections, day]);
  const initialFilters: IssueFilters = { ...defaultIssueFilters, kind: roomCondition ? "room_clutter" : "technical" };
  const [filters, setFilters] = useState<IssueFilters>(initialFilters);
  const [advanced, setAdvanced] = useState(false);
  const [limit, setLimit] = useState(24);
  const [dialog, setDialog] = useState<{ issue?: Issue; draft?: ActiveIssueDraft } | null>(null);
  const [message, setMessage] = useState("");
  const [activeDraft, setActiveDraft] = useState<ActiveIssueDraft | null>(null);
  const [unlistedDrafts, setUnlistedDrafts] = useState<(ActiveIssueDraft & { label: string })[]>([]);
  useEffect(() => {
    let active = true;
    const read = async () => {
      try {
        const pointer = await deviceStore<ActiveIssueDraft | undefined>("get", "active-issue-draft");
        const draft = pointer && await deviceStore<IssueDraft | undefined>("get", pointer.key);
        if (active) setActiveDraft(pointer && draft ? pointer : null);
        if (role === "direction" && active) {
          // A newer draft can take over the active pointer. Find orphaned interventions by key
          // while avoiding reads of the photos from every saved issue form.
          const prefix = "draft:issue:";
          const keys = await deviceStore<string[]>("keys", prefix);
          const currentIds = new Set(issues.map(issue => issue.id));
          const missing = keys.filter(key => key !== pointer?.key && !key.startsWith(prefix + "new") && !currentIds.has(key.slice(prefix.length)));
          const drafts = await Promise.all(missing.map(async key => {
            const value = await deviceStore<IssueDraft | undefined>("get", key);
            return value?.expectedVersion && key === prefix + value.id
              ? [{ key, issueId: value.id, label: value.fields.location + " · " + value.fields.title }] : [];
          }));
          if (active) setUnlistedDrafts(drafts.flat());
        }
      } catch { /* Opening the form still reports any local storage problem. */ }
    };
    void read();
    window.addEventListener("issue-draft-change", read);
    return () => { active = false; window.removeEventListener("issue-draft-change", read); };
  }, [dialog, issues, role]);
  function openDialog(value: Issue | "new") { setDialog(value === "new" ? {} : { issue: value }); }
  function resumeDraft(draft: ActiveIssueDraft) {
    const record = draft.issueId ? issues.find(issue => issue.id === draft.issueId) : undefined;
    setDialog({ issue: record, draft });
  }
  function change(patch: Partial<IssueFilters>) { setFilters(current => ({ ...current, ...patch })); setLimit(24); }
  function reset() { setFilters(initialFilters); setLimit(24); }
  const cafards = filters.kind === "cafards";
  const { filtered, shortcuts } = useMemo(() => cafards ? { filtered: [], shortcuts: [] } : issueView(issues, filters), [cafards, issues, filters]);
  const showDraft = activeDraft && (!activeDraft.issueId || role === "direction") &&
    (!roomCondition || filtered.some(issue => issue.id === activeDraft.issueId) ||
      (activeDraft.issueId && !issues.some(issue => issue.id === activeDraft.issueId)));
  const statusChoices = { pending: "Non résolues", ouvert: statuses.ouvert, en_cours: statuses.en_cours, resolu: statuses.resolu, all: "Toutes" };
  const extraCount = Number(filters.category !== "all") + Number(filters.unassigned);
  const invalidRange = Boolean(filters.from && filters.to && filters.from > filters.to);
  const changed = JSON.stringify(filters) !== JSON.stringify(initialFilters);
  return <>
    <ConnectionBar />
    <PageTitle eyebrow={roomCondition ? "Chambres" : "Maintenance"} title={roomCondition ? "Chambres encombrées" : "Problèmes techniques"}
      description={roomCondition ? "Remarques, photos et suivi des chambres encombrées." : "Les priorités, les responsables et les dernières interventions en un coup d’œil."}
      action={roomCondition ? <Button component={Link} href="/checklist" variant="contained">Contrôler une chambre</Button> :
        !cafards && <Button variant="contained" startIcon={<Add />} onClick={() => openDialog("new")}>Signaler une anomalie</Button>} />
    <Stack spacing={2.5}>
      {message && <Alert severity="success" onClose={() => setMessage("")}>{message}</Alert>}
      {showDraft && <Alert severity="info">Un brouillon de signalement est conservé sur cet appareil, avec son texte et ses photos.
        <Button color="inherit" onClick={() => resumeDraft(activeDraft)}>Reprendre le brouillon</Button>
      </Alert>}
      {role === "direction" && unlistedDrafts.map(draft => <Alert key={draft.key} severity="info">
        Intervention conservée sur cet appareil · {draft.label}
        <Button color="inherit" onClick={() => resumeDraft(draft)}>Reprendre le brouillon</Button>
      </Alert>)}
      {!roomCondition && <Stack direction="row" useFlexGap role="group" aria-label="Filtrer par type de problème" sx={{ flexWrap: "wrap", gap: 1 }}>
        {(["technical", "cafards"] as const).map(kind =>
          <Chip key={kind} label={issueKindLabels[kind]} onClick={() => change({ kind })}
            color={filters.kind === kind ? "primary" : "default"} variant={filters.kind === kind ? "filled" : "outlined"}
            aria-pressed={filters.kind === kind} sx={{ minHeight: 40 }} />)}
      </Stack>}
      {cafards ? <CafardsPage onOpenLegacyIssue={openDialog} /> : <>
      <Stack spacing={0.75}>
        <Box role="group" aria-label="Vues rapides des anomalies" sx={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 1 }}>
          {shortcuts.map(shortcut => <Button key={shortcut.id} variant={shortcut.selected ? "contained" : "outlined"} aria-pressed={shortcut.selected} onClick={() => { setFilters(shortcut.filters); setLimit(24); }} sx={{ flexDirection: "column", alignItems: "flex-start", justifyContent: "space-between", p: { xs: 1.25, sm: 2 }, textTransform: "none", textAlign: "left", minWidth: 0, gap: 1 }}>
            <Typography component="span" variant="body2" sx={{ fontSize: { xs: 12, sm: 14 } }}>{shortcut.label}</Typography><Typography component="span" variant="h5" sx={{ fontWeight: 800 }}>{shortcut.count}</Typography>
          </Button>)}
        </Box>
        <Typography variant="caption" color="text.secondary">Recherche, dates et catégorie conservées.</Typography>
      </Stack>
      <Paper variant="outlined" sx={{ p: 2 }}><Stack spacing={2}>
        <TextField fullWidth label="Rechercher une anomalie" placeholder="Chambre, numéro d’inventaire, problème…" value={filters.query} onChange={e => change({ query: e.target.value })} />
        <Stack direction="row" useFlexGap role="group" aria-label="Filtrer par état" sx={{ flexWrap: "wrap", gap: 1 }}>{Object.entries(statusChoices).map(([value, label]) => <Chip key={value} label={label} onClick={() => change({ status: value as IssueFilters["status"] })} color={filters.status === value ? "primary" : "default"} variant={filters.status === value ? "filled" : "outlined"} aria-pressed={filters.status === value} />)}</Stack>
        <Stack direction="row" useFlexGap role="group" aria-label="Filtrer par priorité" sx={{ flexWrap: "wrap", gap: 1 }}>{Object.entries({ all: "Toutes priorités", ...priorities }).map(([value, label]) => <Chip key={value} label={label} onClick={() => change({ priority: value as IssueFilters["priority"] })} color={filters.priority === value ? "primary" : "default"} variant={filters.priority === value ? "filled" : "outlined"} aria-pressed={filters.priority === value} />)}</Stack>
        <Stack spacing={1} role="group" aria-label="Filtrer par date du constat">
          <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
            <TextField fullWidth type="date" label="Constat à partir du" value={filters.from} onChange={e => change({ from: e.target.value })} error={invalidRange} slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: filters.to || undefined } }} />
            <TextField fullWidth type="date" label="Constat jusqu’au" value={filters.to} onChange={e => change({ to: e.target.value })} error={invalidRange} slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: filters.from || undefined } }} />
          </Stack>
          <Typography variant="caption" color="text.secondary">Les dates de début et de fin sont incluses. Chaque date est facultative.</Typography>
          {invalidRange && <Alert severity="warning">La date de fin doit être postérieure ou égale à la date de début.</Alert>}
        </Stack>
        <Stack direction="row" useFlexGap sx={{ justifyContent: "space-between", flexWrap: "wrap", gap: 1 }}>
          <Button onClick={() => setAdvanced(!advanced)} aria-expanded={advanced}>Filtres avancés{extraCount ? ` (${extraCount})` : ""}</Button>
          {changed && <Button onClick={reset}>Réinitialiser les filtres</Button>}
        </Stack>
        <Collapse in={advanced}><Stack spacing={2}>
          <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
            <TextField fullWidth select label="Catégorie" value={filters.category} onChange={e => change({ category: e.target.value })}><MenuItem value="all">Toutes les catégories</MenuItem>{categories.map(category => <MenuItem key={category} value={category}>{category}</MenuItem>)}</TextField>
            <TextField fullWidth select label="Attribution" value={filters.unassigned ? "missing" : "all"} onChange={e => change({ unassigned: e.target.value === "missing" })}><MenuItem value="all">Tous les responsables</MenuItem><MenuItem value="missing">Sans responsable</MenuItem></TextField>
          </Stack>
        </Stack></Collapse>
      </Stack></Paper>
      <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} sx={{ justifyContent: "space-between", alignItems: { sm: "center" } }}>
        <Typography variant="body2" role="status">{filtered.length} anomalie(s) trouvée(s){filters.unassigned ? " · Sans responsable" : ""}</Typography>
        <TextField select size="small" label="Trier par" value={filters.sort} onChange={e => change({ sort: e.target.value as IssueFilters["sort"] })} sx={{ minWidth: 230 }}>
          <MenuItem value="recent">Plus récentes d’abord</MenuItem><MenuItem value="oldest">Plus anciennes d’abord</MenuItem><MenuItem value="priority">Priorité, puis ancienneté</MenuItem><MenuItem value="updated">Dernières interventions</MenuItem>
        </TextField>
      </Stack>
      {!filtered.length ? <EmptyState title={roomCondition ? "Aucune chambre encombrée dans cette sélection" : "Aucune anomalie dans cette sélection"}
        detail={roomCondition ? "Pour signaler un encombrement, cochez « Oui » lors du contrôle de la chambre." : "Modifiez les filtres pour retrouver un signalement, ou signalez un nouveau problème."} /> : <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", lg: "repeat(2, minmax(0, 1fr))" }, gap: 2, alignItems: "start" }}>
        {filtered.slice(0, limit).map(issue => <IssueCard key={issue.id} issue={issue} photos={photosFor(issue)} kind={filters.kind} direction={role === "direction"} onOpen={() => openDialog(issue)} />)}
      </Box>}
      {filtered.length > limit && <Button variant="outlined" onClick={() => setLimit(n => n + 24)}>Afficher plus · {filtered.length - limit} restante(s)</Button>}
      </>}
    </Stack>
    {dialog && <IssueDialog key={dialog.draft?.key || dialog.issue?.id || "new"} draftKey={dialog.draft?.key} draftIssueId={dialog.draft?.issueId}
      issue={dialog.issue} onOpenExisting={openDialog} onClose={() => setDialog(null)} onSaved={saved => setMessage(dialog.issue || dialog.draft?.issueId
        ? `Suivi enregistré · ${statuses[saved.status]}.${saved.status === "resolu" && filters.status === "pending" ? " Retrouvez-la avec le filtre Résolu." : ""}` : "Anomalie enregistrée.")} />}
  </>;
}

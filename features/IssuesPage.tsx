"use client";
import { Suspense, useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Alert, Box, Button, Chip, Stack, Typography } from "@mui/material";
import Add from "@mui/icons-material/Add";
import { useAppContext } from "@/context/AppContext";
import { statuses, type Issue } from "@/lib/domain";
import { indexReportPhotos } from "@/lib/reportPhotos";
import { defaultIssueFilters, issueView, type IssueFilters } from "@/lib/issueView";
import { issueKindLabels } from "@/lib/issueCategory";
import { EmptyState } from "@/components/HotelUI";
import { IssueCard } from "@/components/IssueCard";
import { IssueControls } from "@/components/IssueControls";
import { IssueDialog } from "@/components/IssueDialog";
import { deviceStore } from "@/lib/deviceStore";
import { type ActiveIssueDraft, type IssueDraft } from "@/lib/issueDraft";
import { useRoomObservations } from "@/lib/useRoomObservations";
import { useWorkEvents } from "@/lib/useWorkEvents";
import { latestRoomTypes } from "@/lib/work";
import { roomAvailabilityView } from "@/lib/roomAvailabilityView";
import { rooms } from "@/lib/rooms";
import { issueRoom } from "@/lib/roomIssueMatching";
import { recurrenceIndex } from "@/lib/maintenance";
import { cafardSeedsFromIssues } from "@/lib/cafardsLegacy";

const CafardsPage = dynamic(() => import("@/features/CafardsPage"), {
  loading: () => <Typography role="status">Chargement du suivi des cafards…</Typography>,
});

export default function IssuesPage({ roomCondition = false }: { roomCondition?: boolean }) {
  return <Suspense fallback={<Typography role="status">Chargement des interventions…</Typography>}>
    <IssueSelection roomCondition={roomCondition} />
  </Suspense>;
}

function IssueSelection({ roomCondition }: { roomCondition: boolean }) {
  const params = useSearchParams();
  const room = rooms.find(number => number === params.get("chambre")) || "";
  const view = params.get("vue");
  const dashboard = !roomCondition && (view === "pending" || view === "critical" || view === "ongoing");
  const start: IssueFilters = { ...defaultIssueFilters, kind: roomCondition ? "room_clutter" : dashboard ? "all" : "technical", room,
    ...(dashboard && view === "critical" && { priority: "critique" }),
    ...(dashboard && view === "ongoing" && { status: "en_cours" }) };
  return <IssueList key={JSON.stringify(start)} start={start} roomCondition={roomCondition} />;
}

function IssueList({ start, roomCondition }: { start: IssueFilters; roomCondition: boolean }) {
  const { issues, role, roomInspections } = useAppContext();
  const { latest, day } = useRoomObservations();
  const { events } = useWorkEvents();
  const availability = useMemo(() => roomAvailabilityView(events, latest), [events, latest]);
  const types = useMemo(() => latestRoomTypes(events), [events]);
  const recurrences = useMemo(() => recurrenceIndex(issues), [issues]);
  const technicians = useMemo(() => [...new Set(issues.flatMap(issue => issue.technician ? [issue.technician] : []))].sort(), [issues]);
  const excludedCafards = useMemo(() => new Set(cafardSeedsFromIssues(issues).flatMap(seed => seed.sourceIssueIds)), [issues]);
  const photosFor = useMemo(() => indexReportPhotos({ roomInspections }, day), [roomInspections, day]);
  const initialFilters: IssueFilters = { ...defaultIssueFilters, kind: roomCondition ? "room_clutter" : "technical" };
  const [filters, setFilters] = useState<IssueFilters>(start);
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
  const view = useMemo(() => issueView(issues, filters, { availability, day, excludedCafards, recurrences }),
    [issues, filters, availability, day, excludedCafards, recurrences]);
  const { filtered, cards } = view;
  const showDraft = activeDraft && (!activeDraft.issueId || role === "direction") &&
    (!roomCondition || filtered.some(issue => issue.id === activeDraft.issueId) ||
      (activeDraft.issueId && !issues.some(issue => issue.id === activeDraft.issueId)));
  const changed = JSON.stringify(filters) !== JSON.stringify(initialFilters);
  const title = roomCondition ? "Chambres encombrées" : filters.kind === "all" ? "Interventions" : "Problèmes techniques";
  return <>
    <Stack direction="row" useFlexGap sx={{ flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 1, mb: 1.5 }}>
      <Typography component="h1" sx={{ fontSize: { xs: 22, sm: 30 }, fontWeight: 800, letterSpacing: "-0.03em" }}>{title}</Typography>
      {roomCondition ? <Button component={Link} href="/checklist" variant="contained">Contrôler une chambre</Button> :
        !cafards && <Button variant="contained" size="small" startIcon={<Add />} onClick={() => openDialog("new")}>Signaler une anomalie</Button>}
    </Stack>
    <Stack spacing={1.5}>
      {message && <Alert severity="success" onClose={() => setMessage("")}>{message}</Alert>}
      {showDraft && <Alert severity="info">Un brouillon de signalement est conservé sur cet appareil, avec son texte et ses photos.
        <Button color="inherit" onClick={() => resumeDraft(activeDraft)}>Reprendre le brouillon</Button>
      </Alert>}
      {role === "direction" && unlistedDrafts.map(draft => <Alert key={draft.key} severity="info">
        Intervention conservée sur cet appareil · {draft.label}
        <Button color="inherit" onClick={() => resumeDraft(draft)}>Reprendre le brouillon</Button>
      </Alert>)}
      {!roomCondition && <Stack direction="row" useFlexGap role="group" aria-label="Filtrer par type de problème" sx={{ flexWrap: "wrap", gap: 1 }}>
        {start.kind === "all" && <Chip label="Interventions" onClick={() => change({ kind: "all" })}
          aria-pressed={filters.kind === "all"} color={filters.kind === "all" ? "primary" : "default"} />}
        {(["technical", "cafards"] as const).map(kind =>
          <Chip key={kind} label={issueKindLabels[kind]} onClick={() => change({ kind })}
            color={filters.kind === kind ? "primary" : "default"} variant={filters.kind === kind ? "filled" : "outlined"}
            aria-pressed={filters.kind === kind} />)}
        {!cafards && <Button component={Link} href="/relatorios?scope=maintenance" size="small" sx={{ ml: "auto" }}>Bilan PDF</Button>}
      </Stack>}
      {cafards ? <CafardsPage onOpenLegacyIssue={openDialog} /> : <>
      <IssueControls filters={filters} view={view} technicians={technicians} onChange={change} onReset={reset} changed={changed} />
      {!filtered.length ? <EmptyState title={roomCondition ? "Aucune chambre encombrée dans cette sélection" : "Aucune anomalie dans cette sélection"}
        detail={roomCondition ? "Pour signaler un encombrement, cochez « Oui » lors du contrôle de la chambre." : "Modifiez les filtres pour retrouver un signalement, ou signalez un nouveau problème."} /> : <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", lg: "repeat(2, minmax(0, 1fr))" }, gap: 2, alignItems: "start" }}>
        {filtered.slice(0, limit).map(original => {
          const card = cards.get(original.id)!;
          const room = issueRoom(card);
          return <IssueCard key={card.id} issue={card} photos={photosFor(original)} direction={role === "direction"}
            technical={!roomCondition} day={day} recurrences={recurrences(card)} roomType={room ? types.get(room)?.roomType : undefined}
            availability={room ? availability.get(room) : undefined} onOpen={() => openDialog(original)} />;
        })}
      </Box>}
      {filtered.length > limit && <Button variant="outlined" onClick={() => setLimit(n => n + 24)}>Afficher plus · {filtered.length - limit} restante(s)</Button>}
      </>}
    </Stack>
    {dialog && <IssueDialog key={dialog.draft?.key || dialog.issue?.id || "new"} draftKey={dialog.draft?.key} draftIssueId={dialog.draft?.issueId}
      issue={dialog.issue} onOpenExisting={openDialog} onClose={() => setDialog(null)} onSaved={saved => setMessage(dialog.issue || dialog.draft?.issueId
        ? `Suivi enregistré · ${statuses[saved.status]}.${saved.status === "resolu" && filters.status === "pending" ? " Retrouvez-la avec le filtre Résolu." : ""}` : "Anomalie enregistrée.")} />}
  </>;
}

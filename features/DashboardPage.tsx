"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Alert, Box, Button, LinearProgress, Paper, Stack, Typography } from "@mui/material";
import { AddRounded, ArrowForwardRounded, ChevronRightRounded, DescriptionOutlined, MeetingRoomOutlined, PestControlOutlined } from "@mui/icons-material";
import { useAppContext } from "@/context/AppContext";
import { issueResponsible, type Issue } from "@/lib/domain";
import { cafardCases, cafardTreatmentReminder } from "@/lib/cafards";
import { cafardSeedsFromIssues } from "@/lib/cafardsLegacy";
import { defaultIssueFilters, issueView } from "@/lib/issueView";
import { IssueBadges } from "@/components/HotelUI";
import { IssueDialog } from "@/components/IssueDialog";
import { RoomPriorities } from "@/components/RoomPriorities";
import { roomAvailabilityCounts } from "@/lib/roomAvailabilityView";
import { useRoomTour } from "@/lib/useRoomTour";

const dateFormat = new Intl.DateTimeFormat("fr-FR", {
  weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Paris",
});
const filters = [
  { id: "pending", label: "Non résolues", matches: () => true },
  { id: "critical", label: "Critiques", matches: (issue: Issue) => issue.priority === "critique" },
  { id: "ongoing", label: "En cours", matches: (issue: Issue) => issue.status === "en_cours" },
] as const;

export default function DashboardPage() {
  const { issues } = useAppContext();
  const [active, setActive] = useState<Issue | "new" | null>(null);
  const [view, setView] = useState<typeof filters[number]["id"]>("pending");
  const [limit, setLimit] = useState(6);
  const { rotation, day: date, availabilityStates, currentHistory, workEvents, pendingControls, blockedControls, tourLoading, tourStale } = useRoomTour();
  const seeds = useMemo(() => cafardSeedsFromIssues(issues), [issues]);
  const activeCafards = cafardCases(currentHistory, workEvents, seeds).filter(record => record.status !== "resolu");
  const cafardChecks = activeCafards.filter(record => cafardTreatmentReminder(record, date)?.due);
  const { filtered: pending, cards } = useMemo(() => issueView(issues, defaultIssueFilters, {
    excludedCafards: new Set(seeds.flatMap(seed => seed.sourceIssueIds)),
  }), [issues, seeds]);
  const selections = filters.map(filter => ({ ...filter, filtered: pending.filter(issue => filter.matches(cards.get(issue.id)!)) }));
  const { filtered: focus } = selections.find(item => item.id === view)!;
  const counts = roomAvailabilityCounts(availabilityStates);
  const occupation = [
    { label: "Chambres occupées", color: "info.main", count: counts.occupied },
    { label: "Chambres libres", color: "success.main", count: counts.free },
    { label: "Chambres en travaux", color: "warning.main", count: counts.works },
    { label: "Occupation non renseignée", color: "text.secondary", count: counts.unknown },
  ];
  const done = rotation.done.length;

  return (
    <>
      <Box sx={{ display: "flex", gap: 1.5, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", mb: { xs: 2, sm: 3 } }}>
        <Box>
          <Typography component="h1" variant="h4" sx={{ fontSize: { xs: 26, md: 32 }, letterSpacing: -1 }}>Vue d’ensemble</Typography>
          <Typography color="text.secondary" sx={{ mt: 0.4, fontSize: 15, "&::first-letter": { textTransform: "uppercase" } }}>
            {dateFormat.format(new Date(date + "T12:00:00Z"))}
          </Typography>
        </Box>
        <Button startIcon={<AddRounded />} variant="contained" onClick={() => setActive("new")} sx={{ flex: { xs: "1 0 auto", sm: "none" } }}>
          Signaler une anomalie
        </Button>
      </Box>
      <Box sx={{ "&:not(:empty)": { mb: 2 } }}><RoomPriorities issues={issues} /></Box>
      {cafardChecks.length > 0 && <Alert severity="warning" sx={{ mb: 2, "& .MuiAlert-message": { width: "100%", minWidth: 0 } }}>
        <Stack spacing={1} sx={{ alignItems: "flex-start" }}>
          <Typography sx={{ fontWeight: 700 }}>
            Cafards : {cafardChecks.length} chambre{cafardChecks.length > 1 ? "s" : ""} à vérifier après traitement
          </Typography>
          <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>
            Le produit a été appliqué il y a au moins 7 jours. Chambre{cafardChecks.length > 1 ? "s" : ""} : {cafardChecks.map(record => record.room).join(", ")}.
          </Typography>
          <Button component={Link} href="/cafards?etat=due" color="inherit" variant="outlined" sx={{ minHeight: 44 }}>
            Ouvrir le suivi des cafards
          </Button>
        </Stack>
      </Alert>}
      <Box sx={{ display: "grid", gap: { xs: 1.5, lg: 2.5 }, gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr", md: "1fr", lg: "1.25fr 1fr" } }}>
        <Box component="section" aria-label="Tournée du jour" sx={{
          position: "relative", isolation: "isolate", overflow: "hidden", borderRadius: "16px", color: "#fff",
          background: "linear-gradient(110deg, #123f37 15%, #216451)", p: { xs: 2.25, lg: 3 },
          display: "flex", flexDirection: "column", alignItems: "flex-start", justifyContent: "center",
          "&::after": { content: '""', position: "absolute", bottom: 0, right: "-4%", width: { xs: "46%", lg: "55%" }, height: "100%",
            zIndex: -1, background: "url(/hotel-cour.svg) no-repeat bottom right / contain" },
        }}>
          <Typography component="h2" sx={{ fontSize: { xs: 19, lg: 22 }, fontWeight: 650 }}>Tournée du jour</Typography>
          <Box sx={{ width: "59%", mb: 2, mt: 0.75 }}>
            <Typography variant="body2" sx={{ color: "#deeee8" }}>
              {tourLoading ? "Vérification des contrôles…" : rotation.goal ? <><b>{done} / {rotation.goal}</b> contrôles complets</> : "Aucune chambre à contrôler"}
            </Typography>
            {!tourLoading && rotation.goal > 0 && <LinearProgress variant="determinate" value={Math.min(done / rotation.goal * 100, 100)} aria-label="Progression de la tournée"
              sx={{ width: "92%", maxWidth: 250, height: 6, borderRadius: "4px", mt: 1.25, backgroundColor: "#ffffff38", "& .MuiLinearProgress-bar": { bgcolor: "#b1efd2" } }} />}
            {!tourLoading && <Stack sx={{ mt: 1 }}>
              {tourStale && <Typography variant="caption">Tournée provisoire</Typography>}
              {blockedControls.size > 0 && <Typography variant="caption">Envois à vérifier</Typography>}
              {pendingControls.size > 0 && <Typography variant="caption">Envois en attente</Typography>}
              {rotation.next && <Typography variant="body2">Prochaine chambre · <strong>{rotation.next}</strong></Typography>}
            </Stack>}
          </Box>
          <Button component={Link} href="/checklist" endIcon={<ArrowForwardRounded />} variant="contained"
            sx={{ bgcolor: "#fff", color: "#154a40", "&:hover": { bgcolor: "#deeee8" } }}>
            {!tourLoading && rotation.plan.length ? done ? "Continuer la tournée" : "Commencer la tournée" : "Voir les contrôles"}
          </Button>
        </Box>
        <Paper component="section" aria-label="Occupation de l’hôtel" variant="outlined" sx={{ p: { xs: 2, lg: 2.5 } }}>
          <Stack direction="row" sx={{ alignItems: "center", gap: 1, justifyContent: "space-between", mb: 1.25 }}>
            <Typography component="h2" sx={{ fontWeight: 700, fontSize: 18 }}>Occupation</Typography>
            <Button component={Link} href="/occupation" size="small" endIcon={<ChevronRightRounded />} sx={{ my: -0.75 }}>{counts.all} chambres</Button>
          </Stack>
          <Box sx={{ height: 8, display: "flex", gap: "3px", borderRadius: "6px", overflow: "hidden", mb: 2 }} aria-hidden>
            {occupation.filter(s => s.count).map(s => <Box key={s.label} sx={{ flex: s.count, bgcolor: s.color, opacity: s.color === "text.secondary" ? 0.4 : 1 }} />)}
          </Box>
          <Box sx={{ m: 0, display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", rowGap: 1.25, columnGap: { xs: 1.75, lg: 3 } }}>
            {occupation.map(s => <Box key={s.label} sx={{ display: "flex", gap: 0.75, alignItems: "center" }}>
              <Box sx={{ display: "flex", alignItems: "center", gap: 0.8, fontSize: 13, color: "text.secondary" }}>
                <Box component="span" sx={{ bgcolor: s.color, borderRadius: "50%", width: 8, height: 8, flexShrink: 0 }} />{s.label}
              </Box>
              <Typography component="h3" sx={{ ml: "auto", fontWeight: 700, fontSize: 17, whiteSpace: "nowrap" }}>{s.count}</Typography>
            </Box>)}
          </Box>
        </Paper>
      </Box>
      <Box component="nav" aria-label="Accès rapides" sx={{ display: "flex", flexWrap: "wrap", gap: { xs: 0, sm: 2 }, my: 1, justifyContent: { xs: "space-between", sm: "flex-start" } }}>
        {[
          { path: "/checklist", label: "Contrôler une chambre", icon: MeetingRoomOutlined },
          { path: "/cafards", label: `Cafards · ${activeCafards.length} suivi${activeCafards.length > 1 ? "s" : ""} en cours`, icon: PestControlOutlined },
          { path: "/relatorios", label: "Préparer un rapport", icon: DescriptionOutlined },
        ].map(({ path, label, icon: Icon }) => <Button key={path} component={Link} href={path} startIcon={<Icon />} sx={{ fontSize: { xs: 13, sm: 14 }, px: { xs: 0.75, sm: 1.5 }, display: "inline-flex" }}>{label}</Button>)}
      </Box>
      <Paper component="section" variant="outlined" sx={{ px: { xs: 1.75, sm: 2.5 }, py: 1.5 }}>
        <Stack direction="row" sx={{ alignItems: "center", justifyContent: "space-between", gap: 1 }}>
          <Typography component="h2" sx={{ fontSize: { xs: 18, sm: 20 }, fontWeight: 700 }}>Interventions</Typography>
          <Button component={Link} href={"/anomalies?vue=" + view} endIcon={<ArrowForwardRounded />} size="small">Tout voir</Button>
        </Stack>
        <Box role="group" aria-label="Filtrer les interventions" sx={{ display: "flex", flexWrap: "wrap", gap: { xs: 1.25, sm: 3 }, borderBottom: "1px solid", borderColor: "divider", mb: 0.25 }}>
          {selections.map(({ id, label, filtered }) => {
            const count = filtered.length;
            return <Button key={id} aria-pressed={view === id} onClick={() => { setView(id); setLimit(6); }}
              sx={{ px: 0, fontSize: { xs: 12, sm: 14 }, gap: 0.5, color: view === id ? "primary.main" : "text.secondary",
                borderRadius: 0, borderBottom: "3px solid", borderColor: view === id ? "primary.main" : "transparent" }}>
              {label}
              <Box component="span" sx={{ fontVariantNumeric: "tabular-nums", fontSize: 12, px: 0.75, borderRadius: "6px", bgcolor: "action.hover", color: id === "critical" && count ? "error.main" : "inherit" }}>{count}</Box>
            </Button>;
          })}
        </Box>
        {!focus.length && <Typography role="status" color="text.secondary" sx={{ py: 3 }}>
          {view === "pending" ? "Aucune anomalie en attente" : view === "critical" ? "Aucune anomalie critique en attente" : "Aucune intervention en cours"}
        </Typography>}
        {focus.slice(0, limit).map(issue => <Box key={issue.id} sx={{ py: 1.5, display: "flex", flexWrap: "wrap", gap: 1, alignItems: "center",
          justifyContent: "space-between", "&:not(:last-child)": { borderBottom: "1px solid", borderColor: "divider" } }}>
          <Box sx={{ flex: "1 1 270px", minWidth: 0 }}>
            <Typography component="h3" sx={{ fontWeight: 650, fontSize: 16 }}>{issue.title}</Typography>
            <Typography variant="body2" color="text.secondary">{issue.location} · {issueResponsible(issue) || "Responsable non renseigné"}</Typography>
          </Box>
          <Stack direction="row" sx={{ alignItems: "center", justifyContent: "space-between", flex: { xs: "1 1 100%", sm: "0 1 auto" }, gap: 2 }}>
            <IssueBadges issue={cards.get(issue.id)!} />
            <Button onClick={() => setActive(issue)} endIcon={<ChevronRightRounded />} size="small">Suivre</Button>
          </Stack>
        </Box>)}
        {limit < focus.length && <Button onClick={() => setLimit(current => current + 6)} fullWidth>Afficher plus d’interventions</Button>}
      </Paper>
      {active && (
        <IssueDialog
          key={active === "new" ? "new" : active.id}
          issue={active === "new" ? undefined : active}
          onOpenExisting={setActive}
          onClose={() => setActive(null)}
        />
      )}
    </>
  );
}

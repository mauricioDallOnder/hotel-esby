"use client";
import Link from "next/link";
import { Alert, Box, Button, Paper, Stack, Typography } from "@mui/material";
// Tâches du jour : imports conservés pour réactiver le panneau masqué.
// import { Chip } from "@mui/material";
// import ArrowForward from "@mui/icons-material/ArrowForward";
import { useAppContext } from "@/context/AppContext";
import { issueResponsible, type Issue } from "@/lib/domain";
import { cafardCases, cafardTreatmentReminder } from "@/lib/cafards";
import { cafardSeedsFromIssues } from "@/lib/cafardsLegacy";
import {
  ConnectionBar,
  EmptyState,
  IssueBadges,
  PageTitle,
  StatCards,
} from "@/components/HotelUI";
import { IssueDialog } from "@/components/IssueDialog";
import { familyMenu } from "@/components/layout/navigation";
// import { dailyTasks } from "@/lib/work";
import { useWorkEvents } from "@/lib/useWorkEvents";
import { useRoomObservations } from "@/lib/useRoomObservations";
import { roomAvailabilityCounts, roomAvailabilityView } from "@/lib/roomAvailabilityView";
import { useMemo, useState } from "react";
export default function DashboardPage() {
  const { issues, hotelName } = useAppContext();
  const [active, setActive] = useState<Issue | "new" | null>(null);
  const { history, latest, day: date } = useRoomObservations();
  const pending = issues.filter((i) => i.status !== "resolu");
  const critical = pending.filter((i) => i.priority === "critique");
  const { events } = useWorkEvents();
  const occupancy = useMemo(() => roomAvailabilityCounts(roomAvailabilityView(events, latest)), [events, latest]);
  const cafardChecks = cafardCases(history, events, cafardSeedsFromIssues(issues))
    .filter(record => cafardTreatmentReminder(record, date)?.due);
  // const daily = dailyTasks(events, date);
  const rank = { critique: 0, haute: 1, normale: 2 };
  const focus = pending
    .toSorted(
      (a, b) =>
        rank[a.priority] - rank[b.priority] || a.date.localeCompare(b.date)
    )
    .slice(0, 6);
  return (
    <>
      <ConnectionBar />
      <PageTitle
        eyebrow={hotelName}
        title="Hôtel, gestion de pilotage."
        description={new Date().toLocaleDateString("fr-FR", {
          timeZone: "Europe/Paris",
          weekday: "long",
          day: "numeric",
          month: "long",
          year: "numeric",
        })}
        action={
          <Button variant="contained" onClick={() => setActive("new")}>
            + Signaler une anomalie
          </Button>
        }
      />
      {cafardChecks.length > 0 && <Alert severity="warning" sx={{ mb: 3, "& .MuiAlert-message": { width: "100%", minWidth: 0 } }}>
        <Stack spacing={1} sx={{ alignItems: "flex-start" }}>
          <Typography sx={{ fontWeight: 700 }}>
            Cafards : {cafardChecks.length} chambre{cafardChecks.length > 1 ? "s" : ""} à vérifier après traitement
          </Typography>
          <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>
            Le produit a été appliqué il y a au moins 7 jours. Chambre{cafardChecks.length > 1 ? "s" : ""} : {cafardChecks.map(record => record.room).join(", ")}.
          </Typography>
          <Button component={Link} href="/cafards" color="inherit" variant="outlined" sx={{ minHeight: 44 }}>
            Ouvrir le suivi des cafards
          </Button>
        </Stack>
      </Alert>}
      {/* Tâches du jour : panneau masqué temporairement.
      <Paper
        elevation={0}
        sx={{
          background: "#173e36",
          color: "white",
          p: { xs: 3, md: 4 },
          mb: 3,
          position: "relative",
          overflow: "hidden",
        }}
      >
        <Stack
          sx={{
            justifyContent: "space-between",
            gap: 3,
            alignItems: { xs: "stretch", md: "center" },
          }}
          direction={{ xs: "column", md: "row" }}
        >
          <Box sx={{ maxWidth: 560 }}>
            <Chip
              label="VOTRE JOURNÉE"
              size="small"
              sx={{
                color: "#e4eedc",
                bgcolor: "#315449",
                mb: 2,
                letterSpacing: 1,
              }}
            />
           
            <Typography sx={{ color: "#cfddd4" }}>
              Notez ce que vous avez à faire aujourd’hui et cochez chaque tâche terminée.
            </Typography>
          </Box>
          <Button
            component={Link}
            href="/quotidien"
            variant="contained"
            endIcon={<ArrowForward />}
            sx={{
              bgcolor: "#e6edb3",
              color: "#183e36",
              p: 2,
              flexShrink: 0,
              "&:hover": { bgcolor: "#d4df96" },
            }}
          >
            Voir mes tâches
          </Button>
        </Stack>
      </Paper>
      */}
      <Stack direction={{ xs: "column", sm: "row" }} spacing={2} sx={{ mb: 3 }}>
        <Button component={Link} href="/checklist" variant="outlined">Contrôler une chambre</Button>
        {!familyMenu.hidden && <Button component={Link} href={familyMenu.path} variant="outlined">{familyMenu.label} des familles</Button>}
      </Stack>
      <Box component="section" aria-label="Occupation de l’hôtel">
        <Stack direction="row" sx={{ alignItems: "center", justifyContent: "space-between", gap: 2, mb: 1 }}>
          <Typography variant="h5" component="h2">Occupation de l’hôtel</Typography>
          <Button component={Link} href="/occupation">Voir les chambres</Button>
        </Stack>
        <StatCards items={[
          { label: "Chambres libres", value: occupancy.free },
          { label: "Chambres occupées", value: occupancy.occupied },
          { label: "Chambres en travaux", value: occupancy.works },
          ...(occupancy.unknown ? [{ label: "Occupation non renseignée", value: occupancy.unknown }] : []),
        ]} />
      </Box>
      <StatCards
        items={[
          {
            label: "Anomalies non résolues",
            value: pending.length,
            hint: "Toutes les dates",
          },
          {
            label: "Critiques à traiter",
            value: critical.length,
            hint: "À suivre en priorité",
            color: critical.length ? "error.main" : undefined,
          },
          {
            label: "Interventions en cours",
            value: pending.filter((i) => i.status === "en_cours").length,
          },
          /* Tâches du jour : compteur masqué temporairement.
          {
            label: "Tâches terminées aujourd’hui",
            value: daily.filter((i) => i.done).length,
            hint: `${daily.filter((i) => !i.done).length} tâche(s) restante(s)`,
          },
          */
        ]}
      />
      <Stack
        direction="row"
        sx={{
          ...{ my: 3 },
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <Typography variant="h5">À suivre en priorité</Typography>
        <Button component={Link} href="/anomalies">
          Tout voir →
        </Button>
      </Stack>
      {!focus.length ? (
        <EmptyState
          title="Aucune anomalie en attente"
          detail="Signalez ici les nouveaux problèmes rencontrés dans l’hôtel."
        />
      ) : (
        <Stack spacing={1.5}>
          {focus.map((issue) => (
            <Paper key={issue.id} variant="outlined" sx={{ p: 2.5 }}>
              <Stack
                sx={{
                  gap: 2,
                  alignItems: { xs: "stretch", sm: "center" },
                  justifyContent: "space-between",
                }}
                direction={{ xs: "column", sm: "row" }}
              >
                <Box>
                  <Typography variant="h6">{issue.title}</Typography>
                  <Typography variant="body2" color="text.secondary">
                    {issue.location} ·{" "}
                    {issueResponsible(issue) || "Responsable non renseigné"}
                  </Typography>
                </Box>
                <Stack
                  sx={{
                    gap: 2,
                    alignItems: "center",
                    justifyContent: "space-between",
                  }}
                  direction="row"
                >
                  <IssueBadges issue={issue} />
                  <Button onClick={() => setActive(issue)}>Suivre</Button>
                </Stack>
              </Stack>
            </Paper>
          ))}
        </Stack>
      )}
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

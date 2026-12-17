"use client";
import { Suspense, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  Alert,
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Box,
  Button,
  MenuItem,
  Paper,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import PictureAsPdfOutlined from "@mui/icons-material/PictureAsPdfOutlined";
import ExpandMoreRounded from "@mui/icons-material/ExpandMoreRounded";
import PhotoLibraryOutlined from "@mui/icons-material/PhotoLibraryOutlined";
import EventOutlined from "@mui/icons-material/EventOutlined";
import { useAppContext } from "@/context/AppContext";
import {
  displayDate,
  monthlySummary,
  statuses,
  today,
} from "@/lib/domain";
import { PageTitle } from "@/components/HotelUI";
import { cafardCard, cardColors } from "@/lib/cafardCard";
import { issueSnapshotAt } from "@/lib/issueSnapshot";
import {
  cafardReportFilters, cafardSection, indexReportPhotos, reportPeriodEnd, reportRowCaption, reportRows, reportScopes,
  reportSummary, type CafardReportFilter, type ReportRow, type ReportScope,
} from "@/lib/reportData";

// Use the Paris calendar date directly, including at a change of month or year.
function previousPeriod(day: string, daily: boolean) {
  const date = new Date(day + "T12:00:00Z");
  date.setUTCDate(daily ? date.getUTCDate() - 1 : 0);
  return date.toISOString().slice(0, daily ? 10 : 7);
}

export default function ReportsPage() {
  return <Suspense fallback={<Typography role="status">Chargement des rapports…</Typography>}><ReportSelection /></Suspense>;
}

function ReportSelection() {
  const requested = useSearchParams().get("scope");
  const initialScope = requested === "cafards" || requested === "maintenance" ? requested : "all";
  return <ReportForm key={initialScope} initialScope={initialScope} />;
}

function CafardHistoryPreview({ row }: { row: ReportRow }) {
  const { location, state, reminder, flags, events } = cafardSection(row);
  return <Box component="article" aria-label={location} sx={{ px: { xs: 2, sm: 2.5 }, py: 2, "& + article": { borderTop: 1, borderColor: "divider" } }}>
    <Stack direction="row" useFlexGap sx={{ alignItems: "baseline", justifyContent: "space-between", flexWrap: "wrap", gap: 0.5 }}>
      <Typography component="h3" color="primary" sx={{ fontWeight: 800 }}>{location}</Typography>
      <Typography variant="body2" sx={{ fontWeight: 700 }}>{state}</Typography>
    </Stack>
    {flags && <Typography variant="body2" color="text.secondary">{flags}</Typography>}
    {reminder && <Typography variant="body2" color={row.cafard?.due ? "warning.main" : "text.secondary"}>{reminder}</Typography>}
    {events.map((event, index) => <Box key={index} sx={{ display: "grid", gap: 1, gridTemplateColumns: "auto minmax(0,1fr)", mt: 1.25 }}>
      <Typography variant="body2" color="text.secondary" sx={{ fontVariantNumeric: "tabular-nums" }}>{displayDate(event.date)}</Typography>
      <Box>
        <Typography variant="body2"><strong>{event.action}</strong>{event.actor && " · " + event.actor}</Typography>
        {event.notes && <Typography variant="body2" color="text.secondary">{event.notes}</Typography>}
      </Box>
    </Box>)}
  </Box>;
}

function OpenCafardPreview({ row }: { row: ReportRow }) {
  const card = cafardCard(row);
  return <Box component="article" aria-label={card.location} sx={{
    color: cardColors.ink, bgcolor: cardColors.panel, borderRadius: "16px", border: "1px solid " + cardColors.rule,
    borderLeft: "5px solid " + card.accent, px: 2, py: 2.5, minWidth: 0, overflowWrap: "anywhere",
  }}>
    <Stack direction="row" sx={{ alignItems: "center", gap: 2 }}>
      {card.room && <Typography component="h3" sx={{ fontWeight: 800, fontSize: 36 }}>{card.room}</Typography>}
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontWeight: 700 }}>{card.description}</Typography>
        <Typography variant="body2" sx={{ color: cardColors.secondary }}>{card.occupancy}</Typography>
      </Box>
    </Stack>
    <Stack direction="row" sx={{ flexWrap: "wrap", gap: 1, mt: 1.25 }}>
      <Typography variant="body2" sx={{ bgcolor: card.accent, color: cardColors.background, px: 1.25, py: 0.3, borderRadius: 6, fontWeight: 700 }}>{card.status}</Typography>
      {card.recurrence && <Typography variant="body2" sx={{ color: cardColors.a_verifier, border: "1px solid", px: 1, py: 0.25, borderRadius: 6 }}>{card.recurrence}</Typography>}
    </Stack>
    <Box component="dl" sx={{ m: 0, mt: 1.75, display: "grid", gap: 1, gridTemplateColumns: "repeat(auto-fit, minmax(min(126px, 100%), 1fr))" }}>
      {[["Dernier signalement", card.detection], ["Dernier traitement", card.treatment]].map(([label, value]) => <Box key={label}>
        <Typography component="dt" variant="body2" sx={{ color: cardColors.secondary }}>{label}</Typography>
        <Typography component="dd" sx={{ m: 0, fontWeight: 700 }}>{value}</Typography>
      </Box>)}
    </Box>
    {card.reminder && <Typography variant="body2" sx={{ color: cardColors.a_verifier, mt: 1 }}>{card.reminder}</Typography>}
    <Typography sx={{ color: cardColors.mint, fontWeight: 700, borderTop: "1px solid " + cardColors.rule, pt: 1.25, mt: 1.5 }}>
      Historique ({card.history.length})
    </Typography>
    <Stack component="ol" spacing={2} sx={{ listStyle: "none", my: 0, mt: 1, ml: "5px", pl: 2, borderLeft: "2px solid " + cardColors.rule }}>
      {card.history.map((item, index) => <Box component="li" key={index} sx={{ position: "relative",
        "&::before": { content: '""', position: "absolute", left: -22, top: 6, width: 10, height: 10, borderRadius: "50%", bgcolor: item.color } }}>
        <Typography variant="body2" sx={{ fontWeight: 700 }}>{item.title}</Typography>
        <Typography variant="body2" sx={{ color: cardColors.secondary }}>{item.byline}</Typography>
        {item.notes && <Typography variant="body2" sx={{ mt: 0.5 }}>{item.notes}</Typography>}
      </Box>)}
    </Stack>
  </Box>;
}

function ReportForm({ initialScope }: { initialScope: ReportScope }) {
  const { issues, inspections, roomInspections, workEvents, hotelName } = useAppContext();
  const [kind, setKind] = useState<"daily" | "monthly">("daily");
  const [scope, setScope] = useState<ReportScope>(initialScope);
  const [cafardFilter, setCafardFilter] = useState<CafardReportFilter>("all");
  const currentDay = today();
  const [date, setDate] = useState(currentDay);
  const [month, setMonth] = useState(currentDay.slice(0, 7));
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState("");
  const valid =
    kind === "daily"
      ? /^\d{4}-\d{2}-\d{2}$/.test(date) && date <= currentDay
      : /^\d{4}-(0[1-9]|1[0-2])$/.test(month) && month <= currentDay.slice(0, 7);
  const period = kind === "daily" ? date : month;
  const daily = kind === "daily";
  const shortcuts = [
    { label: daily ? "Aujourd’hui" : "Ce mois", value: daily ? currentDay : currentDay.slice(0, 7) },
    { label: daily ? "Hier" : "Mois dernier", value: previousPeriod(currentDay, daily) },
  ];
  const periodLabel = valid ? new Date((daily ? period : period + "-01") + "T12:00:00Z").toLocaleDateString("fr-FR", {
    day: daily ? "numeric" : undefined, month: "long", year: "numeric", timeZone: "Europe/Paris",
  }) : "";
  function selectPeriod(value: string) {
    setError("");
    if (daily) setDate(value);
    else setMonth(value);
  }
  const end = valid ? reportPeriodEnd(kind, period) : currentDay;
  const reportState = useMemo(() => ({ issues, inspections, roomInspections, workEvents }), [issues, inspections, roomInspections, workEvents]);
  const summary = useMemo(() => {
    if (!valid || kind !== "monthly" || scope !== "all") return null;
    const snapshots = issues.filter(issue => issue.date <= end).map(issue => issueSnapshotAt(issue, end));
    const monthly = monthlySummary({ issues: snapshots.map(item => item.issue), inspections }, month);
    const unavailable = new Set(snapshots.filter(item => item.unavailable).map(item => item.issue.id));
    return { ...monthly, unavailable };
  }, [valid, kind, scope, issues, inspections, month, end]);
  const rounds =
    kind === "daily"
      ? inspections.filter((i) => i.date === date)
      : summary?.inspections || [];
  const getPhotos = useMemo(() => scope === "cafards" ? undefined : indexReportPhotos(reportState, end), [reportState, end, scope]);
  const preview = useMemo(() => valid ? reportRows(reportState, kind, period, scope, cafardFilter).map(row => ({
    ...row, photoCount: (row.photos ?? getPhotos?.(row.issue) ?? []).length,
  })) : [], [valid, reportState, kind, period, scope, cafardFilter, getPhotos]);
  const photoTotal = preview.reduce((sum, row) => sum + row.photoCount, 0);
  const overview = reportSummary(preview, scope, end, cafardFilter);
  const cafardInfo = overview && "selection" in overview ? overview : null;
  const activity = summary ? [
    { label: "Anomalies reportées du mois précédent", value: summary.pendingStart.length },
    { label: "Anomalies créées dans le mois", value: summary.newIssues.length },
    { label: "Anomalies résolues dans le mois", value: summary.resolvedCount },
  ] : [
    { label: "Rondes terminées", value: rounds.filter(round => round.completed).length },
    { label: "Nouveaux problèmes", value: issues.filter(issue => issue.date === date).length },
  ];
  async function exportPdf() {
    setExporting(true);
    setError("");
    try {
      const { downloadReport } = await import("@/lib/pdfExport");
      await downloadReport({
        kind,
        period,
        hotelName,
        state: reportState,
        scope,
        cafardFilter,
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setExporting(false);
    }
  }
  return (
    <>
      <PageTitle
        title="Rapports"
        description="Choisissez la période et le contenu du PDF, puis vérifiez les fiches avant le téléchargement."
      />
      <Box sx={{
        display: "grid", gap: { xs: 2, lg: 3 }, alignItems: "start",
        gridTemplateColumns: { xs: "minmax(0, 1fr)", lg: "340px minmax(0, 1fr)" },
      }}>
        <Paper variant="outlined" component="section" aria-label="Préparer le rapport" sx={{ p: { xs: 2, sm: 2.5 } }}>
          <Stack spacing={2}>
            <Stack direction="row" sx={{ gap: 1, alignItems: "center" }}>
              <EventOutlined color="primary" />
              <Typography variant="h6" component="h2">Période et contenu</Typography>
            </Stack>
            <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: {
              xs: "minmax(0, 1fr)", sm: "repeat(2, minmax(0, 1fr))", lg: "minmax(0, 1fr)",
            } }}>
              <TextField
                select
                label="Type de rapport"
                value={kind}
                disabled={exporting}
                onChange={e => { setError(""); setKind(e.target.value as typeof kind); }}
              >
                <MenuItem value="daily">Rapport quotidien</MenuItem>
                <MenuItem value="monthly">Bilan mensuel</MenuItem>
              </TextField>
              <TextField
                key={kind}
                type={daily ? "date" : "month"}
                label={daily ? "Date" : "Mois"}
                value={period}
                disabled={exporting}
                onChange={e => selectPeriod(e.target.value)}
                slotProps={{
                  inputLabel: { shrink: true },
                  htmlInput: { max: shortcuts[0].value },
                }}
              />
              <Stack direction="row" role="group" aria-label="Périodes rapides" sx={{ gap: 1, gridColumn: "1 / -1" }}>
                {shortcuts.map(({ label, value }) => (
                  <Button
                    key={label}
                    aria-pressed={period === value}
                    variant="outlined"
                    disabled={exporting}
                    onClick={() => selectPeriod(value)}
                    sx={{ flex: 1, px: 1, bgcolor: period === value ? "action.selected" : undefined }}
                  >
                    {label}
                  </Button>
                ))}
              </Stack>
              <TextField select label="Contenu" value={scope} disabled={exporting} onChange={e => {
                setError(""); setScope(e.target.value as ReportScope);
              }} sx={{ gridColumn: "1 / -1", "& .MuiSelect-select": { whiteSpace: "normal" } }}>
                {Object.entries(reportScopes).map(([value, { label }]) => <MenuItem key={value} value={value}>{label}</MenuItem>)}
              </TextField>
              {scope === "cafards" && (
                <TextField select label="État du suivi" value={cafardFilter} disabled={exporting}
                  onChange={event => { setError(""); setCafardFilter(event.target.value as CafardReportFilter); }}
                  sx={{ gridColumn: "1 / -1", "& .MuiSelect-select": { whiteSpace: "normal" } }}>
                  {Object.entries(cafardReportFilters).map(([value, label]) => <MenuItem key={value} value={value}>{label}</MenuItem>)}
                </TextField>
              )}
            </Box>
            <Typography variant="body2" color="text.secondary">
              {scope === "resolved" ? "Inclut les réparations des fiches encore ouvertes. Exclut les éléments rouverts avant la fin de la période."
                : scope === "complete" ? "Regroupe par fiche les problèmes en attente en fin de période et les résolutions de la période."
                : scope === "maintenance" ? "Chaque réparation compte séparément, même sur une fiche groupée. Les problèmes en attente sont classés par priorité et ancienneté."
                : scope === "cafards" ? cafardFilter === "open"
                  ? "Une fiche par chambre encore suivie à la date du bilan, avec les interventions les plus récentes en premier. PDF sans photos."
                  : "Historique par chambre jusqu’à la date du bilan, y compris les suivis déjà résolus. PDF sans photos."
                : "Problèmes en attente en fin de période, avec les photos enregistrées jusqu’à cette date."}
            </Typography>
            {valid ? (
              <Box role="status" aria-atomic="true" sx={{ borderTop: 1, borderColor: "divider", pt: 1.5 }}>
                <Typography sx={{ fontWeight: 700 }}>{daily ? "Rapport du " : "Bilan mensuel · "}{periodLabel}</Typography>
                <Typography variant="body2" color="text.secondary">
                  {preview.length} fiche{preview.length > 1 ? "s" : ""}
                  {scope !== "cafards" && <> · {photoTotal} photo{photoTotal > 1 ? "s" : ""} associée{photoTotal > 1 ? "s" : ""}</>}
                </Typography>
              </Box>
            ) : (
              <Alert severity="info">Choisissez une période valide, au plus tard aujourd’hui.</Alert>
            )}
            {valid && scope === "all" && rounds.some(round => !round.completed) && (
              <Alert severity="warning">Des rondes sont encore en brouillon. Terminez-les pour finaliser les constats avant l’export.</Alert>
            )}
            <Button
              disabled={exporting || !valid}
              startIcon={<PictureAsPdfOutlined />}
              variant="contained"
              onClick={() => void exportPdf()}
              sx={{ minHeight: 48 }}
            >
              {exporting ? "Préparation du PDF…" : "Télécharger le PDF"}
            </Button>
            {error && <Alert severity="error">{error}</Alert>}
          </Stack>
        </Paper>

        {valid && (
          <Stack spacing={2} sx={{ minWidth: 0, overflowWrap: "anywhere" }}>
            <Paper component="section" aria-label="Aperçu du PDF" variant="outlined">
              <Box sx={{ p: { xs: 2, sm: 2.5 }, borderBottom: 1, borderColor: "divider" }}>
                <Typography variant="body2" color="primary" sx={{ fontWeight: 700 }}>
                  Aperçu du PDF · {periodLabel}
                </Typography>
                <Typography variant="h6" component="h2">{reportScopes[scope].heading}{cafardInfo && " · " + cafardInfo.selection}</Typography>
                {overview && <>
                  <Typography variant="body2" color="text.secondary">{overview.title}</Typography>
                  <Box component="dl" sx={{ m: 0, mt: 2, display: "grid", gap: 1, gridTemplateColumns: { xs: "repeat(2, minmax(0, 1fr))", md: `repeat(${overview.metrics.length}, minmax(0, 1fr))` } }}>
                    {overview.metrics.map(({ label, count }) => (
                      <Box key={label} sx={{ p: 1.25, borderRadius: 2, bgcolor: "action.hover", display: "flex", flexDirection: "column-reverse", justifyContent: "flex-end",
                        ...(overview.metrics.length === 3 && { "&:first-of-type": { gridColumn: { xs: "1 / -1", md: "auto" } } }) }}>
                        <Typography component="dt" variant="body2">{label}</Typography>
                        <Typography component="dd" variant="h5" sx={{ m: 0, fontWeight: 700, color: "primary.main" }}>{count}</Typography>
                      </Box>
                    ))}
                  </Box>
                  {cafardInfo?.dueRooms && <Alert severity="warning" sx={{ mt: 1.5 }}>{cafardInfo.dueRooms}</Alert>}
                  {overview.notes.map(note => <Typography key={note} variant="body2" sx={{ mt: 1 }}>{note}</Typography>)}
                </>}
              </Box>
              {!preview.length ? (
                <Box sx={{ px: 2, py: 4, textAlign: "center" }}>
                  <Typography sx={{ fontWeight: 700 }}>{cafardInfo?.empty ?? reportScopes[scope].empty}</Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                    Pour voir d’autres fiches, changez la période ou le contenu.
                  </Typography>
                </Box>
              ) : scope === "cafards" && cafardFilter === "open" ? (
                <Box sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 330px), 1fr))", p: 1.5, gap: 1.5, alignItems: "start" }}>
                  {preview.map(row => <OpenCafardPreview key={row.issue.id} row={row} />)}
                </Box>
              ) : preview.map(row => scope === "cafards" ? <CafardHistoryPreview key={row.issue.id} row={row} /> : (
                <Box key={row.issue.id} component="article" sx={{ p: { xs: 2, sm: 2.5 }, "& + article": { borderTop: 1, borderColor: "divider" } }}>
                  <Stack direction="row" sx={{ gap: 1, flexWrap: "wrap", justifyContent: "space-between", alignItems: "center" }}>
                    <Typography component="h3" sx={{ fontWeight: 700 }}>{row.title}</Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ display: "flex", alignItems: "center", gap: 0.75 }}>
                      <PhotoLibraryOutlined fontSize="small" /> {row.photoCount} photo{row.photoCount > 1 ? "s" : ""}
                    </Typography>
                  </Stack>
                  <Typography variant="body2" color={row.unavailable ? "warning.dark" : "text.secondary"} sx={{ mt: 0.5 }}>
                    {reportRowCaption(row, scope)}
                  </Typography>
                  {row.description && row.description !== row.title && (
                    <Typography variant="body2" sx={{ mt: 1, whiteSpace: "pre-wrap" }}>{row.description}</Typography>
                  )}
                </Box>
              ))}
            </Paper>

            {scope === "all" && (
              <Accordion variant="outlined" disableGutters sx={{ "&:before": { display: "none" } }}>
                <AccordionSummary expandIcon={<ExpandMoreRounded />} aria-controls="activity-content" id="activity-heading">
                  <Box component="span">
                    <Typography component="span" sx={{ display: "block", fontWeight: 700 }}>
                      {summary ? "Travaux et interventions du mois" : "Rondes du jour"}
                    </Typography>
                    <Typography component="span" variant="body2" color="text.secondary">
                      Bilan d’activité hors PDF
                    </Typography>
                  </Box>
                </AccordionSummary>
                <AccordionDetails>
                  <Stack spacing={1.5}>
                    {activity.map(item => (
                      <Stack key={item.label} direction="row" sx={{ justifyContent: "space-between", gap: 2 }}>
                        <Typography variant="body2">{item.label}</Typography>
                        <strong>{item.value}</strong>
                      </Stack>
                    ))}
                    {summary ? (
                      summary.interventions.length ? summary.interventions.map(({ issue, event }, index) => (
                        <Box key={index} sx={{ borderTop: 1, borderColor: "divider", pt: 1.5 }}>
                          <Typography sx={{ fontWeight: 700 }}>{issue.title} · {issue.location}</Typography>
                          {summary.unavailable.has(issue.id) && <Typography variant="body2" color="warning.dark">Version historique incomplète.</Typography>}
                          <Typography variant="body2" color="text.secondary">
                            {displayDate(today(new Date(event.at)))} · {event.actor} · {statuses[event.status]}
                          </Typography>
                          <Typography sx={{ mt: 1, whiteSpace: "pre-wrap" }}>{event.note}</Typography>
                        </Box>
                      )) : <Typography color="text.secondary">Aucune intervention consignée</Typography>
                    ) : rounds.length ? rounds.map(round => (
                      <Box key={round.id} sx={{ borderTop: 1, borderColor: "divider", pt: 1.5 }}>
                        <Typography sx={{ fontWeight: 700 }}>{round.area}</Typography>
                        <Typography variant="body2" color="text.secondary">
                          {round.inspector} · {round.completed ? "Terminée" : "Brouillon"} · {round.checks.filter(c => c.result === "anomalie").length} point(s) en anomalie
                        </Typography>
                      </Box>
                    )) : <Typography color="text.secondary">Aucune ronde enregistrée</Typography>}
                  </Stack>
                </AccordionDetails>
              </Accordion>
            )}
          </Stack>
        )}
      </Box>
    </>
  );
}

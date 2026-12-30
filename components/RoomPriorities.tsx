"use client";

import { Alert, Button, Stack, Typography } from "@mui/material";
import { useMemo, useState } from "react";
import { type Issue } from "@/lib/domain";
import { hasObstructedHeater, issueRoom } from "@/lib/roomIssueMatching";
import { IssueDialog } from "./IssueDialog";

/** Separate from the daily quota. A completed visit does not clear a fire risk. */
export function RoomPriorities({ issues }: { issues: Issue[] }) {
  const [selected, setSelected] = useState<Issue | null>(null);
  const hazards = useMemo(() => issues.filter(issue => issueRoom(issue) && hasObstructedHeater(issue))
    .sort((a, b) => issueRoom(a)!.localeCompare(issueRoom(b)!) || a.date.localeCompare(b.date)), [issues]);
  return <>
    {hazards.length > 0 && <Alert severity="error" aria-label="Priorités à contrôler">
      <Typography variant="h6">Risque d’incendie · Suivi technique</Typography>
      <Typography variant="body2">Chauffage encombré. Ouvrez la fiche pour vérifier les observations et les photos. Cette alerte reste active jusqu’à la résolution du problème, même si le contrôle de la chambre est à jour.</Typography>
      <Stack direction="row" useFlexGap sx={{ flexWrap: "wrap", gap: 1, mt: 1 }}>
        {hazards.map(issue => <Button key={issue.id} color="error" variant="outlined" sx={{ minHeight: 44 }}
          onClick={() => setSelected(issue)}>Chambre {issueRoom(issue)}</Button>)}
      </Stack>
    </Alert>}
    {selected && <IssueDialog key={selected.id} issue={selected} onClose={() => setSelected(null)} onOpenExisting={setSelected} />}
  </>;
}

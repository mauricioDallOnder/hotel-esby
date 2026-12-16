"use client";

import { Box, Chip, Paper, Stack, Typography } from "@mui/material";
import { priorities, statuses, type Issue } from "@/lib/domain";

export function PageTitle({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow?: string;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <Stack
      direction={{ xs: "column", sm: "row" }}
      spacing={2}
      sx={{
        mb: { xs: 2, md: 3 },
        justifyContent: "space-between",
        alignItems: { xs: "stretch", sm: "center" },
      }}
    >
      <Box sx={{ minWidth: 0 }}>
        {eyebrow && (
          <Typography
            variant="overline"
            color="primary"
            sx={{ letterSpacing: 2 }}
          >
            {eyebrow}
          </Typography>
        )}
        <Typography
          variant="h4"
          component="h1"
          sx={{ fontSize: { xs: 26, md: 32 }, letterSpacing: -1 }}
        >
          {title}
        </Typography>
        <Typography color="text.secondary" sx={{ mt: 0.5, fontSize: { xs: 14, md: 15 } }}>
          {description}
        </Typography>
      </Box>
      {action}
    </Stack>
  );
}

export function StatCards({
  items,
}: {
  items: {
    label: string;
    value: number | string;
    hint?: string;
    color?: string;
  }[];
}) {
  return (
    <Box
      sx={{
        display: "grid",
        gridTemplateColumns: {
          xs: "repeat(2, minmax(0, 1fr))",
          md: `repeat(${items.length}, minmax(0, 1fr))`,
        },
        gap: 2,
        mb: 3,
      }}
    >
      {items.map((item) => (
        <Paper
          key={item.label}
          elevation={0}
          sx={{ p: { xs: 2, md: 3 }, border: "1px solid", borderColor: "divider", minWidth: 0 }}
        >
          <Typography color="text.secondary" variant="body2">
            {item.label}
          </Typography>
          <Typography
            variant="h3"
            sx={{ my: 1, fontWeight: 700, color: item.color || "primary.main" }}
          >
            {item.value}
          </Typography>
          {item.hint && (
            <Typography variant="caption" color="text.secondary">
              {item.hint}
            </Typography>
          )}
        </Paper>
      ))}
    </Box>
  );
}
export function IssueBadges({
  issue,
}: {
  issue: Pick<Issue, "priority" | "status">;
}) {
  return (
    <Stack sx={{ gap: 1, flexWrap: "wrap" }} direction="row">
      <Chip
        size="small"
        color={
          issue.priority === "critique"
            ? "error"
            : issue.priority === "haute"
            ? "warning"
            : "default"
        }
        label={priorities[issue.priority]}
      />
      <Chip
        size="small"
        variant="outlined"
        color={
          issue.status === "resolu"
            ? "success"
            : issue.status === "en_cours"
            ? "info"
            : "default"
        }
        label={statuses[issue.status]}
      />
    </Stack>
  );
}
export function EmptyState({
  title,
  detail,
}: {
  title: string;
  detail: string;
}) {
  return (
    <Paper
      variant="outlined"
      sx={{ p: 5, textAlign: "center", borderStyle: "dashed" }}
    >
      <Typography variant="h6">{title}</Typography>
      <Typography color="text.secondary" sx={{ mt: 1 }}>
        {detail}
      </Typography>
    </Paper>
  );
}

import {
  categoryLabels, fitsStay, interventionLabels, originLabels, statusLabels,
  type Category, type CollectiveArchiveEntry, type CollectiveStatus, type CollectiveStay, type Intervention, type Observation, type Origin,
} from "./collective";
import { displayDate } from "./domain";

export const periodLabels = {
  today: "Aujourd’hui", week: "Cette semaine", "7": "7 derniers jours", "30": "30 derniers jours",
  "90": "90 derniers jours", arrival: "Depuis l’arrivée", custom: "Période personnalisée",
} as const;
export type CollectivePeriod = keyof typeof periodLabels;
export type CollectiveFilters = {
  period?: CollectivePeriod;
  start?: string;
  end?: string;
  floor?: string;
  room?: string;
  category?: Category;
  origin?: Origin;
  intervention?: Intervention;
  status?: CollectiveStatus;
};
type RoomContext = { stay: CollectiveStay; room: string };
type Frequency = { category: Category; count: number; last: string };
export type CollectiveSummary = {
  rows: Observation[];
  total: number;
  verbal: number;
  pending: number;
  ongoing: number;
  resolved: number;
  today: number;
  week: number;
  first?: string;
  last?: string;
  breakdown: Frequency[];
  text: string;
  periodLabel: string;
  filterLabels: string[];
  multipleCategories: boolean;
};

// Inputs are Paris civil dates. UTC arithmetic here counts calendar days, including 23/25-hour days.
const dateOf = (stamp: string) => stamp.slice(0, 10);
const midnight = (date: string) => Date.parse(date + "T00:00:00Z");
const shift = (date: string, days: number) => dateOf(new Date(midnight(date) + days * 86_400_000).toISOString());
const longDate = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const frenchDate = (at: string) => longDate.format(midnight(dateOf(at))).replace(/^1 /, "1er ");
const dateTime = (at: string) => frenchDate(at) + " à " + at.slice(11, 16).replace(":", " h ");
const validDate = (day?: string): day is string => !!day && Number.isFinite(midnight(day)) && shift(day, 0) === day;

export function weekStart(day: string) {
  return shift(day, -((new Date(midnight(day)).getUTCDay() + 6) % 7));
}

function dateRange(filters: CollectiveFilters, day: string, stay?: CollectiveStay) {
  const period = filters.period ?? "arrival";
  const monday = weekStart(day);
  let start = "";
  let end = day;
  if (period === "custom") {
    if (!validDate(filters.start) || !validDate(filters.end) || filters.start > filters.end || filters.end > day)
      return { monday, start: day, end: "", label: "Période à vérifier" };
    start = filters.start;
    end = filters.end;
  } else if (period === "arrival") {
    // Include subsequent follow-ups, even on an archived stay. Each fact itself must fit a segment.
    start = stay ? dateOf(stay.from) : "";
  } else if (period === "today") start = day;
  else if (period === "week") start = monday;
  else start = shift(day, 1 - Number(period));
  const span = start === end ? displayDate(end) : `${displayDate(start)} – ${displayDate(end)}`;
  const label = !start ? "Toutes les occupations affichées" : period === "custom" ? span : periodLabels[period] + " · " + span;
  return { monday, start, end, label };
}

function selectionLabels({ room, floor, category, origin, intervention, status }: CollectiveFilters): string[] {
  return [
    room && "Lieu des faits · chambre " + room,
    floor && (floor === "1" ? "1er" : floor + "e") + " étage",
    category && "Type · " + categoryLabels[category], origin && "Origine · " + originLabels[origin],
    intervention && "Intervention · " + interventionLabels[intervention], status && "Statut · " + statusLabels[status],
  ].filter((label): label is string => !!label);
}

export type OverviewRow = Observation | CollectiveArchiveEntry;
export type StayScope = "all" | "active" | "archived";

function actions(row: OverviewRow) {
  return [...row.interventions, ...row.followUps.flatMap(item => item.interventions)].filter(action => action !== "none");
}

function inSelection(row: OverviewRow, filters: CollectiveFilters) {
  const { room, floor, category, origin, status, intervention } = filters;
  if ((room && room !== row.room) || (floor && !row.room.startsWith(floor)) ||
      (category && !row.categories.includes(category)) || (origin && origin !== row.origin) ||
      (status && status !== row.status)) return false;
  if (!intervention) return true;
  const performed = actions(row);
  return intervention === "none" ? !performed.length : performed.includes(intervention);
}

const numbers = ["zéro", "un", "deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf", "dix", "onze", "douze"];
const count = (n: number, feminine = false) => n === 1 && feminine ? "une" : numbers[n] ?? String(n);
const list = new Intl.ListFormat("fr-FR", { type: "conjunction" });
const capital = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
type Nouns = [singular: string, plural: string, feminine?: boolean];
function amounts<Key extends string>(events: Key[], names: Record<Key, Nouns>) {
  const counts = new Map<Key, number>();
  for (const event of events) counts.set(event, (counts.get(event) || 0) + 1);
  return list.format([...counts].map(([key, n]) => {
    const [singular, plural, feminine] = names[key];
    return count(n, feminine) + " " + (n === 1 ? singular : plural);
  }));
}

function originText(rows: Observation[]) {
  const names: Record<Origin, Nouns> = {
    direct: ["constatation directe", "constatations directes", true],
    resident: ["signalement d’un résident", "signalements de résidents"],
    staff: ["signalement d’un membre du personnel", "signalements du personnel"],
    management: ["signalement de la direction", "signalements de la direction"],
    other: ["observation d’une autre origine", "observations d’une autre origine", true],
  };
  return (rows.length === 1 ? "Il s’agit d’" : "On compte ") + amounts(rows.map(row => row.origin), names) + ".";
}

function interventionText(rows: Observation[]) {
  const performed = rows.flatMap(actions);
  const items = amounts(performed.filter(action => action !== "management"), {
    verbal: ["rappel verbal", "rappels verbaux"],
    rules: ["rappel du règlement intérieur", "rappels du règlement intérieur"],
    family: ["échange avec la famille", "échanges avec la famille"],
    other: ["autre intervention", "autres interventions", true],
  });
  const informed = performed.filter(action => action === "management").length;
  return [
    items && "L’équipe a consigné " + items + ".",
    informed && "La direction a été informée " + count(informed, true) + " fois.",
  ].filter(Boolean).join(" ");
}

function statusText({ resolved, ongoing, pending }: CollectiveSummary) {
  const states = [
    resolved && (resolved === 1 ? "une situation est marquée comme résolue" : count(resolved) + " situations sont marquées comme résolues"),
    ongoing && (ongoing === 1 ? "une situation est en cours" : count(ongoing) + " situations sont en cours"),
    pending && (pending === 1 ? "une situation reste à suivre" : count(pending) + " situations restent à suivre"),
  ].filter((part): part is string => !!part);
  return "À ce jour, " + list.format(states) + ".";
}

const topics: Partial<Record<Category, string>> = {
  noise: "des nuisances sonores", children: "la présence d’enfants dans les couloirs", running: "des courses dans les couloirs",
  shouting: "des cris ou des disputes", incivility: "des incivilités", disrespect: "des propos irrespectueux",
  rules: "le non-respect du règlement intérieur", quiet: "le non-respect des horaires de tranquillité",
  damage: "des dégradations", cleanliness: "des problèmes de propreté", clutter: "l’encombrement des parties communes",
  conflict: "des conflits entre résidents", aggression: "un comportement agressif", other: "un autre sujet",
};

function themes(summary: CollectiveSummary) {
  const { breakdown, total, rows } = summary;
  // A reported improvement stays a report, even when its category is named "Amélioration constatée".
  const improvement = rows.find(row => row.categories.includes("improvement"));
  const facts = breakdown.filter(item => item.category !== "improvement");
  const topic = (category: Category, n: number) => category === "absence"
    ? (n === 1 ? "une absence de l’hôtel" : "des absences de l’hôtel")
    : topics[category] || "la rubrique « " + categoryLabels[category] + " »";
  const main = facts.slice(0, 3);
  const mentions = main.map(({ category, count: n }, index) => {
    const subject = count(n, true) + (index ? "" : n === 1 ? " observation" : " observations");
    const verb = index === 1 ? n === 1 ? " porte sur " : " portent sur " : n === 1 ? " concerne " : " concernent ";
    return subject + verb + topic(category, n);
  });
  const text = total === 1 ? "L’observation concerne " + list.format(main.map(item => topic(item.category, item.count)))
    : capital(list.format(mentions));
  return [
    main.length && text + ".",
    improvement && "Une amélioration a été " + (improvement.origin === "direct" ? "constatée" : "signalée") +
      " le " + frenchDate(improvement.occurredAt) + ".",
  ].filter(Boolean).join(" ");
}

function recurrence(rows: Observation[], breakdown: Frequency[]) {
  for (const { category, count: n } of breakdown) {
    if (n < 2 || category === "improvement" || category === "other") continue;
    const related = rows.filter(row => row.categories.includes(category));
    let reminder = "";
    for (const row of related) {
      if (row.interventions.includes("verbal") && row.occurredAt > reminder) reminder = row.occurredAt;
      for (const follow of row.followUps)
        if (follow.interventions.includes("verbal") && follow.at > reminder) reminder = follow.at;
    }
    const after = reminder && related.filter(row => row.occurredAt > reminder).length;
    if (after) return `Dans la catégorie « ${categoryLabels[category]} », ` +
      (after === 1 ? "une observation est postérieure" : count(after) + " observations sont postérieures") +
      " au rappel verbal du " + dateTime(reminder) + ".";
  }
  return "";
}

// Compare complete, consecutive weeks within the selection, never an unfinished day
// or a period before the stay. A count is not evidence that behaviour has changed.
function compareWeeks(rows: Observation[], stay: CollectiveStay, start: string, end: string, day: string) {
  const firstDay = shift(dateOf(stay.from), stay.from.endsWith("T00:00") ? 0 : 1);
  const from = firstDay > start ? firstDay : start;
  const to = stay.until && dateOf(stay.until) <= end ? shift(dateOf(stay.until), -1) : end === day ? shift(day, -1) : end;
  const days = Math.floor(((midnight(to) - midnight(from)) / 86_400_000 + 1) / 14) * 7;
  if (days < 7) return "";
  const first = shift(to, 1 - 2 * days);
  const second = shift(to, 1 - days);
  const earlier = rows.filter(row => row.occurredAt >= first && row.occurredAt < second).length;
  const later = rows.filter(row => row.occurredAt >= second && dateOf(row.occurredAt) <= to).length;
  if (!earlier || !later) return "";
  const segment = (n: number, a: string, b: string) =>
    count(n, true) + (n === 1 ? " observation" : " observations") + " du " + displayDate(a) + " au " + displayDate(b);
  return "On dénombre " + segment(earlier, first, shift(second, -1)) + " et " + segment(later, second, to) + ".";
}

function narrative(summary: CollectiveSummary, filters: CollectiveFilters, day: string, start: string, end: string, context?: RoomContext) {
  const { rows, total, first, last, breakdown, filterLabels } = summary;
  const sinceArrival = context && (!filters.period || filters.period === "arrival");
  if (!total || !first || !last) {
    if (sinceArrival && !filterLabels.length) return "Aucune observation enregistrée pour cette occupation.";
    return "Aucune observation enregistrée sur la période sélectionnée.";
  }

  const when = sinceArrival ? "Depuis le début du suivi le " + frenchDate(start)
    : !start ? "Sur l’ensemble de la sélection"
    : start === end ? "Le " + frenchDate(start) : "Du " + frenchDate(start) + " au " + frenchDate(end);
  const scope = context ? " pour le séjour associé à la chambre " + context.room : "";
  const amount = total === 1 ? "une observation a été enregistrée" : count(total) + " observations ont été enregistrées";
  const dates = total === 1 ? "Elle date du " + dateTime(last) + "."
    : "La première date du " + dateTime(first) + " et la dernière du " + dateTime(last) + ".";
  const paragraph = (...parts: string[]) => parts.filter(Boolean).join(" ");
  return [
    filterLabels.length && "Sélection · " + filterLabels.join(" · "),
    paragraph(when + ", " + amount + scope + ".", dates, originText(rows)),
    paragraph(themes(summary), context ? recurrence(rows, breakdown) : ""),
    paragraph(interventionText(rows), statusText(summary)),
    context && compareWeeks(rows, context.stay, start, end, day),
  ].filter(Boolean).join("\n\n");
}

// Dates refer to the events. Later follow-ups are excluded, but status is current.
function selectRows<T extends OverviewRow>(observations: readonly T[], filters: CollectiveFilters,
  { start, end }: ReturnType<typeof dateRange>, context?: RoomContext) {
  const rows: T[] = [];
  const related = !context || context.stay.segments.some(segment => segment.room === context.room);
  for (const row of observations) {
    if (context && (!related || row.stayId !== context.stay.id || !fitsStay(context.stay, row.room, row.occurredAt))) continue;
    if (row.occurredAt < start || dateOf(row.occurredAt) > end) continue;
    const followUps = row.followUps.filter(item => item.at >= row.occurredAt && dateOf(item.at) <= end)
      .sort((a, b) => a.at.localeCompare(b.at));
    const selected = { ...row, followUps };
    if (inSelection(selected, filters)) rows.push(selected);
  }
  rows.sort((a, b) => b.occurredAt.localeCompare(a.occurredAt) || b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
  return rows;
}

function totals(rows: readonly OverviewRow[], day: string, monday: string) {
  const result = { pending: 0, ongoing: 0, resolved: 0, today: 0, week: 0 };
  for (const row of rows) {
    result[row.status]++;
    if (dateOf(row.occurredAt) === day) result.today++;
    if (row.occurredAt >= monday) result.week++;
  }
  return result;
}

/** Keep the index separate from full observations in individual summaries and exports. */
export function collectiveOverview(observations: readonly Observation[], archives: readonly CollectiveArchiveEntry[],
  scope: StayScope, filters: CollectiveFilters, day: string) {
  const range = dateRange(filters, day);
  const all = selectRows([...observations, ...archives], filters, range);
  const archived = all.filter(row => "until" in row).length;
  const counts = { all: all.length, active: all.length - archived, archived };
  const rows = scope === "all" ? all : all.filter(row => ("until" in row) === (scope === "archived"));
  return { rows, counts, ...totals(rows, day, range.monday) };
}

export function collectiveSummary(observations: readonly Observation[], filters: CollectiveFilters, day: string, context?: RoomContext): CollectiveSummary {
  const range = dateRange(filters, day, context?.stay);
  const { start, end, monday, label } = range;
  const rows = selectRows(observations, filters, range, context);

  const frequencies = new Map<Category, Frequency>();
  const result: CollectiveSummary = {
    rows, total: rows.length, verbal: 0, ...totals(rows, day, monday),
    first: rows.at(-1)?.occurredAt, last: rows[0]?.occurredAt, breakdown: [], text: "",
    periodLabel: label, filterLabels: selectionLabels(filters), multipleCategories: false,
  };
  for (const row of rows) {
    result.verbal += actions(row).filter(action => action === "verbal").length;
    const categories = new Set(row.categories);
    if (categories.size > 1) result.multipleCategories = true;
    for (const category of categories) {
      const current = frequencies.get(category);
      if (current) current.count++;
      else frequencies.set(category, { category, count: 1, last: row.occurredAt });
    }
  }
  result.breakdown = [...frequencies.values()].sort((a, b) => b.count - a.count || b.last.localeCompare(a.last));
  result.text = narrative(result, filters, day, start, end, context);
  return result;
}

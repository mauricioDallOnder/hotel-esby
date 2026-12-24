export const activeCategoryLabels = {
  noise: "Nuisances sonores", children: "Enfants dans les couloirs", running: "Courses dans les couloirs",
  shouting: "Cris et disputes", incivility: "Incivilités", disrespect: "Propos irrespectueux",
  rules: "Non-respect du règlement intérieur", quiet: "Non-respect des horaires de tranquillité",
  damage: "Dégradations", cleanliness: "Problèmes de propreté", clutter: "Encombrement des parties communes",
  conflict: "Conflits entre résidents", aggression: "Comportement agressif", absence: "Absence de l’hôtel", other: "Autre",
} as const;
// Preserve the meaning of older observations without offering the retired type for new ones.
export const categoryLabels = { ...activeCategoryLabels, improvement: "Amélioration constatée" } as const;
export const originLabels = {
  direct: "Constatation directe", resident: "Signalement d’un résident",
  staff: "Signalement d’un membre du personnel", management: "Signalement de la direction", other: "Autre",
} as const;
export const interventionLabels = {
  none: "Aucune intervention", verbal: "Rappel verbal", rules: "Rappel du règlement intérieur",
  family: "Échange avec la famille", management: "Direction informée", other: "Autre",
} as const;
export const statusLabels = { pending: "À suivre", ongoing: "En cours", resolved: "Résolu" } as const;

export type Category = keyof typeof categoryLabels;
export type Origin = keyof typeof originLabels;
export type Intervention = keyof typeof interventionLabels;
export type CollectiveStatus = keyof typeof statusLabels;
export type FollowUp = {
  id: string; at: string; actor: string; notes: string; status: CollectiveStatus; interventions: Intervention[];
};
export type ObservationFields = {
  room: string; occurredAt: string; categories: Category[]; origin: Origin; description: string;
  interventions: Intervention[]; status: CollectiveStatus;
};
export type Observation = ObservationFields & {
  id: string; stayId: string; actor: string; createdAt: string; updatedAt: string; version: number;
  resolvedAt?: string; followUps: FollowUp[];
};
export type CollectiveStay = {
  id: string; rooms: string[]; from: string; until?: string;
  segments: {room: string; from: string; until?: string}[];
};
export type CollectiveArchiveEntry = Pick<Observation,
  "id" | "stayId" | "room" | "occurredAt" | "createdAt" | "categories" | "origin" | "interventions" | "status"> & {
  rooms: string[]; from: string; until: string;
  followUps: Pick<FollowUp, "at" | "interventions">[];
};
export type CollectiveData = {
  stays: CollectiveStay[]; observations: Observation[]; vacant: string[]; unverified: string[];
  archiveIndex?: CollectiveArchiveEntry[];
  actor: string; direction: boolean;
};
export type CollectiveReview = {
  candidate?: { id: string; from: string; confirmed: boolean; previousId?: string };
  archives: CollectiveStay[];
};
export type CollectiveRequest = CollectiveCommand | { type: "list"; room?: string; includeArchives?: true }
  | { type: "review"; room: string }
  | { type: "verify"; room: string; id: string; previousId?: string; expectedLink?: string }
  | { type: "archive"; stayId: string }
  | { type: "export"; stayId: string; versions: { id: string; version: number }[] };
export type CollectiveCommand =
  | ({type: "create"; id: string; stayId: string} & ObservationFields)
  | ({type: "edit"; id: string; version: number} & ObservationFields)
  | {type: "follow"; id: string; version: number; notes: string; interventions: Intervention[]; status: CollectiveStatus}
  | {type: "resolve" | "delete"; id: string; version: number};

const parisClock = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit",
  hourCycle: "h23", hour: "2-digit", minute: "2-digit",
});
/** Same civil minute as the Paris hotel register and datetime-local fields, regardless of device zone. */
export function parisNow(date = new Date()) {
  return parisClock.format(date).replace(" ", "T");
}
export function fitsStay(stay: CollectiveStay, room: string, at: string) {
  return stay.segments.some(segment => segment.room === room && segment.from <= at && (!segment.until || at < segment.until));
}

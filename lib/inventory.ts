export const inventoryKindLabels = { microwave: "Micro-ondes", fridge: "Réfrigérateur" } as const;
export type InventoryKind = keyof typeof inventoryKindLabels;

export const receptionLocation = "reception";
export const inventoryNotesLimit = 1000;

export function inventoryLocationLabel(room: string | null): string {
  if (room === receptionLocation) return "Réception";
  return room ? `Chambre ${room}` : "Réserve";
}

type Placement = { at: string; room: string | null; actor: string; notes?: string };
export type InventoryItem = {
  id: string;
  number: string;
  kind: InventoryKind;
  room: string | null;
  version: number;
  history: Placement[];
};
export type InventoryRecord = Omit<InventoryItem, "history"> & {
  photoId: string;
  history: (Placement & { operationId: string; hash: string })[];
};
type Destination = Pick<Placement, "room" | "actor" | "notes"> & { id: string };
export type InventoryCommand =
  | (Destination & { action: "create"; kind: InventoryKind; photoData: string })
  | (Destination & { action: "move"; operationId: string; expectedVersion: number });

type Plan = { record: InventoryRecord; replay: boolean } | { error: string; code: number };

// Called inside the same critical section as the write, by Node and Apps Script.
export function planInventory(records: InventoryRecord[], command: InventoryCommand, hash: string, at: string): Plan {
  const current = records.find(item => item.id === command.id);
  const operationId = command.action === "create" ? command.id : command.operationId;
  const accepted = current?.history.find(event => event.operationId === operationId);
  if (current && accepted) {
    return accepted.hash === hash ? { record: current, replay: true }
      : { error: "Cette demande a déjà été enregistrée avec un contenu différent.", code: 409 };
  }
  const event = { at, room: command.room, actor: command.actor, operationId, hash,
    ...(command.notes && { notes: command.notes }) };
  if (command.action === "create") {
    if (current) return { error: "Cet équipement existe déjà.", code: 409 };
    const sequence = records.reduce((max, item) => Math.max(max, Number(item.number.slice(4))), 0) + 1;
    const number = "INV-" + String(sequence).padStart(4, "0");
    return { replay: false, record: { id: command.id, number, kind: command.kind, room: command.room,
      version: 1, photoId: "", history: [event] } };
  }
  if (!current) return { error: "Équipement introuvable.", code: 404 };
  if (current.version !== command.expectedVersion) return { error: "Cet équipement a été déplacé. Actualisez sa fiche.", code: 409 };
  if (current.room === command.room) return { error: "Cet équipement se trouve déjà à cet emplacement.", code: 409 };
  return { replay: false, record: { ...current, room: command.room, version: current.version + 1, history: [...current.history, event] } };
}

export function publicInventoryItem(record: InventoryRecord): InventoryItem {
  return { id: record.id, number: record.number, kind: record.kind, room: record.room, version: record.version,
    history: record.history.map(({ at, room, actor, notes }) => ({ at, room, actor, ...(notes && { notes }) })) };
}

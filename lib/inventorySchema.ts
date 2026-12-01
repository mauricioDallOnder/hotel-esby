import { z } from "zod";
import { roomSchema } from "./rooms";
import { inventoryNotesLimit, receptionLocation } from "./inventory";

const identity = { id: z.uuid(), actor: z.string().trim().min(1, "Indiquez votre nom.").max(200) };
const revision = { operationId: z.uuid(), expectedVersion: z.number().int().positive() };
const commissionedOn = z.iso.date("Indiquez une date de mise en service valide.").nullable();
const destination = {
  ...identity,
  room: z.union([z.literal(receptionLocation), roomSchema]).nullable(),
  notes: z.string().trim().max(inventoryNotesLimit).transform(value => value || undefined).optional(),
};
export const inventoryCommandSchema = z.discriminatedUnion("action", [
  z.object({ ...destination, action: z.literal("create"), kind: z.enum(["microwave", "fridge"]),
    commissionedOn: commissionedOn.optional(),
    photoData: z.string().max(500_000).regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/, "Ajoutez une photo JPEG.") }).strict(),
  z.object({ ...destination, action: z.literal("move"), ...revision }).strict(),
  z.object({ ...identity, action: z.literal("setCommissionedOn"), ...revision, commissionedOn }).strict(),
]);

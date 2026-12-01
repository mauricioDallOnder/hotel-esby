import { z } from "zod";
import { roomSchema } from "./rooms";

const destination = { id: z.uuid(), actor: z.string().trim().min(1, "Indiquez votre nom.").max(200), room: roomSchema.nullable() };
export const inventoryCommandSchema = z.discriminatedUnion("action", [
  z.object({ ...destination, action: z.literal("create"), kind: z.enum(["microwave", "fridge"]),
    photoData: z.string().max(500_000).regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/, "Ajoutez une photo JPEG.") }).strict(),
  z.object({ ...destination, action: z.literal("move"), operationId: z.uuid(), expectedVersion: z.number().int().positive() }).strict(),
]);

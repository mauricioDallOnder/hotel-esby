import { z } from "zod";
import { roomSchema } from "./rooms";
import { categoryLabels, interventionLabels, originLabels, parisNow, statusLabels } from "./collective";

const id = z.uuid();
const version = z.number().int().positive();
const revision = { id, version };
const unique = (values: string[]) => new Set(values).size === values.length;
const choice = <T extends string>(labels: Record<T, string>) => z.enum(Object.keys(labels) as [T, ...T[]]);
const interventions = z.array(choice(interventionLabels)).min(1).max(Object.keys(interventionLabels).length)
  .refine(items => unique(items) && (!items.includes("none") || items.length === 1));
const status = choice(statusLabels);
const text = z.string().trim().max(3000).refine(value => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(value));
const fields = {
  room: roomSchema,
  occurredAt: z.iso.datetime({ local: true, precision: -1 }).refine(value => {
    // A wall-clock minute in Paris must exist (including the spring clock change).
    return ["+01:00", "+02:00"].some(offset => {
      const date = new Date(value + offset);
      return Number.isFinite(date.getTime()) && parisNow(date) === value;
    });
  }),
  categories: z.array(choice(categoryLabels)).min(1).max(Object.keys(categoryLabels).length).refine(unique),
  origin: choice(originLabels), description: text, interventions, status,
};
export const collectiveSchema = z.discriminatedUnion("type", [
  z.strictObject({type:z.literal("list"), room:roomSchema.optional(), includeArchives:z.literal(true).optional()})
    .refine(command => !command.includeArchives || command.room === undefined),
  z.strictObject({type:z.literal("review"), room:roomSchema}),
  z.strictObject({type:z.literal("verify"), room:roomSchema, id, previousId:id.optional(), expectedLink:id.optional()}),
  z.strictObject({type:z.literal("archive"), stayId:id}),
  z.strictObject({type:z.literal("export"), stayId:id, versions:z.array(z.strictObject(revision)).max(50000)}),
  z.strictObject({type:z.literal("create"), id, stayId:id, ...fields}),
  z.strictObject({type:z.literal("edit"), ...revision, ...fields}),
  z.strictObject({type:z.literal("follow"), ...revision, notes:text.refine(Boolean), status, interventions}),
  z.strictObject({type:z.literal("resolve"), ...revision}),
  z.strictObject({type:z.literal("delete"), ...revision}),
]);

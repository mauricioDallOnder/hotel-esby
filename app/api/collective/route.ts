import { collectiveIdentity } from "@/lib/auth";
import { collectiveSchema } from "@/lib/collectiveSchema";
import { DomainError } from "@/lib/domain";
import { readBody } from "@/lib/http";
import { collectiveOperation } from "@/lib/storage";

export const runtime = "nodejs";
export const maxDuration = 60;
const headers = { "Cache-Control":"private, no-store", Vary:"Cookie" };

export async function POST(request: Request) {
  try {
    const actor = await collectiveIdentity(request);
    const parsed = collectiveSchema.safeParse(await readBody(request, 3_000_000));
    if (!parsed.success) throw new DomainError("Vérifiez la date, la chambre et les champs saisis.", 400);
    const archiveIndex = parsed.data.type === "list" && parsed.data.includeArchives;
    if (!actor.direction && (archiveIndex || ["review", "verify", "archive", "edit", "delete"].includes(parsed.data.type)))
      throw new DomainError("Accès réservé à la direction.", 403);
    return Response.json(await collectiveOperation(parsed.data, actor), {headers});
  } catch (error) {
    // No raw exception logs: validators and transport errors can include the submitted text.
    if (error instanceof DomainError || (error instanceof Error && "registerError" in error && "code" in error))
      return Response.json({error:error.message}, {status:Number(error.code), headers});
    return Response.json({error:"Le registre est indisponible. Réessayez dans quelques instants."}, {status:503, headers});
  }
}

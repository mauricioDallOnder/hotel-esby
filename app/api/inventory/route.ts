import { requireAuth } from "@/lib/auth";
import { errorResponse, readBody } from "@/lib/http";
import { listInventory, executeInventory } from "@/lib/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  try {
    await requireAuth(request);
    return Response.json({ items: await listInventory() }, { headers });
  } catch (error) { return errorResponse(error); }
}

export async function POST(request: Request) {
  try {
    await requireAuth(request);
    const item = await executeInventory(await readBody(request, 510_000));
    return Response.json({ item }, { headers });
  } catch (error) { return errorResponse(error); }
}

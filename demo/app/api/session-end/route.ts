// POST /api/session-end — stops the visitor's sandbox. Only POST is exported.
import { runtimeSessionDeps, guarded } from "@/server/runtime";
import { closeSession } from "@/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

export function POST(request: Request): Promise<Response> {
  return guarded(async () => closeSession(request, await runtimeSessionDeps()));
}

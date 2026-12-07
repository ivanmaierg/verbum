// POST /api/session — starts one sandbox for the visitor. Only POST is
// exported: every other method gets 405.
import { runtimeSessionDeps, guarded } from "@/server/runtime";
import { createSession } from "@/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

export function POST(request: Request): Promise<Response> {
  return guarded(async () => createSession(request, await runtimeSessionDeps()));
}

// GET /bible/<session key>/<path> — the gate of the Bible API proxy: what a
// sandbox calls. Only GET is exported.
import { bibleGate } from "@/server/bible";
import { runtimeBibleDeps, guarded } from "@/server/runtime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export function GET(request: Request): Promise<Response> {
  return guarded(async () => bibleGate(request, await runtimeBibleDeps()));
}

// GET /bible-cache/<path> — asks the Bible API; the CDN keeps the answer
// (the CDN-Cache-Control header of the response). Only GET is exported.
import { bibleCache } from "@/server/bible";
import { runtimeBibleDeps, guarded } from "@/server/runtime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export function GET(request: Request): Promise<Response> {
  return guarded(async () => bibleCache(request, await runtimeBibleDeps()));
}

import { type NextRequest, NextResponse } from "next/server";
import { getRequestUser } from "@/lib/supabaseServer";
import { fetchTalentDocument, getTalentSupabaseAdmin } from "@/lib/talentOnboarding/server";
import type { StructuredResume } from "@/lib/resumes/schema";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ documentId: string }> };

const noStore = (body: unknown, init?: ResponseInit) => {
  const headers = new Headers(init?.headers);
  headers.set("Cache-Control", "private, no-store");
  return NextResponse.json(body, { ...init, headers });
};

/**
 * The changes Harper made to a resume, each as it was applied with the reason Harper gave (`change_log`), and the
 * resume a copy started from. Nothing here compares texts: the list is what was changed.
 */
export async function GET(req: NextRequest, context: RouteContext) {
  const user = await getRequestUser(req);
  if (!user) return noStore({ error: "Unauthorized" }, { status: 401 });
  const { documentId } = await context.params;
  const admin = getTalentSupabaseAdmin();
  try {
    const document = await fetchTalentDocument({ admin, userId: user.id, documentId: String(documentId ?? "").trim() });
    if (!document || document.kind !== "resume") return noStore({ error: "Document not found" }, { status: 404 });
    const structured = (document as { structured_content?: unknown }).structured_content as Partial<StructuredResume> | null;
    const changes = Array.isArray(structured?.change_log) ? structured.change_log : [];
    const baseId = Array.isArray(structured?.source_document_ids) ? structured.source_document_ids[0] : undefined;
    // The source may have been deleted since; it is still the one this version was copied from.
    const base = changes.length && baseId ? await fetchTalentDocument({ admin, userId: user.id, documentId: baseId, includeDeleted: true }) : null;
    return noStore({
      document: { id: document.id, fileName: document.file_name, revision: document.revision ?? null },
      base: base ? { id: base.id, fileName: base.file_name } : null,
      changes,
      targetRole: structured?.target_role ?? null,
    });
  } catch (error) {
    console.error("[career-document-changes] could not read", { documentId, error: String((error as Error)?.message ?? error) });
    return noStore({ error: "Could not read the document" }, { status: 500 });
  }
}

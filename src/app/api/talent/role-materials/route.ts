import { type NextRequest, NextResponse } from "next/server";
import { getRequestUser } from "@/lib/supabaseServer";
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/server";
import { readTalentSharedRoles } from "@/lib/career/roleMaterials/talentSharing";

export const runtime = "nodejs";

const headers = { "Cache-Control": "private, no-store" };

/** What companies currently hold of the owner's materials: for one Role (`roleId`), or every Role holding one document (`documentId`). */
export async function GET(req: NextRequest) {
  const user = await getRequestUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers });
  const roleId = req.nextUrl.searchParams.get("roleId")?.trim() || undefined;
  const documentId = req.nextUrl.searchParams.get("documentId")?.trim() || undefined;
  if (!roleId && !documentId)
    return NextResponse.json({ error: "roleId or documentId is required" }, { status: 400, headers });
  try {
    const roles = await readTalentSharedRoles({ admin: getTalentSupabaseAdmin(), userId: user.id, roleId });
    return NextResponse.json({
      roles: documentId ? roles.filter(role => role.documents.some(document => document.id === documentId)) : roles,
    }, { headers });
  } catch (error) {
    console.error("[talent-role-materials] could not read", { roleId, documentId, error: String((error as Error)?.message ?? error) });
    return NextResponse.json({ error: "Failed to read shared materials" }, { status: 500, headers });
  }
}

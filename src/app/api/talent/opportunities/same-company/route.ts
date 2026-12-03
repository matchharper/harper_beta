import { NextRequest, NextResponse } from "next/server";
import { fetchCompanyJobsPage } from "@/lib/career/companyJobs.server";
import { isPostingRoleId } from "@/lib/career/postingLinks";
import { getRequestUser } from "@/lib/supabaseServer";
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/admin";

export async function GET(req: NextRequest) {
  try {
    const user = await getRequestUser(req);
    if (!user)
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const params = req.nextUrl.searchParams;
    const companyDbId = params.has("companyDbId")
      ? Number(params.get("companyDbId"))
      : null;
    const companyWorkspaceId = params.get("companyWorkspaceId") || null;
    const roleId = params.get("roleId") || null;
    const offset = Number(params.get("offset") ?? 0);
    if (
      (companyDbId === null && !companyWorkspaceId && !roleId) ||
      (companyDbId !== null &&
        (!Number.isSafeInteger(companyDbId) || companyDbId <= 0)) ||
      (companyWorkspaceId !== null && !isPostingRoleId(companyWorkspaceId)) ||
      (roleId !== null && !isPostingRoleId(roleId)) ||
      !Number.isSafeInteger(offset) ||
      offset < 0
    ) {
      return NextResponse.json(
        { error: "Invalid company, role, or offset" },
        { status: 400 }
      );
    }
    const page = await fetchCompanyJobsPage({
      admin: getTalentSupabaseAdmin(),
      companyDbId,
      companyWorkspaceId,
      roleId,
      offset,
      titleQuery: params.get("q"),
      userId: user.id,
      locale:
        params.get("locale") ?? req.cookies.get("NEXT_LOCALE")?.value ?? null,
    });
    return NextResponse.json(page);
  } catch (error) {
    console.error("[career:company-jobs]", error);
    return NextResponse.json(
      { error: "Failed to load company jobs" },
      { status: 500 }
    );
  }
}

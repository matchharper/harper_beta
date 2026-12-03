import { NextRequest, NextResponse } from "next/server";
import { fetchCompanyProfile } from "@/lib/career/companyProfile";
import { resolveCompanyWorkspaceId } from "@/lib/career/resources/companyData";
import { getRequestUser } from "@/lib/supabaseServer";
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/server";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A company's headcount, hiring, funding and people, by its directory entry
 * (companyDbId) or by an opportunity (kind role or company_workspace, and id).
 * An opportunity's employer is resolved under the viewer's access.
 */
export async function GET(req: NextRequest) {
  try {
    const user = await getRequestUser(req);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const params = req.nextUrl.searchParams;
    const companyDbId = Math.floor(Number(params.get("companyDbId") ?? ""));
    if (Number.isFinite(companyDbId) && companyDbId > 0) {
      const profile = await fetchCompanyProfile({
        companyDbId,
        talentId: user.id,
      });
      return NextResponse.json({ ok: true, profile });
    }

    const kind = params.get("kind");
    const id = String(params.get("id") ?? "").trim();
    if ((kind !== "role" && kind !== "company_workspace") || !UUID_PATTERN.test(id)) {
      return NextResponse.json(
        { error: "companyDbId, or kind and id, is required" },
        { status: 400 }
      );
    }
    const companyWorkspaceId = await resolveCompanyWorkspaceId(
      { admin: getTalentSupabaseAdmin(), userId: user.id },
      { kind, id }
    );
    const profile = companyWorkspaceId
      ? await fetchCompanyProfile({ companyWorkspaceId, talentId: user.id })
      : null;
    return NextResponse.json({ ok: true, profile });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to load company profile",
      },
      { status: 500 }
    );
  }
}

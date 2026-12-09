import { NextRequest, NextResponse } from "next/server";
import { contactEmailUsable, readCompanyContacts } from "@/lib/career/companies/contacts";
import { getRequestUser } from "@/lib/supabaseServer";
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/server";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The people Harper found to contact at a company, for its detail page: name, title and whether their mailbox was
 * checked. The address itself stays on the server; Harper uses it when it writes the mail (read_companies).
 */
export async function GET(req: NextRequest) {
  try {
    const user = await getRequestUser(req);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const companyWorkspaceId = String(req.nextUrl.searchParams.get("companyWorkspaceId") ?? "").trim();
    if (!UUID_PATTERN.test(companyWorkspaceId)) {
      return NextResponse.json({ error: "companyWorkspaceId is required" }, { status: 400 });
    }
    const contacts = (await readCompanyContacts(getTalentSupabaseAdmin(), [companyWorkspaceId])).get(companyWorkspaceId) ?? [];
    return NextResponse.json({
      ok: true,
      contacts: contacts.map((contact) => ({
        name: contact.name,
        title: contact.title,
        role: contact.role,
        emailChecked: contactEmailUsable(contact),
      })),
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to load company contacts" },
      { status: 500 }
    );
  }
}

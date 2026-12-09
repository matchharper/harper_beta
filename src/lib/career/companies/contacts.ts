import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";

/**
 * The people to contact at a company, found ahead of time (scripts/companyContacts/findContacts.ts) and kept per
 * company in `company_contacts` for every person Harper helps (CTA plan, '이메일 수집 전략':
 * https://app.notion.com/p/42f7277d26df806e9005f6bd483bc7a3). The addresses come from vendors, not public pages, so
 * they stay out of the shared public research (`company_datas`). Harper reads them with the company
 * (read_companies) to write and send the first mail from the person's own Gmail; the detail page shows the name,
 * title and whether the mailbox was checked, never the address.
 */
export type CompanyContact = {
  companyWorkspaceId: string;
  name: string;
  title: string | null;
  role: string | null;
  linkedinUrl: string | null;
  email: string | null;
  emailVerdict: string | null;
  emailCheckedAt: string | null;
};

type Row = Record<string, any>;

/** No table yet (the migration is not applied): no contacts, not a failure. */
const MISSING_TABLE = /company_contacts|42P01|PGRST205/;

/** The contacts kept for these companies, CEO first, then CTO, then the rest. */
export async function readCompanyContacts(admin: TalentAdminClient, companyWorkspaceIds: readonly string[]) {
  const ids = [...new Set(companyWorkspaceIds.filter(Boolean))];
  const byCompany = new Map<string, CompanyContact[]>();
  if (!ids.length) return byCompany;
  const { data, error } = await (admin.from("company_contacts" as never) as any)
    .select("company_workspace_id,name,title,role,linkedin_url,email,email_verdict,email_checked_at")
    .in("company_workspace_id", ids);
  if (error) {
    if (MISSING_TABLE.test(`${error.code ?? ""} ${error.message ?? ""}`)) return byCompany;
    throw new Error(error.message);
  }
  const order = (row: Row) => (row.role === "ceo" ? 0 : row.role === "cto" ? 1 : 2);
  for (const row of [...((data ?? []) as Row[])].sort((a, b) => order(a) - order(b))) {
    const id = String(row.company_workspace_id);
    const list = byCompany.get(id) ?? [];
    list.push({
      companyWorkspaceId: id,
      name: String(row.name),
      title: row.title ?? null,
      role: row.role ?? null,
      linkedinUrl: row.linkedin_url ?? null,
      email: row.email ?? null,
      emailVerdict: row.email_verdict ?? null,
      emailCheckedAt: row.email_checked_at ?? null,
    });
    byCompany.set(id, list);
  }
  return byCompany;
}

/** A mailbox the check said takes mail: the only address Harper may send to. */
export const contactEmailUsable = (contact: Pick<CompanyContact, "email" | "emailVerdict">) =>
  Boolean(contact.email) && contact.emailVerdict === "valid";

/** One line for Harper: who, their title and LinkedIn, and the address with when its mailbox was checked. */
export function formatCompanyContacts(contacts: readonly CompanyContact[] | undefined) {
  if (!contacts?.length) return "";
  const people = contacts.map((contact) => {
    const address = contact.email
      ? `${contact.email} (mailbox ${contact.emailVerdict ?? "not checked"}${contact.emailCheckedAt ? ` ${contact.emailCheckedAt.slice(0, 10)}` : ""})`
      : "no address found";
    return [contact.name, contact.title, contact.linkedinUrl, address].filter(Boolean).join(" · ");
  });
  return `People to contact (found by Harper from vendor data, not public pages): ${people.join("; ")}`;
}

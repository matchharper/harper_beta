/**
 * Where the companies a person reacted to stand, beside the employers a turn is about: pay on record for the role
 * they reacted to, National Pension average income, funding, size, and which research is saved about each (its
 * revenue and growth live there). A single company's numbers say little; Harper judges whether a place is at the
 * level this person looks for against the places they liked and passed on (docs/evaluation/career-workspace-fit).
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { readableFeedbackReason } from "@/lib/career/feedbackReason";
import { estimatedBaseSalaryText, publishedPayText, shortEstimatedBaseSalary } from "@/lib/companyRoles/publishedCompensation";
import { readCompanyBundles } from "@/lib/career/resources/companyData";
import { NATIONAL_PENSION_LABEL, readCompanyStanding, type CompanyStanding } from "./standing";

type Row = Record<string, any>;
const db = (admin: TalentAdminClient, table: string) => admin.from(table as never) as any;

/** The most recent reactions read, and the companies listed from them: enough to show a level, small in the input. */
const REACTION_ROWS = 80;
const COMPANIES = 16;
const STANDING_PART = 12;

const payShare = (standing: CompanyStanding | undefined) => {
  const pension = standing?.pension;
  return pension?.averageIncome && pension.ceiling
    ? Math.round(Math.min(pension.averageIncome, pension.ceiling) / pension.ceiling * 100) : null;
};

function standingText(standing: CompanyStanding | undefined) {
  const pension = standing?.pension, funding = standing?.funding;
  const share = payShare(standing);
  return [
    share !== null ? `National Pension income ${share}% of the ceiling (KRW ${(pension!.averageIncome! / 1_000_000).toFixed(2)}M a month, ${pension!.month})` : "no National Pension pay on record",
    pension ? `${pension.members} enrolled` : standing?.linkedinEmployees ? `${standing.linkedinEmployees} on LinkedIn` : "",
    [funding?.stage ?? funding?.lastRound?.stage, funding?.total ? `${funding.total} raised` : ""].filter(Boolean).join(", "),
  ].filter(Boolean).join(" · ");
}

function rolePay(role: Row | undefined) {
  if (!role || role.source_type === "internal") return "";
  const estimate = estimatedBaseSalaryText(role);
  if (estimate) return shortEstimatedBaseSalary(estimate);
  const posted = publishedPayText(role);
  return posted ? `posted pay ${posted}` : "";
}

function reactionText(row: Row) {
  const feedback = row.feedback === "like" ? "liked" : row.feedback === "dislike" ? "passed" : row.feedback === "keep" ? "kept" : "";
  const reason = readableFeedbackReason(row.feedback_reason);
  // "hidden" is the server putting away an ended opening, not something they said.
  const stage = row.saved_stage === "hidden" || (row.saved_stage === "saved" && feedback) ? "" : row.saved_stage ?? "";
  return [feedback, stage, reason ? `their reason: ${reason}` : ""].filter(Boolean).join("; ");
}

export async function readReactedStanding(admin: TalentAdminClient, userId: string, roleIds: readonly string[]) {
  const asked = [...new Set(roleIds.filter(Boolean))];
  if (!asked.length) return "";
  const { data: reactions, error } = await db(admin, "talent_opportunity_recommendation")
    .select("role_id,company_workspace_id,feedback,feedback_reason,saved_stage,updated_at")
    .eq("talent_id", userId).or("feedback.not.is.null,saved_stage.not.is.null")
    .order("updated_at", { ascending: false }).limit(REACTION_ROWS);
  if (error) throw new Error(error.message);
  const rows = (reactions ?? []) as Row[];
  if (!rows.length) return "";
  const ids = [...new Set([...asked, ...rows.flatMap(row => row.role_id ? [String(row.role_id)] : [])])];
  const { data: roleRows, error: roleError } = await db(admin, "company_roles")
    .select("role_id,name,company_workspace_id,source_type,salary_range,salary_min,salary_max,salary_currency,salary_period,salary_is_predicted")
    .in("role_id", ids);
  if (roleError) throw new Error(roleError.message);
  const roleOf = new Map(((roleRows ?? []) as Row[]).map(row => [String(row.role_id), row]));
  const companyOf = (row: Row) => String(row.company_workspace_id ?? roleOf.get(String(row.role_id))?.company_workspace_id ?? "");
  const inQuestion = [...new Set(asked.map(id => String(roleOf.get(id)?.company_workspace_id ?? "")).filter(Boolean))];
  // One line a company, from its most recent reaction; the employers in question have their own lines.
  const latest = new Map<string, Row>(), own = new Map<string, Row>();
  for (const row of rows) {
    const company = companyOf(row);
    if (!company || !reactionText(row)) continue;
    if (inQuestion.includes(company)) { if (!own.has(company)) own.set(company, row); }
    else if (!latest.has(company) && latest.size < COMPANIES) latest.set(company, row);
  }
  if (!latest.size || !inQuestion.length) return "";
  const companies = [...inQuestion, ...latest.keys()];
  // Read in parts: one read over dozens of companies can time out, and a failed part would read as "no record".
  const parts = Array.from({ length: Math.ceil(companies.length / STANDING_PART) },
    (_, i) => companies.slice(i * STANDING_PART, (i + 1) * STANDING_PART));
  const [standing, research, names] = await Promise.all([
    Promise.all(parts.map(part => readCompanyStanding(admin, part))).then(maps => new Map(maps.flatMap(map => [...map]))),
    Promise.all(parts.map(part => readCompanyBundles(admin, part, null))).then(bundles => new Map(bundles.flat().map(bundle =>
      [bundle.requestedId ?? bundle.companyRef.id, bundle.labels.map(item => item.label)
        // Already shown above, or a list of openings rather than facts about the business.
        .filter(label => !["summary", "hiring signal", NATIONAL_PENSION_LABEL].includes(label))] as const))),
    db(admin, "company_workspace").select("company_workspace_id,company_name").in("company_workspace_id", companies),
  ]);
  if (names.error) throw new Error(names.error.message);
  const nameOf = new Map(((names.data ?? []) as Row[]).map(row => [String(row.company_workspace_id), String(row.company_name ?? "")]));
  const lines = companies.map(company => {
    const row = latest.get(company);
    const role = row?.role_id ? roleOf.get(String(row.role_id)) : undefined;
    const mine = own.get(company);
    const head = row
      ? `${nameOf.get(company) || company}${role?.name ? `, ${role.name}` : ""} (${reactionText(row)})`
      : `${nameOf.get(company) || company} (the employer in question${mine ? `; ${reactionText(mine)}` : ""})`;
    const topics = research.get(company) ?? [];
    return { share: payShare(standing.get(company)), text: `- ${head}: ${[rolePay(role), standingText(standing.get(company)),
      topics.length ? `research topics: ${topics.join(", ")}` : ""].filter(Boolean).join(" · ")}` };
  }).sort((a, b) => (b.share ?? -1) - (a.share ?? -1));
  return [
    "How this employer stands beside the companies they reacted to (Harper's records; their reactions in parentheses). National Pension income is the average reported monthly income across a company's whole Korean entity: one pay signal, not the company's level. A large sales or support team or fast hiring pulls it down, and it stops at the ceiling, so a company paying most people above it reads near 100%.",
    ...lines.map(line => line.text),
  ].join("\n");
}

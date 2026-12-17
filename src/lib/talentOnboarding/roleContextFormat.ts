import { readableFeedbackReason } from "@/lib/career/feedbackReason";
import { descriptionText } from "@/lib/externalRecommendationsV2/descriptionText";
import { formatLlmDateTime, PROMPT_TIME_ZONE } from "@/lib/llm/promptDateTime";
import { formatOpportunityOrigin } from "@/lib/agentContacts/introductionContext";
import { careerOpportunityUrl } from "@/lib/career/opportunityLinks";

function optionalToolString(value: unknown) {
  const text = typeof value === "string" ? value.trim() : "";
  return text || null;
}

function asToolRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

/** Public advertisement copy retains its own identity instead of overriding Role facts. */
export function formatPublicRolePostings(value: unknown): string {
  if (!Array.isArray(value)) return "";
  return value.map(asToolRecord).filter((posting): posting is Record<string, unknown> => posting !== null).map(posting => [
    `Public advertisement ${posting.id ?? ""} (${posting.slug ?? ""}): ${posting.name ?? ""}`,
    `Advertised company: ${posting.companyName ?? ""}`,
    posting.companyDescription ? `Advertisement company description: ${posting.companyDescription}` : "",
    posting.description ? `Advertisement role description: ${posting.description}` : "",
  ].filter(Boolean).join("\n")).join("\n\n");
}

function formatRoleContextList(value: unknown): string | null {
  if (Array.isArray(value)) {
    return value.map(formatRoleContextList).filter(Boolean).join("; ");
  }
  const record = asToolRecord(value);
  if (record) {
    return Object.entries(record)
      .map(([key, entry]) => {
        const content = formatRoleContextList(entry);
        return content ? `${key}: ${content}` : "";
      })
      .filter(Boolean)
      .join(", ");
  }
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean"
    ? String(value).trim()
    : null;
}

export function formatRoleContextForModel(roles: readonly Record<string, unknown>[]) {
  const text = roles
    .map((item) => {
      const roleId = optionalToolString(item.roleId) ?? "unknown";
      if (item.found !== true) return `Role ${roleId}: unavailable for this user.`;
      const role = asToolRecord(item.role);
      const factsSource = asToolRecord(role?.factsSource);
      const company = asToolRecord(item.companyDb);
      const recommendation = asToolRecord(item.recommendation);
      const activityPage = asToolRecord(recommendation?.activityPage);
      const lines: Array<string | null | undefined> = [
        `Role: ${optionalToolString(role?.name) ?? roleId} (roleId: ${roleId})`,
        `Company: ${optionalToolString(company?.name) ?? "unknown"}`,
        recommendation ? `Career opportunity: ${careerOpportunityUrl(roleId)}` : null,
        // Harper's prompt names these as Harper-connected opportunities and direct applications.
        role?.sourceType === "internal" ? "Source: internal (Harper-connected: Harper can introduce them to the company)"
          : role?.sourceType === "external" ? "Source: external (a public posting; they apply directly)"
          : role?.sourceType ? `Source: ${role.sourceType}` : null,
        factsSource?.kind === "public_postings"
          ? "Role text sources: individually published advertisements; raw company and Role text is outside this anonymous sharing scope."
          : factsSource?.kind === "role" ? "Role text source: company's Role and company record." : null,
        // A hiring role needs no line of its own; the heading says so once.
        role?.hiring === false ? `Status: ${role.status ?? "ended"}`
          : role?.hiring === undefined && role?.sourceType !== "internal" && role?.status ? `Status: ${role.status}` : null,
        role?.locationText ? `Location: ${role.locationText}` : null,
        role?.workMode ? `Work mode: ${role.workMode}` : null,
        detailLine("Employment type", role?.type),
        role?.seniorityLevel ? `Seniority: ${role.seniorityLevel}` : null,
        role?.salaryRange ? `Salary: ${role.salaryRange}` : null,
        role?.estimatedBaseSalary ? `${role.estimatedBaseSalary}` : null,
        role?.externalJdUrl ? `Job posting: ${role.externalJdUrl}` : null,
        role?.postedAt ? `Posted: ${formatLlmDateTime(role.postedAt)}` : null,
        role?.expiresAt ? `Expires: ${formatLlmDateTime(role.expiresAt)}` : null,
        role?.summary ? `Job summary: ${role.summary}` : null,
        role?.summaryUnavailable ? "Summary unavailable in the conversation language; full description follows." : null,
        role?.description ? `Job description: ${descriptionText(String(role.description))}` : null,
        formatPublicRolePostings(role?.publicPostings),
        typeof role?.applicationForm === "string" ? role.applicationForm : null,
        company?.shortDescription ? `Company summary: ${company.shortDescription}` : null,
        company?.description ? `Company detail: ${company.description}` : null,
        company?.hqLocation ? `Company HQ: ${company.hqLocation}` : null,
        detailLine("Company size", employeeCountRangeText(company?.employeeCountRange)),
        recommendation?.recommendedAt ? `Recommended: ${formatLlmDateTime(recommendation.recommendedAt)}` : null,
        formatOpportunityOrigin(recommendation?.opportunityType),
        role?.sourceType !== "internal" && recommendation?.fitSummary ? `Earlier recommendation rationale: ${recommendation.fitSummary}` : null,
        role?.sourceType !== "internal" ? detailLine("Fit reasons", recommendation?.fitReasons) : null,
        role?.sourceType !== "internal" ? detailLine("Tradeoffs", recommendation?.tradeoffs) : null,
        role?.sourceType !== "internal" ? detailLine("Preference fit", recommendation?.preferenceFit) : null,
        recommendation?.feedback ? `Their reaction: ${recommendation.feedback}` : null,
        readableFeedbackReason(recommendation?.feedbackReason) ? `Their reason: ${readableFeedbackReason(recommendation?.feedbackReason)}` : null,
        recommendation?.savedStage ? `Saved stage: ${recommendation.savedStage}` : null,
        recommendation?.progress ? `Harper-connected progress: ${recommendation.progress}` : null,
        recommendation?.upcomingMeeting ? String(recommendation.upcomingMeeting) : null,
        recommendation?.recentActivity ? `Recent activity:\n${recommendation.recentActivity}` : null,
        activityPage
          ? `Activity page: offset ${activityPage.offset ?? 0}, limit ${activityPage.limit ?? 10}, hasMore ${activityPage.hasMore === true}`
          : null,

      ];
      return lines.filter(Boolean).join("\n");
    })
    .join("\n\n");
  const hiring = roles.map(item => asToolRecord(item.role)?.hiring);
  const label = hiring.includes(true) ? `; hiring${hiring.includes(false) ? " unless a Status is shown" : ""}` : "";
  return text ? `Role context (times: ${PROMPT_TIME_ZONE}${label}).\n${text}` : text;
}
function detailLine(label: string, value: unknown) {
  const text = formatRoleContextList(value);
  return text ? `${label}: ${text}` : null;
}

export function employeeCountRangeText(value: unknown) {
  const range = asToolRecord(value);
  const start = formatRoleContextList(range?.start);
  const end = formatRoleContextList(range?.end);
  if (start && end) return `${start}–${end} team members`;
  if (start) return `${start}+ team members`;
  if (end) return `up to ${end} team members`;
  return formatRoleContextList(value);
}

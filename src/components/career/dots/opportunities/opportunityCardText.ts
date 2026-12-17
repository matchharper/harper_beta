import type { useCareerT } from "@/i18n/useCareerT";
import type { Locale } from "@/i18n/useMessage";
import { formatCareerLocation } from "@/lib/career/locationDisplay";
import {
  formatEmploymentType,
  formatWorkMode,
  isUsualEmploymentType,
  isUsualWorkMode,
} from "../../CareerHistoryPanel";
import { isCompanyOpportunity } from "../../history/hiringPost";
import type { CareerHistoryOpportunity } from "../../types";
import { formatEmployeeCountRange } from "../../watchlist/watchlistFormatters";

type T = ReturnType<typeof useCareerT>;

/**
 * The line of facts about an opportunity: where, how (대면 + 원격), the kind of employment and the company's size. The
 * same values head the opportunity's own page and its line on 추천 and 진행 상황. `employeeCountRange`: a newer read
 * of the company than the opportunity carries. `inList`: a line in a list, which leaves out 대면근무 and 풀타임.
 */
export function getOpportunityFacts(
  item: CareerHistoryOpportunity,
  locale: Locale,
  t: T,
  employeeCountRange?: unknown,
  {
    inList = false,
    withoutPlaceAndSize = false,
  }: {
    inList?: boolean;
    /** Leave out where it is and how large the company is (a phone's list keeps to fewer facts). */
    withoutPlaceAndSize?: boolean;
  } = {}
) {
  const facts = [
    withoutPlaceAndSize ? null : formatCareerLocation(item.location, locale),
    inList && isUsualWorkMode(item.workMode) ? null : formatWorkMode(item.workMode, t),
    ...(item.employmentTypes ?? [])
      .filter((value) => !inList || !isUsualEmploymentType(value))
      .map((value) => formatEmploymentType(value, t)),
    withoutPlaceAndSize
      ? null
      : formatEmployeeCountRange(employeeCountRange ?? item.companyEmployeeCountRange, locale, t),
  ]
    .map((fact) => fact?.trim())
    .filter((fact): fact is string => Boolean(fact));
  return [...new Set(facts)];
}

/** Harper's reason in a sentence or two. null when it only left a list of reasons. */
export const getOpportunityWhy = (item: CareerHistoryOpportunity) =>
  (isCompanyOpportunity(item) ? null : item.recommendationSummary?.trim()) ||
  item.recommendationNote?.trim() ||
  item.recommendationSummary?.trim() ||
  null;

/** The person's latest memo on it. */
export function getLatestMemo(item: CareerHistoryOpportunity) {
  const [latest] = (item.talentRoleActivities ?? [])
    .filter((activity) => activity.kind === "memo" && activity.content?.trim())
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return latest?.content?.trim() || item.talentMemo?.trim() || null;
}

import { readableFeedbackReason } from "@/lib/career/feedbackReason";
import { listCoverage } from "@/lib/career/listCoverage";
import { readTalentContactHistory } from "@/lib/career/talentContactHistory";
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import type {
  TalentOpportunityFeedback,
  TalentOpportunityHistoryItem,
} from "@/lib/talentOpportunity";
import {
  type OperationalOpportunityFeedbackKind,
} from "@/lib/career/opportunityFeedbackSignals";
import { getTalentEngagementLabels } from "@/lib/talentNetworkOptions";
import { formatLlmDateTime, PROMPT_TIME_ZONE } from "@/lib/llm/promptDateTime";

export type TalentActivityImpactLevel = "low" | "medium" | "high";

export type TalentActivityEventRow = {
  id: string;
  talent_id: string;
  conversation_id: string | null;
  message_id: number | null;
  source: string;
  event_type: string;
  summary: string;
  impact_level: TalentActivityImpactLevel;
  changed_domains: string[];
  created_at: string;
};

export type TalentActivitySummaryRow = Pick<
  TalentActivityEventRow,
  "created_at" | "summary"
>;

export type TalentActivityChange = {
  field: string;
  from: unknown;
  to: unknown;
};

export type TalentRowMemoActivityItem = {
  entityId?: string | number | null;
  entityLabel: string;
  entityType: "education" | "experience" | "extra";
  memo: string;
  operation: "append" | "update";
};

export type TalentProfileMaterialSnapshot = {
  resumeFileName?: string | null;
  resumeLinks?: readonly string[] | null;
  resumeStoragePath?: string | null;
  resumeText?: string | null;
};

export type TalentProfileMaterialActivity = {
  changedDomains: string[];
  impactLevel: TalentActivityImpactLevel;
  summary: string;
};

export const TALENT_ACTIVITY_EVENT_TYPE_OPPORTUNITY_FEEDBACK =
  "opportunity_feedback";

export type TalentOpportunityFeedbackActivityItem = {
  action: TalentOpportunityFeedback;
  createdAt: string;
  eventId: string;
  fitSummary?: string | null;
  hasFeedbackReason?: boolean;
  operationalFeedbackKinds?: OperationalOpportunityFeedbackKind[];
  summary: string;
};

const IMPACT_LEVELS = new Set<TalentActivityImpactLevel>([
  "low",
  "medium",
  "high",
]);

const PREFERENCE_FIELD_LABELS: Record<string, string> = {
  engagementTypes: "engagement types",
  getExternalRecommendation: "external recommendations",
  getInternalRecommendation: "internal recommendations",
  profileVisibility: "profile visibility",
  recommendationBatchSize: "recommendation batch size",
};

const HIDDEN_TALENT_SETTING_SUMMARY_PATTERNS = [
  "engagement types",
  "engagementtypes",
  "periodic interval days",
  "periodicintervaldays",
  "온보딩 완료 후 해당 역할로의 연결",
];

function normalizeMessageId(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.floor(value);
  }
  const parsed = Number.parseInt(String(value ?? ""), 10);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeImpactLevel(
  value: TalentActivityImpactLevel | null | undefined
): TalentActivityImpactLevel {
  return value && IMPACT_LEVELS.has(value) ? value : "low";
}

function normalizeChangedDomains(value: readonly string[] | null | undefined) {
  return Array.from(
    new Set(
      (value ?? [])
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0)
    )
  );
}

function normalizeComparableValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value
      .map((entry) => String(entry ?? "").trim())
      .filter((entry) => entry.length > 0)
      .sort();
  }
  if (typeof value === "string") return value.trim();
  return value ?? null;
}

function clampText(value: string, maxLength: number) {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, Math.max(0, maxLength - 1)).trim()}...`;
}

function formatActivityValue(value: unknown) {
  const normalized = normalizeComparableValue(value);
  if (Array.isArray(normalized)) {
    return normalized.length > 0 ? `[${normalized.join(", ")}]` : "none";
  }
  if (normalized === null || normalized === undefined || normalized === "") {
    return "none";
  }
  if (typeof normalized === "object") {
    return clampText(JSON.stringify(normalized), 180);
  }
  return clampText(String(normalized), 180);
}

function formatLabeledArray(labels: string[], fallbackValue: unknown) {
  return labels.length > 0
    ? `[${labels.join(", ")}]`
    : formatActivityValue(fallbackValue);
}

function formatPreferenceActivityValue(field: string, value: unknown) {
  if (field === "engagementTypes") {
    return formatLabeledArray(getTalentEngagementLabels(value), value);
  }
  if (field === "recommendationBatchSize") {
    const formatted = formatActivityValue(value);
    return formatted === "none" ? formatted : `${formatted} opportunities`;
  }
  if (
    field === "getExternalRecommendation" ||
    field === "getInternalRecommendation"
  ) {
    if (value === true) return "enabled";
    if (value === false) return "disabled";
  }
  return formatActivityValue(value);
}

function containsHiddenTalentSettingSummary(summary: string) {
  const normalized = summary.toLowerCase();
  return HIDDEN_TALENT_SETTING_SUMMARY_PATTERNS.some((pattern) =>
    normalized.includes(pattern)
  );
}

function formatQuotedValue(value: string) {
  return `"${clampText(value, 180).replaceAll('"', "'")}"`;
}

function parseFeedbackReasonText(value: string | null | undefined) {
  return readableFeedbackReason(value) || null;
}

function getPreferenceFieldLabel(field: string) {
  return PREFERENCE_FIELD_LABELS[field] ?? field;
}

export function isSameActivityValue(left: unknown, right: unknown) {
  return (
    JSON.stringify(normalizeComparableValue(left)) ===
    JSON.stringify(normalizeComparableValue(right))
  );
}

export function compactActivityChanges(
  changes: readonly TalentActivityChange[]
) {
  return changes.filter(
    (change) =>
      change.field !== "periodicIntervalDays" &&
      !isSameActivityValue(change.from, change.to)
  );
}

/**
 * The source of a profile visibility that sign-up set by default (12/10, Shaun): the posting card and /career/join no
 * longer ask, and someone who chose nothing before starts with "Harper가 먼저 공유해요" (open_to_matches). It is recorded
 * as set at sign-up, not as the person's change.
 */
export const PROFILE_VISIBILITY_SIGNUP_DEFAULT_SOURCE = "signup_default";

/**
 * The profile_visibility_changed line (POST /api/talent/settings). A value sign-up set by default says so; a choice the
 * person made (in settings, or an earlier sign-up choice applied at sign-up) reads "User changed …", as every row
 * written before this did. Every reader shows the stored summary as it is, so older rows read as they always have.
 */
export function buildProfileVisibilityActivity(args: { requestedSource: unknown; from: string; to: string }) {
  const requested = String(args.requestedSource ?? "").trim();
  const source =
    requested === "onboarding" || requested === PROFILE_VISIBILITY_SIGNUP_DEFAULT_SOURCE ? requested : "profile_settings";
  const summary =
    source === PROFILE_VISIBILITY_SIGNUP_DEFAULT_SOURCE
      ? `Profile visibility set to "${args.to}" by default at sign-up (not chosen by the user).`
      : `User changed profile visibility from "${args.from}" to "${args.to}".`;
  return { source, summary };
}

export function buildPreferenceActivitySummary(
  changes: readonly TalentActivityChange[]
) {
  const compactChanges = compactActivityChanges(changes);
  if (compactChanges.length === 0) return null;

  const details = compactChanges.map(
    (change) =>
      `${getPreferenceFieldLabel(change.field)} from ${formatPreferenceActivityValue(
        change.field,
        change.from
      )} to ${formatPreferenceActivityValue(change.field, change.to)}`
  );

  if (details.length === 1) {
    return `User changed ${details[0]}.`;
  }

  return `User updated recommendation preferences: ${details.join("; ")}.`;
}

export function toPreferenceActivityDisplayChanges(
  changes: readonly TalentActivityChange[]
) {
  return compactActivityChanges(changes).map((change) => ({
    field: getPreferenceFieldLabel(change.field),
    from: formatPreferenceActivityValue(change.field, change.from),
    to: formatPreferenceActivityValue(change.field, change.to),
  }));
}

export function getPreferenceActivityImpact(
  changes: readonly TalentActivityChange[]
): TalentActivityImpactLevel {
  const highImpactFields = new Set([
    "engagementTypes",
    "getExternalRecommendation",
    "getInternalRecommendation",
    "profileVisibility",
    "recommendationBatchSize",
  ]);
  return changes.some((change) => highImpactFields.has(change.field))
    ? "high"
    : "low";
}

export function buildInsightActivitySummary(keys: readonly string[]) {
  const normalizedKeys = Array.from(
    new Set(keys.map((key) => key.trim()).filter((key) => key.length > 0))
  );
  if (normalizedKeys.length === 0) return null;
  return `User updated Harper insights: ${normalizedKeys.join(", ")}.`;
}

export function buildRowMemoActivitySummary(
  items: readonly TalentRowMemoActivityItem[]
) {
  const normalizedItems = items.filter(
    (item) => item.entityLabel.trim() && item.memo.trim()
  );
  if (normalizedItems.length === 0) return null;

  if (normalizedItems.length === 1) {
    const item = normalizedItems[0];
    const action = item.operation === "update" ? "updated" : "added";
    return `User ${action} a memo on ${item.entityType} "${clampText(
      item.entityLabel,
      120
    )}": ${formatQuotedValue(item.memo)}.`;
  }

  const details = normalizedItems
    .slice(0, 4)
    .map(
      (item) =>
        `${item.operation} ${item.entityType} "${clampText(
          item.entityLabel,
          80
        )}": ${formatQuotedValue(item.memo)}`
    );
  const suffix =
    normalizedItems.length > details.length
      ? `; plus ${normalizedItems.length - details.length} more`
      : "";
  return `User changed memos on profile rows: ${details.join("; ")}${suffix}.`;
}

function normalizeActivityString(value: string | null | undefined) {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeProfileLinks(value: readonly string[] | null | undefined) {
  return Array.from(
    new Set(
      (value ?? [])
        .map((entry) => normalizeActivityString(entry).toLowerCase())
        .filter(Boolean)
    )
  ).sort();
}

function hasResumeFile(snapshot: TalentProfileMaterialSnapshot) {
  return Boolean(
    normalizeActivityString(snapshot.resumeFileName) ||
    normalizeActivityString(snapshot.resumeStoragePath)
  );
}

function hasResumeText(snapshot: TalentProfileMaterialSnapshot) {
  return Boolean(normalizeActivityString(snapshot.resumeText));
}

function sameProfileLinks(
  left: readonly string[] | null | undefined,
  right: readonly string[] | null | undefined
) {
  return (
    JSON.stringify(normalizeProfileLinks(left)) ===
    JSON.stringify(normalizeProfileLinks(right))
  );
}

export function buildProfileMaterialActivity(args: {
  next: TalentProfileMaterialSnapshot;
  previous: TalentProfileMaterialSnapshot;
}): TalentProfileMaterialActivity | null {
  const previous = args.previous;
  const next = args.next;
  const details: string[] = [];
  const changedDomains = new Set(["profile_materials"]);

  const previousHasResumeFile = hasResumeFile(previous);
  const nextHasResumeFile = hasResumeFile(next);
  const previousResumeFileSignature = [
    normalizeActivityString(previous.resumeFileName),
    normalizeActivityString(previous.resumeStoragePath),
  ].join("\n");
  const nextResumeFileSignature = [
    normalizeActivityString(next.resumeFileName),
    normalizeActivityString(next.resumeStoragePath),
  ].join("\n");

  if (!previousHasResumeFile && nextHasResumeFile) {
    const fileName = normalizeActivityString(next.resumeFileName);
    details.push(
      fileName
        ? `uploaded resume file ${formatQuotedValue(fileName)}`
        : "uploaded a resume file"
    );
    changedDomains.add("resume");
  } else if (
    previousHasResumeFile &&
    nextHasResumeFile &&
    previousResumeFileSignature !== nextResumeFileSignature
  ) {
    const fileName = normalizeActivityString(next.resumeFileName);
    details.push(
      fileName
        ? `changed resume file to ${formatQuotedValue(fileName)}`
        : "changed resume file"
    );
    changedDomains.add("resume");
  } else if (previousHasResumeFile && !nextHasResumeFile) {
    details.push("removed resume file");
    changedDomains.add("resume");
  }

  const previousHasResumeText = hasResumeText(previous);
  const nextHasResumeText = hasResumeText(next);
  if (!previousHasResumeText && nextHasResumeText) {
    details.push("added resume text");
    changedDomains.add("resume");
  } else if (
    previousHasResumeText &&
    nextHasResumeText &&
    normalizeActivityString(previous.resumeText) !==
      normalizeActivityString(next.resumeText)
  ) {
    details.push("changed resume text");
    changedDomains.add("resume");
  } else if (previousHasResumeText && !nextHasResumeText) {
    details.push("removed resume text");
    changedDomains.add("resume");
  }

  const previousLinks = normalizeProfileLinks(previous.resumeLinks);
  const nextLinks = normalizeProfileLinks(next.resumeLinks);
  const addedLinks = nextLinks.filter((link) => !previousLinks.includes(link));
  const removedLinks = previousLinks.filter(
    (link) => !nextLinks.includes(link)
  );
  if (!sameProfileLinks(previous.resumeLinks, next.resumeLinks)) {
    if (addedLinks.length > 0) {
      details.push(
        `added ${addedLinks.length} profile link${addedLinks.length === 1 ? "" : "s"}`
      );
    }
    if (removedLinks.length > 0) {
      details.push(
        `removed ${removedLinks.length} profile link${removedLinks.length === 1 ? "" : "s"}`
      );
    }
    changedDomains.add("profile_links");
  }

  if (details.length === 0) return null;

  return {
    changedDomains: Array.from(changedDomains),
    impactLevel: "medium",
    summary: `User updated profile materials: ${details.join("; ")}.`,
  };
}

export async function insertTalentActivityEvent(args: {
  admin: TalentAdminClient;
  changedDomains?: readonly string[] | null;
  conversationId?: string | null;
  eventType: string;
  impactLevel?: TalentActivityImpactLevel | null;
  messageId?: number | string | null;
  source: string;
  summary: string | null | undefined;
  userId: string;
}) {
  const summary = clampText(args.summary ?? "", 1200);
  if (!summary) return false;

  try {
    const { error } = (await ((
      args.admin.from("talent_activity_events" as any) as any
    ).insert({
      changed_domains: normalizeChangedDomains(args.changedDomains),
      conversation_id: args.conversationId ?? null,
      event_type: args.eventType,
      impact_level: normalizeImpactLevel(args.impactLevel),
      message_id: normalizeMessageId(args.messageId),
      source: args.source,
      summary,
      talent_id: args.userId,
    }) as any)) as { error: { message?: string } | null };

    if (error) {
      throw new Error(error.message ?? "Failed to insert activity event");
    }
    return true;
  } catch (error) {
    console.error("[TalentActivityEvent] Failed to insert activity event", {
      error: error instanceof Error ? error.message : String(error),
      eventType: args.eventType,
      userId: args.userId,
    });
    return false;
  }
}

export function buildOpportunityFeedbackActivitySummary(args: {
  action: TalentOpportunityFeedback;
  feedbackReason?: string | null;
  opportunity: TalentOpportunityHistoryItem;
}) {
  const actionLabel = args.action === "positive" ? "liked" : "disliked";
  const sourceLabel =
    args.opportunity.sourceType === "internal" ? "internal" : "external";
  const reasonText = parseFeedbackReasonText(args.feedbackReason);
  const details = [
    args.opportunity.location ? `location=${args.opportunity.location}` : "",
    args.opportunity.workMode ? `workMode=${args.opportunity.workMode}` : "",
    args.opportunity.recommendationSummary
      ? `fit=${args.opportunity.recommendationSummary}`
      : "",
    args.opportunity.recommendationReasons[0]
      ? `reason=${args.opportunity.recommendationReasons[0]}`
      : "",
  ].filter(Boolean);

  return clampText(
    [
      `User ${actionLabel} ${sourceLabel} opportunity "${args.opportunity.title}" at "${args.opportunity.companyName}".`,
      reasonText ? `Feedback reason: ${reasonText}.` : "",
      // Why it was recommended, so the reaction can be weighed against the judgment it answers.
      details.length ? `As recommended: ${details.join("; ")}.` : "",
    ]
      .filter(Boolean)
      .join(" "),
    1200
  );
}

export async function insertTalentOpportunityFeedbackActivityEvent(args: {
  action: TalentOpportunityFeedback;
  admin: TalentAdminClient;
  conversationId?: string | null;
  feedbackReason?: string | null;
  opportunity: TalentOpportunityHistoryItem;
  userId: string;
}) {
  return insertTalentActivityEvent({
    admin: args.admin,
    changedDomains: ["opportunity_feedback", "recommendation_preferences"],
    conversationId: args.conversationId ?? null,
    eventType: TALENT_ACTIVITY_EVENT_TYPE_OPPORTUNITY_FEEDBACK,
    impactLevel:
      args.action === "negative" || args.opportunity.sourceType === "internal"
        ? "medium"
        : "low",
    source: "career_opportunity_feedback",
    summary: buildOpportunityFeedbackActivitySummary({
      action: args.action,
      feedbackReason: args.feedbackReason,
      opportunity: args.opportunity,
    }),
    userId: args.userId,
  });
}

export async function fetchLatestTalentActivityEvent(args: {
  admin: TalentAdminClient;
  conversationId?: string | null;
  eventType?: string;
  userId: string;
}) {
  try {
    let query = (args.admin.from("talent_activity_events" as any) as any)
      .select("*")
      .eq("talent_id", args.userId)
      .order("created_at", { ascending: false })
      .limit(1);

    if (args.conversationId) {
      query = query.eq("conversation_id", args.conversationId);
    }
    if (args.eventType) {
      query = query.eq("event_type", args.eventType);
    }

    const { data, error } = (await query) as {
      data: TalentActivityEventRow[] | null;
      error: { message?: string } | null;
    };

    if (error) {
      throw new Error(error.message ?? "Failed to load talent_activity_events");
    }

    const rows = Array.isArray(data) ? data : [];
    return rows[0] ?? null;
  } catch (error) {
    console.error("[TalentActivityEvent] Failed to fetch activity events", {
      error: error instanceof Error ? error.message : String(error),
      userId: args.userId,
    });
    return null;
  }
}

type ActivityEventReadArgs = {
  admin: TalentAdminClient;
  conversationId?: string | null;
  eventTypes?: readonly string[] | null;
  limit?: number;
  since?: string | null;
  userId: string;
};

async function readTalentActivityEventPage(args: ActivityEventReadArgs) {
  const limit = Math.max(1, Math.min(50, Math.floor(args.limit ?? 10)));
  let query = (args.admin.from("talent_activity_events" as any) as any)
    .select("*")
    .eq("talent_id", args.userId)
    .order("created_at", { ascending: false })
    .limit(limit);

  if (args.since) {
    query = query.gte("created_at", args.since);
  }
  if (args.conversationId) {
    query = query.eq("conversation_id", args.conversationId);
  }
  if (args.eventTypes && args.eventTypes.length > 0) {
    query = query.in("event_type", args.eventTypes);
  }

  const { data, error } = (await query) as {
    data: TalentActivityEventRow[] | null;
    error: { message?: string } | null;
  };

  if (error) {
    throw new Error(error.message ?? "Failed to load talent_activity_events");
  }

  return {
    rows: (data ?? []).filter(row => !containsHiddenTalentSettingSummary(row.summary ?? "")),
    exhausted: (data?.length ?? 0) < limit,
  };
}

export async function fetchTalentActivityEvents(args: ActivityEventReadArgs) {
  try {
    return (await readTalentActivityEventPage(args)).rows;
  } catch (error) {
    console.error("[TalentActivityEvent] Failed to fetch activity events", {
      error: error instanceof Error ? error.message : String(error),
      userId: args.userId,
    });
    return [];
  }
}

async function fetchLatestAssistantChatMessageCreatedAt(args: {
  admin: TalentAdminClient;
  conversationId: string;
  userId: string;
}) {
  const { data, error } = await args.admin
    .from("talent_messages")
    .select("created_at")
    .eq("conversation_id", args.conversationId)
    .eq("user_id", args.userId)
    .eq("role", "assistant")
    .eq("message_type", "chat")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    throw new Error(error.message ?? "Failed to load latest assistant chat");
  }

  return typeof data?.created_at === "string" ? data.created_at : null;
}

function parseOpportunityFeedbackAction(summary: string) {
  const normalized = summary.toLowerCase();
  if (normalized.includes("user liked")) return "positive";
  if (normalized.includes("user disliked")) return "negative";
  return null;
}

function toOpportunityFeedbackActivityItem(
  row: TalentActivityEventRow
): TalentOpportunityFeedbackActivityItem | null {
  const action = parseOpportunityFeedbackAction(row.summary ?? "");
  if (!action) return null;
  return {
    action,
    createdAt: row.created_at,
    eventId: row.id,
    hasFeedbackReason: /\bFeedback reason:/i.test(row.summary ?? ""),
    summary: row.summary ?? "",
  };
}

function dedupeLatestFeedbackByOpportunity(
  items: TalentOpportunityFeedbackActivityItem[]
) {
  const byKey = new Map<string, TalentOpportunityFeedbackActivityItem>();
  for (const item of items) {
    const key = item.eventId;
    if (byKey.has(key)) {
      byKey.delete(key);
    }
    byKey.set(key, item);
  }
  return Array.from(byKey.values());
}

type PendingFeedbackReadArgs = {
  admin: TalentAdminClient;
  conversationId: string;
  limit?: number;
  userId: string;
};

async function readPendingOpportunityFeedbackPage(args: PendingFeedbackReadArgs) {
  const latestAssistantCreatedAt =
    await fetchLatestAssistantChatMessageCreatedAt({
      admin: args.admin,
      conversationId: args.conversationId,
      userId: args.userId,
    });
  const latestAssistantTime = Date.parse(latestAssistantCreatedAt ?? "");
  const { rows, exhausted } = await readTalentActivityEventPage({
    admin: args.admin,
    conversationId: args.conversationId,
    eventTypes: [TALENT_ACTIVITY_EVENT_TYPE_OPPORTUNITY_FEEDBACK],
    limit: args.limit ?? 10,
    since: latestAssistantCreatedAt,
    userId: args.userId,
  });

  const items = rows
    .filter((row) => {
      if (!Number.isFinite(latestAssistantTime)) return true;
      const createdAt = Date.parse(row.created_at);
      return Number.isFinite(createdAt) && createdAt > latestAssistantTime;
    })
    .map(toOpportunityFeedbackActivityItem)
    .filter(
      (item): item is TalentOpportunityFeedbackActivityItem => item !== null
    )
    .reverse();

  return { items: dedupeLatestFeedbackByOpportunity(items), exhausted };
}

export async function fetchPendingOpportunityFeedbackActivityItems(args: PendingFeedbackReadArgs) {
  try {
    return (await readPendingOpportunityFeedbackPage(args)).items;
  } catch (error) {
    console.error("[TalentActivityEvent] Failed to fetch pending feedback", { error: String(error), userId: args.userId });
    return [];
  }
}

export function formatOpportunityFeedbackPromptContext(
  items: readonly TalentOpportunityFeedbackActivityItem[]
) {
  if (items.length === 0) return "";

  return [
    "## Saved opportunity feedback since Harper last replied",
    `Times: ${PROMPT_TIME_ZONE}.`,
    ...items.map(item => [
      `- Event ${item.eventId}; ${formatLlmDateTime(item.createdAt)}; decision=${item.action}: ${item.summary}`,
      item.fitSummary ? `  Opportunity context: ${item.fitSummary}` : "",
    ].filter(Boolean).join("\n")),
  ].join("\n");
}

export async function fetchPendingOpportunityFeedbackPromptContext(args: {
  admin: TalentAdminClient;
  conversationId: string;
  limit?: number;
  userId: string;
}) {
  const limit = args.limit ?? 10;
  try {
    const { items, exhausted } = await readPendingOpportunityFeedbackPage({ ...args, limit: limit + 1 });
    const shown = items.slice(-limit);
    const more = items.length > limit ? true : exhausted ? false : null;
    return [`Opportunity feedback since last reply (${listCoverage(shown.length, more)}):`, formatOpportunityFeedbackPromptContext(shown)].filter(Boolean).join("\n");
  } catch (error) {
    console.error("[TalentActivityEvent] Failed to fetch pending feedback context", { error: String(error), userId: args.userId });
    return "Opportunity feedback since last reply: unavailable.";
  }
}

export async function fetchRecentTalentActivitySummaries(args: {
  admin: TalentAdminClient;
  before?: string | null;
  limit?: number;
  userId: string;
}): Promise<import("@/lib/career/prompts/types").CareerPromptActivityPage> {
  const limit = Math.max(1, Math.min(20, Math.floor(args.limit ?? 5)));

  try {
    let query = (args.admin.from("talent_activity_events" as any) as any)
      .select("created_at, summary")
      .eq("talent_id", args.userId)
      .order("created_at", { ascending: false })
      .limit(limit + 1);
    if (args.before) query = query.lte("created_at", args.before);
    const { data, error } = (await query) as {
      data: TalentActivitySummaryRow[] | null;
      error: { message?: string } | null;
    };

    if (error) {
      throw new Error(error.message ?? "Failed to load talent_activity_events");
    }

    const contactHistory = await readTalentContactHistory({ admin: args.admin, userId: args.userId, limit: 5 }).catch(() => null);
    const contactIndex = (contactHistory?.items ?? []).map((item, index) => ({
      created_at: item.sentAt,
      summary: `Sent question [${item.ref}]: ${item.question}${index === 0 ? ' An ask is not an answer. Read exact scope or older contacts with read_talent_activity_events(scope=contacts, refs/query/cursor). Save confirmed scoped facts with write_talent_context.' : ''}`,
    }));
    const activities = (Array.isArray(data)
      ? data.slice(0, limit)
          .map((row) => ({
            created_at: row.created_at,
            summary: row.summary ?? "",
          }))
          .filter(
            (row) =>
              row.created_at &&
              row.summary &&
              !containsHiddenTalentSettingSummary(row.summary)
          )
      : []);
    const sentinel = data?.[limit];
    const more = sentinel ? (sentinel.created_at && sentinel.summary && !containsHiddenTalentSettingSummary(sentinel.summary) ? true : null) : false;
    return { items: [...contactIndex, ...activities],
      activityCoverage: listCoverage(activities.length, more),
      contactCoverage: contactHistory ? listCoverage(contactIndex.length, contactHistory.nextCursor != null) : "unavailable",
    };
  } catch (error) {
    console.error("[TalentActivityEvent] Failed to fetch activity summaries", {
      error: error instanceof Error ? error.message : String(error),
      userId: args.userId,
    });
    return { items: [], activityCoverage: "unavailable", contactCoverage: "unavailable" };
  }
}

import { NextRequest, NextResponse } from "next/server";
import { isValidAdminPassword } from "@/lib/admin";
import { isEmailExcluded } from "@/lib/adminEmailExclusions";
import type {
  AdminCareerFunnelStep,
  AdminCareerFunnelStepKey,
  AdminCareerUtmResponse,
  AdminCareerUtmSourceDetail,
  AdminCareerUtmSourceRow,
} from "@/lib/adminCareerAnalytics/types";
import {
  normalizeEmail,
  normalizeExcludedEmails,
} from "@/lib/adminMetrics/utils";
import {
  addSignupFormLog,
  buildSignupFormView,
  countSignupFormSteps,
  createSignupFormEvidence,
  hasSavedSignupMaterial,
  type SignupFormEvidence,
} from "@/lib/adminCareerAnalytics/signupFormSteps";
import { addNewSignupScreensEvidence } from "@/lib/adminCareerAnalytics/signupFormSteps.server";
import {
  extractEmailFromLandingLoginType,
  getLandingLogBaseType,
  getLandingLogSource,
  isLandingLogEntryType,
  isStartLandingLogType,
} from "@/lib/landingLogTypes";
import {
  CAREER_UTM_DESCRIPTION_MAX_LENGTH,
  normalizeCareerUtmDescription,
  normalizeCareerUtmSource,
} from "@/lib/career/utm";
import { supabaseServer } from "@/lib/supabaseServer";
import type { Database } from "@/types/database.types";

export const runtime = "nodejs";

const BATCH_SIZE = 1000;
const IN_FILTER_CHUNK_SIZE = 300;

type CareerUtmSourceTableRow =
  Database["public"]["Tables"]["career_utm_sources"]["Row"];
type CareerUtmSourceInsert =
  Database["public"]["Tables"]["career_utm_sources"]["Insert"];
type CareerUtmSourceUpdate =
  Database["public"]["Tables"]["career_utm_sources"]["Update"];
type LandingLogRow = Pick<
  Database["public"]["Tables"]["landing_logs"]["Row"],
  "local_id" | "type" | "created_at"
>;
type LogRow = Pick<
  Database["public"]["Tables"]["logs"]["Row"],
  "user_id" | "type" | "created_at"
>;
type TalentUserRow = Pick<
  Database["public"]["Tables"]["talent_users"]["Row"],
  | "user_id"
  | "name"
  | "email"
  | "created_at"
  | "last_logined_at"
  | "resume_file_name"
  | "resume_links"
>;
type TalentSettingRow = Pick<
  Database["public"]["Tables"]["talent_setting"]["Row"],
  "user_id" | "is_onboarding_done" | "updated_at"
>;
type TalentMessageRow = Pick<
  Database["public"]["Tables"]["talent_messages"]["Row"],
  "user_id" | "role" | "created_at"
>;
type TalentActivityEventRow = Pick<
  Database["public"]["Tables"]["talent_activity_events"]["Row"],
  "talent_id" | "event_type" | "created_at"
>;
type RecommendationRow = Pick<
  Database["public"]["Tables"]["talent_opportunity_recommendation"]["Row"],
  | "talent_id"
  | "created_at"
  | "viewed_at"
  | "clicked_at"
  | "feedback"
  | "feedback_at"
  | "saved_stage"
  | "updated_at"
>;

type FetchPageResult<T> = {
  data: T[] | null;
  error: { message: string } | null;
};

type MutableSourceStats = {
  clickStartLocalIds: Set<string>;
  emailsByLocalId: Map<string, Set<string>>;
  entryLocalIds: Set<string>;
  eventTypes: Set<string>;
  firstEnteredAtByLocalId: Map<string, string>;
  lastEnteredAt: string | null;
  lastEnteredAtByLocalId: Map<string, string>;
  lastLoginAtByLocalId: Map<string, string>;
  loginEmails: Set<string>;
  loginLocalIds: Set<string>;
};

type FunnelRow = {
  count: number;
  detail: string;
  key: AdminCareerFunnelStepKey;
  label: string;
  tooltip?: string;
};

/** The funnel up to Signup; the sign-up form steps (signupFormSteps.ts) and FUNNEL_TAIL follow. */
const FUNNEL_HEAD: Array<Omit<FunnelRow, "count">> = [
  {
    key: "landing_entry",
    label: "Landing entry",
    detail: "source URL로 들어온 local_id",
  },
  {
    key: "login_click",
    label: "Login CTA click",
    detail: "해당 source에서 로그인 CTA를 클릭한 local_id",
  },
  {
    key: "login",
    label: "Login email",
    detail: "해당 source에서 로그인까지 이어진 이메일/local_id",
  },
  {
    key: "signup",
    label: "Signup",
    detail: "login email이 talent_user로 식별된 유저",
  },
];

const FUNNEL_TAIL: Array<Omit<FunnelRow, "count">> = [
  {
    key: "onboarding_completed",
    label: "Onboarding complete",
    detail: "onboarding_completed event + 설정 보정",
  },
  {
    key: "returned_after_first_recommendation",
    label: "Returned after first rec",
    detail: "첫 추천 이후 재접속/의미 있는 액션",
  },
];

function unauthorized() {
  return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
}

function getAdminPassword(req: NextRequest) {
  return (
    req.headers.get("x-admin-password") ??
    req.headers.get("X-Admin-Password") ??
    ""
  );
}

async function fetchAllRows<T>(
  queryFactory: (from: number, to: number) => PromiseLike<FetchPageResult<T>>
) {
  const rows: T[] = [];
  let from = 0;

  while (true) {
    const to = from + BATCH_SIZE - 1;
    const { data, error } = await queryFactory(from, to);
    if (error) throw new Error(error.message);

    const page = data ?? [];
    rows.push(...page);
    if (page.length < BATCH_SIZE) break;
    from += BATCH_SIZE;
  }

  return rows;
}

async function fetchRowsForValues<T>(
  values: Iterable<string>,
  loadPage: (
    values: string[],
    from: number,
    to: number
  ) => PromiseLike<FetchPageResult<T>>
) {
  const normalizedValues = Array.from(
    new Set(
      Array.from(values)
        .map((value) => String(value ?? "").trim())
        .filter(Boolean)
    )
  );
  const rows: T[] = [];

  for (
    let index = 0;
    index < normalizedValues.length;
    index += IN_FILTER_CHUNK_SIZE
  ) {
    const chunk = normalizedValues.slice(index, index + IN_FILTER_CHUNK_SIZE);
    rows.push(
      ...(await fetchAllRows<T>((from, to) => loadPage(chunk, from, to)))
    );
  }

  return rows;
}

function buildLandingLogFilter(sources: Iterable<string>) {
  const filters = new Set<string>();

  for (const source of sources) {
    filters.add(`type.eq.new_visit:${source}`);
    filters.add(`type.eq.new_session:${source}`);
    filters.add(`type.eq.click_start:${source}`);
    filters.add(`type.like.login_email:%:${source}`);
  }

  return Array.from(filters).join(",");
}

function addToSetMap<K, V>(map: Map<K, Set<V>>, key: K, value: V) {
  const existing = map.get(key);
  if (existing) {
    existing.add(value);
    return existing;
  }

  const next = new Set<V>([value]);
  map.set(key, next);
  return next;
}

function getOrCreateSourceStats(
  map: Map<string, MutableSourceStats>,
  source: string
) {
  const existing = map.get(source);
  if (existing) return existing;

  const next: MutableSourceStats = {
    clickStartLocalIds: new Set(),
    emailsByLocalId: new Map(),
    entryLocalIds: new Set(),
    eventTypes: new Set(),
    firstEnteredAtByLocalId: new Map(),
    lastEnteredAt: null,
    lastEnteredAtByLocalId: new Map(),
    lastLoginAtByLocalId: new Map(),
    loginEmails: new Set(),
    loginLocalIds: new Set(),
  };
  map.set(source, next);
  return next;
}

function isLaterIso(value: string | null | undefined, than: string | null) {
  if (!value) return false;
  if (!than) return true;
  return new Date(value).getTime() > new Date(than).getTime();
}

function isEarlierIso(value: string | null | undefined, than: string | null) {
  if (!value) return false;
  if (!than) return true;
  return new Date(value).getTime() < new Date(than).getTime();
}

function setMinIso(map: Map<string, string>, key: string, value: string) {
  const current = map.get(key) ?? null;
  if (isEarlierIso(value, current)) map.set(key, value);
}

function setMaxIso(map: Map<string, string>, key: string, value: string) {
  const current = map.get(key) ?? null;
  if (isLaterIso(value, current)) map.set(key, value);
}

function happenedAfter(value: string | null | undefined, boundary: string) {
  if (!value) return false;
  return new Date(value).getTime() > new Date(boundary).getTime();
}

function parseLandingLoginEmail(type: string | null | undefined) {
  return normalizeEmail(extractEmailFromLandingLoginType(type));
}

function readExcludedEmails(req: NextRequest) {
  return normalizeExcludedEmails(
    req.nextUrl.searchParams.getAll("excludedEmail")
  );
}

function buildFunnelSteps(rows: FunnelRow[]) {
  let previousCount: number | null = null;
  const entryCount =
    rows.find((row) => row.key === "landing_entry")?.count ?? 0;

  return rows.map((step): AdminCareerFunnelStep => {
    const result: AdminCareerFunnelStep = {
      ...step,
      rateFromEntry: entryCount > 0 ? step.count / entryCount : null,
      rateFromPrevious:
        previousCount !== null && previousCount > 0
          ? step.count / previousCount
          : null,
    };
    previousCount = step.count;
    return result;
  });
}

/**
 * The source's people on the way from Signup to Onboarding complete (signupFormSteps.ts): when they signed up (the
 * first career_signup_completed, else the account's creation), whether and when they finished, the step logs, and
 * whether a résumé or link is saved. The new screens' card steps and progress record are added after.
 */
function buildSignupFormEvidence(args: {
  careerLogs: LogRow[];
  sourceUserIds: Set<string>;
  talentActivityEvents: TalentActivityEventRow[];
  talentSettings: TalentSettingRow[];
  talentUsers: TalentUserRow[];
}) {
  const evidenceByUserId = new Map<string, SignupFormEvidence>();
  for (const user of args.talentUsers) {
    if (!args.sourceUserIds.has(user.user_id)) continue;
    evidenceByUserId.set(
      user.user_id,
      createSignupFormEvidence({
        signupAt: user.created_at,
        savedMaterial: hasSavedSignupMaterial(user),
      })
    );
  }

  const firstSignupLogAt = new Map<string, string>();
  for (const log of args.careerLogs) {
    const userId = String(log.user_id ?? "").trim();
    const evidence = evidenceByUserId.get(userId);
    if (!evidence) continue;
    if (log.type === "career_signup_completed" && log.created_at) {
      setMinIso(firstSignupLogAt, userId, log.created_at);
    }
    addSignupFormLog(evidence, log.type, log.created_at);
  }
  for (const [userId, signupAt] of firstSignupLogAt) {
    const evidence = evidenceByUserId.get(userId);
    if (evidence) evidence.signupAt = signupAt;
  }

  for (const setting of args.talentSettings) {
    const evidence = evidenceByUserId.get(setting.user_id);
    if (evidence && setting.is_onboarding_done && !evidence.completedAt) {
      evidence.completedAt = setting.updated_at;
    }
  }
  for (const event of args.talentActivityEvents) {
    const evidence = evidenceByUserId.get(event.talent_id);
    if (evidence && event.event_type === "onboarding_completed") {
      evidence.completedAt = event.created_at;
    }
  }

  return evidenceByUserId;
}

function buildLandingStats(args: {
  excludedEmails: string[];
  landingLogs: LandingLogRow[];
}) {
  const excludedEmailSet = new Set(args.excludedEmails);
  const excludedLocalIds = new Set<string>();

  for (const log of args.landingLogs) {
    const localId = String(log.local_id ?? "").trim();
    if (!localId) continue;

    const email = parseLandingLoginEmail(log.type);
    if (email && isEmailExcluded(email, excludedEmailSet)) {
      excludedLocalIds.add(localId);
    }
  }

  const statsBySource = new Map<string, MutableSourceStats>();
  const latestEntrySourceByLocalId = new Map<string, string>();
  const latestEntryAtByLocalId = new Map<string, string>();

  for (const log of args.landingLogs) {
    const localId = String(log.local_id ?? "").trim();
    if (!localId || excludedLocalIds.has(localId)) continue;
    if (!isLandingLogEntryType(log.type)) continue;

    const source = getLandingLogSource(log.type);
    const stats = getOrCreateSourceStats(statsBySource, source);
    const baseType = getLandingLogBaseType(log.type);
    if (baseType) stats.eventTypes.add(baseType);

    stats.entryLocalIds.add(localId);
    setMinIso(stats.firstEnteredAtByLocalId, localId, log.created_at);
    setMaxIso(stats.lastEnteredAtByLocalId, localId, log.created_at);
    if (isLaterIso(log.created_at, stats.lastEnteredAt)) {
      stats.lastEnteredAt = log.created_at;
    }
    if (
      isLaterIso(log.created_at, latestEntryAtByLocalId.get(localId) ?? null)
    ) {
      latestEntryAtByLocalId.set(localId, log.created_at);
      latestEntrySourceByLocalId.set(localId, source);
    }
  }

  for (const log of args.landingLogs) {
    const localId = String(log.local_id ?? "").trim();
    if (localId && excludedLocalIds.has(localId)) continue;

    if (isStartLandingLogType(log.type)) {
      const sourceFromType = getLandingLogSource(log.type);
      const source =
        sourceFromType !== "unknown"
          ? sourceFromType
          : localId
            ? (latestEntrySourceByLocalId.get(localId) ?? "unknown")
            : "unknown";
      const stats = getOrCreateSourceStats(statsBySource, source);
      const baseType = getLandingLogBaseType(log.type);
      if (baseType) stats.eventTypes.add(baseType);
      if (localId) stats.clickStartLocalIds.add(localId);
      continue;
    }

    const email = parseLandingLoginEmail(log.type);
    if (!email || isEmailExcluded(email, excludedEmailSet)) continue;

    const sourceFromType = getLandingLogSource(log.type);
    const source =
      sourceFromType !== "unknown"
        ? sourceFromType
        : localId
          ? (latestEntrySourceByLocalId.get(localId) ?? "unknown")
          : "unknown";
    const stats = getOrCreateSourceStats(statsBySource, source);
    stats.eventTypes.add("login_email");
    stats.loginEmails.add(email);
    if (localId) {
      stats.loginLocalIds.add(localId);
      addToSetMap(stats.emailsByLocalId, localId, email);
      setMaxIso(stats.lastLoginAtByLocalId, localId, log.created_at);
    }
  }

  return statsBySource;
}

function buildSourceRows(args: {
  sourceRows: CareerUtmSourceTableRow[];
  statsBySource: Map<string, MutableSourceStats>;
  talentByEmail: Map<string, TalentUserRow>;
}) {
  return args.sourceRows.map((row): AdminCareerUtmSourceRow => {
    const stats = args.statsBySource.get(row.source);
    const identifiedUserIds = new Set<string>();

    for (const email of stats?.loginEmails ?? []) {
      const talent = args.talentByEmail.get(email);
      if (talent?.user_id) identifiedUserIds.add(talent.user_id);
    }

    return {
      id: row.id,
      source: row.source,
      description: row.description,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      lastEnteredAt: stats?.lastEnteredAt ?? null,
      entryCount: stats?.entryLocalIds.size ?? 0,
      loginCount: Math.max(
        stats?.loginLocalIds.size ?? 0,
        stats?.loginEmails.size ?? 0
      ),
      identifiedUserCount: identifiedUserIds.size,
    };
  });
}

function buildSelectedSourceDetail(args: {
  careerLogs: LogRow[];
  loginCompletedLogs: LogRow[];
  recommendations: RecommendationRow[];
  signupFormEvidenceByUserId: Map<string, SignupFormEvidence>;
  source: string;
  sourceStats: MutableSourceStats | undefined;
  talentByEmail: Map<string, TalentUserRow>;
  talentMessages: TalentMessageRow[];
  talentUsers: TalentUserRow[];
}) {
  const stats =
    args.sourceStats ?? getOrCreateSourceStats(new Map(), args.source);
  const talentByUserId = new Map(
    args.talentUsers.map((user) => [user.user_id, user] as const)
  );
  const sourceUserIds = new Set<string>();

  for (const email of stats.loginEmails) {
    const talent = args.talentByEmail.get(email);
    if (talent?.user_id) sourceUserIds.add(talent.user_id);
  }

  const completedUserIds = new Set<string>();
  for (const [userId, evidence] of args.signupFormEvidenceByUserId) {
    if (sourceUserIds.has(userId) && evidence.completedAt) {
      completedUserIds.add(userId);
    }
  }
  // The source's people, whatever their dates: 이름 → 이력서·LinkedIn for sign-ups from 12/10, each group apart when
  // the source also has sign-ups from before.
  const signupFormView = buildSignupFormView(
    countSignupFormSteps(
      Array.from(args.signupFormEvidenceByUserId)
        .filter(([userId]) => sourceUserIds.has(userId))
        .map(([, evidence]) => evidence)
    )
  );

  const firstRecommendationAtByUserId = new Map<string, string>();
  for (const recommendation of args.recommendations) {
    const userId = String(recommendation.talent_id ?? "").trim();
    if (!sourceUserIds.has(userId)) continue;
    const occurredAt = recommendation.created_at;
    if (occurredAt)
      setMinIso(firstRecommendationAtByUserId, userId, occurredAt);
  }

  const returnedUserIds = new Set<string>();
  const markReturned = (
    userId: string,
    occurredAt: string | null | undefined
  ) => {
    if (returnedUserIds.has(userId)) return;
    const firstRecommendationAt = firstRecommendationAtByUserId.get(userId);
    if (!firstRecommendationAt) return;
    if (happenedAfter(occurredAt, firstRecommendationAt)) {
      returnedUserIds.add(userId);
    }
  };

  for (const log of args.loginCompletedLogs) {
    const userId = String(log.user_id ?? "").trim();
    if (sourceUserIds.has(userId)) markReturned(userId, log.created_at);
  }

  for (const log of args.careerLogs) {
    const userId = String(log.user_id ?? "").trim();
    if (sourceUserIds.has(userId)) markReturned(userId, log.created_at);
  }

  for (const message of args.talentMessages) {
    const userId = String(message.user_id ?? "").trim();
    if (sourceUserIds.has(userId) && message.role === "user") {
      markReturned(userId, message.created_at);
    }
  }

  for (const recommendation of args.recommendations) {
    const userId = String(recommendation.talent_id ?? "").trim();
    if (!sourceUserIds.has(userId)) continue;
    markReturned(userId, recommendation.viewed_at);
    markReturned(userId, recommendation.clicked_at);
    markReturned(userId, recommendation.feedback_at);
    if (recommendation.saved_stage || recommendation.feedback) {
      markReturned(userId, recommendation.updated_at);
    }
  }

  for (const userId of sourceUserIds) {
    markReturned(userId, talentByUserId.get(userId)?.last_logined_at);
  }

  const headCounts: Record<string, number> = {
    landing_entry: stats.entryLocalIds.size,
    login_click: stats.clickStartLocalIds.size,
    login: Math.max(stats.loginLocalIds.size, stats.loginEmails.size),
    signup: sourceUserIds.size,
  };
  const tailCounts: Record<string, number> = {
    onboarding_completed: completedUserIds.size,
    returned_after_first_recommendation: returnedUserIds.size,
  };

  return {
    source: args.source,
    steps: buildFunnelSteps([
      ...FUNNEL_HEAD.map((row) => ({ ...row, count: headCounts[row.key] ?? 0 })),
      ...signupFormView.funnelSteps,
      ...FUNNEL_TAIL.map((row) => ({ ...row, count: tailCounts[row.key] ?? 0 })),
    ]),
    signupForms: signupFormView.separate,
  } satisfies AdminCareerUtmSourceDetail;
}

async function buildUtmResponse(req: NextRequest) {
  const excludedEmails = readExcludedEmails(req);
  const selectedSource = normalizeCareerUtmSource(
    req.nextUrl.searchParams.get("source")
  );

  const sourceRows = await fetchAllRows<CareerUtmSourceTableRow>((from, to) =>
    supabaseServer
      .from("career_utm_sources")
      .select("id,source,description,created_at,updated_at")
      .order("created_at", { ascending: false })
      .range(from, to)
  );

  if (sourceRows.length === 0) {
    return {
      generatedAt: new Date().toISOString(),
      selectedSource: null,
      sources: [],
    } satisfies AdminCareerUtmResponse;
  }

  const landingLogFilter = buildLandingLogFilter(
    sourceRows.map((row) => row.source)
  );
  const landingLogs = await fetchAllRows<LandingLogRow>((from, to) =>
    supabaseServer
      .from("landing_logs")
      .select("local_id,type,created_at")
      .or(landingLogFilter)
      .order("id", { ascending: true })
      .range(from, to)
  );
  const statsBySource = buildLandingStats({ excludedEmails, landingLogs });
  const loginEmails = new Set<string>();
  for (const row of sourceRows) {
    for (const email of statsBySource.get(row.source)?.loginEmails ?? []) {
      loginEmails.add(email);
    }
  }

  const talentUsers = await fetchRowsForValues<TalentUserRow>(
    loginEmails,
    (emails, from, to) =>
      supabaseServer
        .from("talent_users")
        .select(
          "user_id,name,email,created_at,last_logined_at,resume_file_name,resume_links"
        )
        .in("email", emails)
        .order("created_at", { ascending: false })
        .range(from, to)
  );
  const talentByEmail = new Map<string, TalentUserRow>();
  for (const user of talentUsers) {
    const email = normalizeEmail(user.email);
    if (email && !talentByEmail.has(email)) {
      talentByEmail.set(email, user);
    }
  }

  const sources = buildSourceRows({ sourceRows, statsBySource, talentByEmail });
  const resolvedSelectedSource =
    selectedSource && sourceRows.some((row) => row.source === selectedSource)
      ? selectedSource
      : sources[0]?.source;
  const sourceStats = resolvedSelectedSource
    ? statsBySource.get(resolvedSelectedSource)
    : undefined;
  const selectedUserIds = new Set<string>();
  for (const email of sourceStats?.loginEmails ?? []) {
    const userId = talentByEmail.get(email)?.user_id;
    if (userId) selectedUserIds.add(userId);
  }

  const [
    careerLogs,
    loginCompletedLogs,
    talentSettings,
    talentMessages,
    talentActivityEvents,
    recommendations,
  ] = await Promise.all([
    fetchRowsForValues<LogRow>(selectedUserIds, (userIds, from, to) =>
      supabaseServer
        .from("logs")
        .select("user_id,type,created_at")
        .in("user_id", userIds)
        .like("type", "career_%")
        .order("id", { ascending: true })
        .range(from, to)
    ),
    fetchRowsForValues<LogRow>(selectedUserIds, (userIds, from, to) =>
      supabaseServer
        .from("logs")
        .select("user_id,type,created_at")
        .in("user_id", userIds)
        .eq("type", "login_completed")
        .order("id", { ascending: true })
        .range(from, to)
    ),
    fetchRowsForValues<TalentSettingRow>(selectedUserIds, (userIds, from, to) =>
      supabaseServer
        .from("talent_setting")
        .select("user_id,is_onboarding_done,updated_at")
        .in("user_id", userIds)
        .order("updated_at", { ascending: false })
        .range(from, to)
    ),
    fetchRowsForValues<TalentMessageRow>(selectedUserIds, (userIds, from, to) =>
      supabaseServer
        .from("talent_messages")
        .select("user_id,role,created_at")
        .in("user_id", userIds)
        .eq("role", "user")
        .order("id", { ascending: true })
        .range(from, to)
    ),
    fetchRowsForValues<TalentActivityEventRow>(
      selectedUserIds,
      (userIds, from, to) =>
        supabaseServer
          .from("talent_activity_events")
          .select("talent_id,event_type,created_at")
          .in("talent_id", userIds)
          .eq("event_type", "onboarding_completed")
          .order("created_at", { ascending: true })
          .range(from, to)
    ),
    fetchRowsForValues<RecommendationRow>(
      selectedUserIds,
      (userIds, from, to) =>
        supabaseServer
          .from("talent_opportunity_recommendation")
          .select(
            "talent_id,created_at,viewed_at,clicked_at,feedback,feedback_at,saved_stage,updated_at"
          )
          .in("talent_id", userIds)
          .order("created_at", { ascending: true })
          .range(from, to)
    ),
  ]);

  const selectedTalentUsers = talentUsers.filter((user) =>
    selectedUserIds.has(user.user_id)
  );
  const signupFormEvidenceByUserId = buildSignupFormEvidence({
    careerLogs,
    sourceUserIds: selectedUserIds,
    talentActivityEvents,
    talentSettings,
    talentUsers: selectedTalentUsers,
  });
  await addNewSignupScreensEvidence(signupFormEvidenceByUserId);
  const selectedSourceDetail = resolvedSelectedSource
    ? buildSelectedSourceDetail({
        careerLogs,
        loginCompletedLogs,
        recommendations,
        signupFormEvidenceByUserId,
        source: resolvedSelectedSource,
        sourceStats,
        talentByEmail,
        talentMessages,
        talentUsers: selectedTalentUsers,
      })
    : null;

  return {
    generatedAt: new Date().toISOString(),
    selectedSource: selectedSourceDetail,
    sources,
  } satisfies AdminCareerUtmResponse;
}

function readSourceMutationPayload(payload: unknown) {
  const record =
    payload && typeof payload === "object"
      ? (payload as Record<string, unknown>)
      : {};
  const id = String(record.id ?? "").trim();
  const source = normalizeCareerUtmSource(record.source);
  const description = normalizeCareerUtmDescription(record.description);

  return {
    id,
    source,
    description: description || null,
  };
}

export async function GET(req: NextRequest) {
  try {
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
      return NextResponse.json(
        { error: "SUPABASE_SERVICE_ROLE_KEY is required" },
        { status: 500 }
      );
    }

    if (!isValidAdminPassword(getAdminPassword(req))) {
      return unauthorized();
    }

    return NextResponse.json(await buildUtmResponse(req));
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to load career UTM sources",
      },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
      return NextResponse.json(
        { error: "SUPABASE_SERVICE_ROLE_KEY is required" },
        { status: 500 }
      );
    }

    if (!isValidAdminPassword(getAdminPassword(req))) {
      return unauthorized();
    }

    const payload = readSourceMutationPayload(
      await req.json().catch(() => null)
    );
    if (!payload.source) {
      return NextResponse.json(
        {
          error:
            "source는 영문 소문자/숫자/하이픈/언더스코어 1-80자로 입력해 주세요.",
        },
        { status: 400 }
      );
    }

    const insertPayload: CareerUtmSourceInsert = {
      description: payload.description,
      source: payload.source,
    };
    const { data, error } = await supabaseServer
      .from("career_utm_sources")
      .insert(insertPayload)
      .select("id,source,description,created_at,updated_at")
      .single();

    if (error || !data) {
      return NextResponse.json(
        { error: error?.message ?? "Failed to create source" },
        { status: 500 }
      );
    }

    return NextResponse.json({ ok: true, source: data });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to create source",
      },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
      return NextResponse.json(
        { error: "SUPABASE_SERVICE_ROLE_KEY is required" },
        { status: 500 }
      );
    }

    if (!isValidAdminPassword(getAdminPassword(req))) {
      return unauthorized();
    }

    const payload = readSourceMutationPayload(
      await req.json().catch(() => null)
    );
    if (!payload.id) {
      return NextResponse.json({ error: "Missing source id" }, { status: 400 });
    }
    if (!payload.source) {
      return NextResponse.json(
        {
          error:
            "source는 영문 소문자/숫자/하이픈/언더스코어 1-80자로 입력해 주세요.",
        },
        { status: 400 }
      );
    }
    if (
      payload.description &&
      payload.description.length > CAREER_UTM_DESCRIPTION_MAX_LENGTH
    ) {
      return NextResponse.json(
        { error: "description은 500자 이내로 입력해 주세요." },
        { status: 400 }
      );
    }

    const updatePayload: CareerUtmSourceUpdate = {
      description: payload.description,
      source: payload.source,
    };
    const { data, error } = await supabaseServer
      .from("career_utm_sources")
      .update(updatePayload)
      .eq("id", payload.id)
      .select("id,source,description,created_at,updated_at")
      .single();

    if (error || !data) {
      return NextResponse.json(
        { error: error?.message ?? "Failed to update source" },
        { status: 500 }
      );
    }

    return NextResponse.json({ ok: true, source: data });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to update source",
      },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
      return NextResponse.json(
        { error: "SUPABASE_SERVICE_ROLE_KEY is required" },
        { status: 500 }
      );
    }

    if (!isValidAdminPassword(getAdminPassword(req))) {
      return unauthorized();
    }

    const payload = (await req.json().catch(() => null)) as {
      id?: unknown;
    } | null;
    const id = String(payload?.id ?? "").trim();
    if (!id) {
      return NextResponse.json({ error: "Missing source id" }, { status: 400 });
    }

    const { error } = await supabaseServer
      .from("career_utm_sources")
      .delete()
      .eq("id", id);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to delete source",
      },
      { status: 500 }
    );
  }
}

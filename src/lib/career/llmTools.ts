import {
  getOpenAIChatTools,
  getRealtimeTools,
  getStopAfterTalentToolNames,
  getTalentToolVoicePreambles,
  TALENT_TOOL_NAMES,
  type TalentToolChannel,
} from "@/lib/talentOnboarding/tools";
import { normalizeCareerPromptLocale } from "@/lib/career/promptLocale";
import { scopeCareerChatToolForOnboarding } from "@/lib/career/onboardingToolSchema";
import { shouldExposeConnectedGmailTool, withCareerGmailConnectionDescription } from "@/lib/career/gmailToolSelection";
import { isHarperRuntime } from "@/lib/career/harper/runtimeSwitch";
import { harperRealtimeToolCandidates } from "@/lib/career/harper/voice";

export type CareerOpenAIChatTool = ReturnType<
  typeof getOpenAIChatTools
>[number];
export type CareerRealtimeTool = ReturnType<typeof getRealtimeTools>[number];

export type CareerChatToolSelectionArgs = {
  background?: boolean;
  simulationActive?: boolean;
  simulationPreparation?: boolean;
  allowedToolNames?: readonly string[] | null;
  activeInternalFitHoldQuestion?: boolean | null;
  channel?: TalentToolChannel | null;
  hasActiveGmailIntegration?: boolean | null;
  isOnboardingDone?: boolean | null;
  responseLocale?: string | null;
};

export type CareerRealtimeToolSelectionArgs = {
  candidateTools?: readonly CareerRealtimeTool[] | null;
  enabledToolNames?: readonly string[] | null;
  preferredLocale?: string | null;
};

const EN_REALTIME_TOOL_VOICE_PREAMBLES: Partial<Record<string, string>> = {
  [TALENT_TOOL_NAMES.WEB_SEARCH]: "Give me a moment. I'll look that up.",
  [TALENT_TOOL_NAMES.READ_RECOMMENDED_OPPORTUNITIES]:
    "Let me quickly check the opportunities I recommended.",
  [TALENT_TOOL_NAMES.GET_ROLE_CONTEXT]:
    "Let me quickly check the details of that position.",
};

// /career LLM에 실제로 넘길 tool 목록을 고르는 곳.
//
// 주의:
// - tool의 schema와 실행 함수는 talentOnboarding/tools.ts에 있다.
// - 이 파일은 "어떤 상황의 LLM 호출에 어떤 tool을 노출할지"만 정한다.
// - 아래 목록에서 tool을 빼면 그 상황의 LLM tools에는 들어가지 않는다.
// - 단, registry 쪽에서 disabled 된 tool은 여기에 넣어도 최종 노출되지 않는다.
export const CAREER_CHAT_ONBOARDING_TOOL_NAMES = [
  "read_agent_messages", "contact_user",
  TALENT_TOOL_NAMES.UPDATE_LANGUAGE_SETTING,
  // 온보딩 중에도 사용자가 최신/외부 정보가 필요한 질문을 하면 웹 검색 허용.
  TALENT_TOOL_NAMES.WEB_SEARCH,
  // 온보딩 중 사용자가 말한 프로필 row memo 같은 저장 가능한 정보 기록.
  TALENT_TOOL_NAMES.UPDATE_TALENT_PROFILE,
  TALENT_TOOL_NAMES.UPSERT_DOCUMENT,
  TALENT_TOOL_NAMES.SAVE_JOB_POSTING,
  TALENT_TOOL_NAMES.LIST_DOCUMENTS,
  TALENT_TOOL_NAMES.READ_DOCUMENT,
  // 온보딩 텍스트 채팅에서 사용자가 URL을 줬을 때만 페이지 본문 확인.
  TALENT_TOOL_NAMES.OPEN_URL,
  // 온보딩 중이라도 특정 internal role 연결/우선 검토의 등록·철회를 명시적으로 요청하면 처리.
  TALENT_TOOL_NAMES.GET_INTERNAL_ROLES,
  TALENT_TOOL_NAMES.APPLY_TO_INTERNAL_ROLE,
  TALENT_TOOL_NAMES.ASSIGN_TO_ROLE,
  TALENT_TOOL_NAMES.LIST_PROFILES,
  TALENT_TOOL_NAMES.READ_PROFILE,
  // 실제 회사 연락에 대한 답변·후속 전달은 온보딩 상태와 무관하게 처리한다.
  TALENT_TOOL_NAMES.READ_COMPANY_CONNECTIONS,
  TALENT_TOOL_NAMES.CONTACT_COMPANY,
] as const;

export const CAREER_CHAT_VOICE_ONBOARDING_TOOL_NAMES = [
  // /api/talent/chat 이 voice channel로 호출될 때의 온보딩 tool.
  // voice 온보딩에서는 URL 열기, 추천 발송 설정 writer, additional-question selector를 노출하지 않는다.
  TALENT_TOOL_NAMES.UPDATE_TALENT_PROFILE,
] as const;

// 온보딩 완료 후 텍스트 채팅에서 노출할 tool allowlist.
export const CAREER_CHAT_POST_ONBOARDING_TOOL_NAMES = [
  // Harper's notes carry reasoning and work records across requests (docs/career-agent-harness-ko.md 4.1).
  "read_notes", "upsert_note",
  "upsert_company",
  "read_calendar", "write_calendar",
  "read_agent_messages", "contact_user",
  "manage_work",
  "manage_action_items",
  "manage_content_suggestions",
  "upsert_plan",
  // 사용자가 Harper 팀에 전달해 달라고 직접 요구할 때.
  "contact_harper_team",
  TALENT_TOOL_NAMES.UPDATE_LANGUAGE_SETTING,
  // 최신/외부 웹 정보가 필요한 질문용. 예: 최근 투자, 최신 뉴스.
  TALENT_TOOL_NAMES.WEB_SEARCH,
  // 사용자가 특정 URL을 주고 읽어달라고 할 때.
  TALENT_TOOL_NAMES.OPEN_URL,
  // 새 추천 공고를 찾아 저장할 때. 예: "미국 AI PM 공고 찾아줘".
  TALENT_TOOL_NAMES.LIST_MATCHINGS,
  TALENT_TOOL_NAMES.READ_MATCHING,
  TALENT_TOOL_NAMES.UPSERT_MATCHING,
  TALENT_TOOL_NAMES.SEARCH_OPPORTUNITIES,
  TALENT_TOOL_NAMES.UPSERT_OPPORTUNITIES,
  TALENT_TOOL_NAMES.READ_COMPANIES,
  TALENT_TOOL_NAMES.FOLLOW_COMPANY,
  TALENT_TOOL_NAMES.LIST_SCHEDULES,
  TALENT_TOOL_NAMES.READ_SCHEDULE,
  TALENT_TOOL_NAMES.UPSERT_SCHEDULE,
  TALENT_TOOL_NAMES.READ_TALENT_SCHEDULES,
  TALENT_TOOL_NAMES.UPSERT_TALENT_SCHEDULES,
  TALENT_TOOL_NAMES.LIST_PROFILES,
  TALENT_TOOL_NAMES.READ_PROFILE,
  TALENT_TOOL_NAMES.ASSIGN_TO_ROLE,
  TALENT_TOOL_NAMES.SAVE_JOB_POSTING,
  // 사용자가 명시적으로 고른 공개 Harper-connected 공고를 식별할 때.
  TALENT_TOOL_NAMES.GET_INTERNAL_ROLES,
  // 특정 internal role에 대한 후보자의 우선 검토/연결 요청을 등록하거나 철회할 때.
  TALENT_TOOL_NAMES.APPLY_TO_INTERNAL_ROLE,
  // 이미 추천/저장된 opportunity 이력을 읽을 때.
  // 예: "지난번 추천한 토스 공고 링크 뭐였지?"
  TALENT_TOOL_NAMES.READ_RECOMMENDED_OPPORTUNITIES,
  // 특정 posting roleId의 상세 role/company/recommendation context를 읽을 때.
  TALENT_TOOL_NAMES.GET_ROLE_CONTEXT,
  // 추천된 특정 포지션을 저장함/제외됨으로 보낼 때.
  TALENT_TOOL_NAMES.UPDATE_RECOMMENDED_OPPORTUNITY_FEEDBACK,
  // 최근 프로필/선호 변경, follow/unfollow 등 Career activity를 읽을 때.
  TALENT_TOOL_NAMES.READ_TALENT_ACTIVITY_EVENTS,
  // 온보딩 후에도 사용자가 "3일마다", "외부 공고 빼줘"처럼 추천 발송 설정을 말할 때.
  TALENT_TOOL_NAMES.UPDATE_SETTING,
  // 프로필 자체와 프로필 row 메모를 수정할 때.
  TALENT_TOOL_NAMES.UPDATE_TALENT_PROFILE,
  // 기본 context에 없는 사용자 기억을 더 읽거나 현재 탐색 기준/기억을 저장할 때.
  TALENT_TOOL_NAMES.READ_TALENT_CONTEXT,
  TALENT_TOOL_NAMES.WRITE_TALENT_CONTEXT,
  TALENT_TOOL_NAMES.USE_BROWSER,
  TALENT_TOOL_NAMES.SUGGEST_FORM,
  TALENT_TOOL_NAMES.WRITE_EMAIL,
  TALENT_TOOL_NAMES.UPSERT_DOCUMENT,
  TALENT_TOOL_NAMES.READ_CAREER_COACHING_LIST,
  // Eligible after onboarding; the capability resolver may defer this schema.
  // Its prompt keeps ordinary chat as the default without an intent classifier.
  TALENT_TOOL_NAMES.MANAGE_CAREER_COACHING_ACTIVITY,
  TALENT_TOOL_NAMES.LIST_DOCUMENTS,
  TALENT_TOOL_NAMES.READ_DOCUMENT,
  // 회사가 이전에 보낸 연락을 찾고, 첫 답변 이후에도 같은 연결로 전달할 때.
  TALENT_TOOL_NAMES.READ_COMPANY_CONNECTIONS,
  TALENT_TOOL_NAMES.CONTACT_COMPANY,
] as const;

export const CAREER_REALTIME_VOICE_ONBOARDING_TOOL_NAMES: readonly string[] = [
  TALENT_TOOL_NAMES.END_CALL,
];

// 실시간 voice call에서 온보딩 완료 후 노출 가능한 tool.
// 음성에서는 긴 페이지 본문이나 카드 UI가 필요한 tool은 빼고,
// 짧게 말로 답할 수 있는 tool만 둔다.
export const CAREER_REALTIME_VOICE_POST_ONBOARDING_TOOL_NAMES = [
  TALENT_TOOL_NAMES.APPLY_TO_INTERNAL_ROLE,
  TALENT_TOOL_NAMES.ASSIGN_TO_ROLE,
  TALENT_TOOL_NAMES.CONTACT_COMPANY,
  "read_agent_messages",
  TALENT_TOOL_NAMES.RECORD_CALL_ANSWERS,
  // 통화 종료는 Realtime voice 전용 로컬 tool로 처리한다.
  TALENT_TOOL_NAMES.END_CALL,
  // 통화에서 사용자가 추천 범위나 수신 범위를 명시적으로 확정하면
  // 채팅으로 돌려보내지 않고 같은 공통 writer로 바로 반영한다.
  TALENT_TOOL_NAMES.UPDATE_SETTING,
  TALENT_TOOL_NAMES.UPDATE_TALENT_PROFILE,
  TALENT_TOOL_NAMES.LIST_PROFILES,
  TALENT_TOOL_NAMES.READ_PROFILE,
  TALENT_TOOL_NAMES.READ_COMPANIES,
  TALENT_TOOL_NAMES.FOLLOW_COMPANY,
  TALENT_TOOL_NAMES.LIST_SCHEDULES,
  TALENT_TOOL_NAMES.READ_SCHEDULE,
  TALENT_TOOL_NAMES.UPSERT_SCHEDULE,
  TALENT_TOOL_NAMES.READ_TALENT_SCHEDULES,
  TALENT_TOOL_NAMES.UPSERT_TALENT_SCHEDULES,
  // 통화 중 최신 외부 정보가 꼭 필요할 때.
  TALENT_TOOL_NAMES.WEB_SEARCH,
  // 통화 중 이미 추천된 opportunity를 짧게 확인할 때.
  TALENT_TOOL_NAMES.READ_RECOMMENDED_OPPORTUNITIES,
  // 통화 중 이미 추천된 특정 role/posting의 상세 맥락을 확인할 때.
  TALENT_TOOL_NAMES.GET_ROLE_CONTEXT,
  // 음성에서도 같은 사용자별 숫자 ref로 기억을 조회·수정할 수 있다.
  TALENT_TOOL_NAMES.READ_TALENT_CONTEXT,
  TALENT_TOOL_NAMES.WRITE_TALENT_CONTEXT,
] as const;

function normalizeToolNames(toolNames?: readonly string[] | null) {
  if (!Array.isArray(toolNames)) return [];
  return toolNames
    .map((name) => String(name ?? "").trim())
    .filter((name) => name.length > 0);
}

function getOpenAIChatToolName(tool: CareerOpenAIChatTool) {
  return tool.function.name;
}

function isListedToolName(toolNames: readonly string[], toolName: string) {
  return toolNames.includes(toolName);
}

function applyAllowedToolNames<T>(
  tools: readonly T[],
  getName: (tool: T) => string,
  allowedToolNames?: readonly string[] | null
) {
  const allowedNames = normalizeToolNames(allowedToolNames);
  if (allowedNames.length === 0 && Array.isArray(allowedToolNames)) return [];
  if (allowedNames.length === 0) return [...tools];

  const allowedNameSet = new Set(allowedNames);
  return tools.filter((tool) => allowedNameSet.has(getName(tool)));
}

function shouldExposeCareerChatTool(
  toolName: string,
  args: CareerChatToolSelectionArgs
) {
  const channel = args.channel === "voice" ? "voice" : "chat";
  if (channel !== "chat" && (toolName === TALENT_TOOL_NAMES.USE_BROWSER || toolName === TALENT_TOOL_NAMES.SUGGEST_FORM)) return false;
  const isOnboardingActive = !Boolean(args.isOnboardingDone);

  if (toolName === TALENT_TOOL_NAMES.DELIVER_CAREER_EMAIL) return args.background === true;
  if (toolName === "contact_user") return args.background === true;
  // A background run has no user asking for it.
  if (toolName === "contact_harper_team") return args.background !== true;

  if (
    toolName === TALENT_TOOL_NAMES.UPDATE_LANGUAGE_SETTING &&
    channel !== "chat"
  ) {
    return false;
  }

  if (toolName === TALENT_TOOL_NAMES.WRITE_EMAIL) return !isOnboardingActive && channel === "chat";

  if (toolName === TALENT_TOOL_NAMES.SEARCH_CONNECTED_GMAIL) {
    return shouldExposeConnectedGmailTool(args);
  }

  if (isOnboardingActive) {
    if (channel === "voice") {
      return isListedToolName(
        CAREER_CHAT_VOICE_ONBOARDING_TOOL_NAMES,
        toolName
      );
    }

    return isListedToolName(CAREER_CHAT_ONBOARDING_TOOL_NAMES, toolName);
  }

  return isListedToolName(CAREER_CHAT_POST_ONBOARDING_TOOL_NAMES, toolName);
}

export function resolveCareerChatTools(args: CareerChatToolSelectionArgs) {
  const isOnboardingActive = !Boolean(args.isOnboardingDone);
  const selectedTools = applyAllowedToolNames(
    getOpenAIChatTools("chat", {
      responseLocale: args.responseLocale,
    })
      .filter((tool) =>
        shouldExposeCareerChatTool(getOpenAIChatToolName(tool), args)
      )
      .map((tool) =>
        withCareerGmailConnectionDescription(
          scopeCareerChatToolForOnboarding(tool, isOnboardingActive),
          args.hasActiveGmailIntegration
        )
      ),
    getOpenAIChatToolName,
    args.allowedToolNames
  );
  const toolNames = selectedTools.map(getOpenAIChatToolName);
  const toolNameSet = new Set(toolNames);
  const stopAfterToolNames = getStopAfterTalentToolNames("chat").filter(
    (name) => toolNameSet.has(name)
  );

  return {
    stopAfterToolNames,
    toolNames,
    tools: selectedTools,
  };
}

/** Every chat tool's name (before the per-turn selection): the base of an allow list that only takes some away. */
export function careerChatToolNames(): string[] {
  return getOpenAIChatTools("chat").map(getOpenAIChatToolName);
}

/** Compatibility for old entry points; new requests use ordinary Career tools. */
export function canStartApplication(args: CareerChatToolSelectionArgs) {
  return resolveCareerChatTools(args).toolNames.includes(TALENT_TOOL_NAMES.USE_BROWSER);
}

export function getCareerRealtimeToolCandidates(
  preferredLocale?: string | null,
  options?: { includeCareerCoachingActivity?: boolean }
) {
  // Harper runtime: a call offers Harper's voice tool list plus the call's own tools (harper/voice.ts).
  if (isHarperRuntime()) return harperRealtimeToolCandidates(preferredLocale) as CareerRealtimeTool[];
  const enabledVoiceToolNames = new Set<string>([
    ...CAREER_REALTIME_VOICE_ONBOARDING_TOOL_NAMES,
    ...CAREER_REALTIME_VOICE_POST_ONBOARDING_TOOL_NAMES,
  ]);
  if (options?.includeCareerCoachingActivity) {
    enabledVoiceToolNames.add(
      TALENT_TOOL_NAMES.MANAGE_CAREER_COACHING_ACTIVITY
    );
  }
  return getRealtimeTools("voice", { responseLocale: preferredLocale }).filter(
    (tool) => enabledVoiceToolNames.has(tool.name)
  );
}

export function getCareerRealtimeToolVoicePreambles(
  toolNames: readonly string[],
  preferredLocale?: string | null
) {
  const toolNameSet = new Set(toolNames);
  const preambles = Object.fromEntries(
    Object.entries(getTalentToolVoicePreambles("voice")).filter(([name]) =>
      toolNameSet.has(name)
    )
  );
  if (normalizeCareerPromptLocale(preferredLocale) !== "en") return preambles;

  return Object.fromEntries(
    Object.entries(preambles).map(([name, value]) => [
      name,
      EN_REALTIME_TOOL_VOICE_PREAMBLES[name] ?? value,
    ])
  );
}

export function resolveCareerRealtimeTools(
  args: CareerRealtimeToolSelectionArgs
) {
  const enabledToolNames = normalizeToolNames(args.enabledToolNames);
  const enabledToolNameSet = new Set(enabledToolNames);
  const candidateTools = [
    ...(args.candidateTools ??
      getCareerRealtimeToolCandidates(args.preferredLocale)),
  ];
  const tools =
    enabledToolNames.length > 0
      ? candidateTools.filter((tool) => enabledToolNameSet.has(tool.name))
      : [];
  const toolNames = tools.map((tool) => tool.name);

  return {
    toolNames,
    tools,
    toolVoicePreambles: getCareerRealtimeToolVoicePreambles(
      toolNames,
      args.preferredLocale
    ),
  };
}

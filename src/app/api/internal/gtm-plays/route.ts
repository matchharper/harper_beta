import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import type { User } from "@supabase/supabase-js";
import { requireInternalApiUser, toInternalApiErrorResponse } from "@/lib/internalApi";
import { billingErrorResponse } from "@/lib/org/billing/http";
import { GtmWritesOffError, gtmWritesEnabled } from "@/lib/gtmPlays/constants";
import { listApplyFunnel, listCompanyApplications, loadCandidatePagePreview } from "@/lib/gtmPlays/applyFunnel.server";
import {
  readLinkedinJobBoard, saveLinkedinJobBoardAdvice, syncLinkedinJobBoard,
} from "@/lib/gtmPlays/linkedinBoard/store.server";
import { writeLinkedinJobBoardAdvice } from "@/lib/gtmPlays/linkedinBoard/advice.server";
import { backfillResendEmailEvents } from "@/lib/gtmPlays/mailStatus/backfill.server";
import { readMailStatus } from "@/lib/gtmPlays/mailStatus/store.server";
import { APPLICANT_FILE_MAX_BYTES } from "@/lib/gtmPlays/agent/applicantSheet";
import { importApplicantFile } from "@/lib/gtmPlays/agent/applicantUpload.server";
import { AGENT_CONFIG_ID } from "@/lib/gtmPlays/agent/config";
import { NUMBERS_ROWS } from "@/lib/gtmPlays/agent/numbers";
import { readAgentThread, withThreadSummaries } from "@/lib/gtmPlays/agent/threadViews.server";
import { listAgentConfigs } from "@/lib/gtmPlays/agent/config.server";
import { agentCompanyNumbers } from "@/lib/gtmPlays/agent/companyNumbers.server";
import { agentConversationHealth } from "@/lib/gtmPlays/agent/conversationViews.server";
import { listAgentLog, listAgentSearchLog } from "@/lib/gtmPlays/agent/log.server";
import { normalizeSignalSettings } from "@/lib/gtmPlays/agent/tuning";
import { MAX_SENDERS, normalizeSenders } from "@/lib/gtmPlays/agent/senders";
import { agentSendersView } from "@/lib/gtmPlays/agent/senderViews.server";
import { CANDIDATE_CHANNELS, normalizeChannelSettings, type AgentCandidateChannel } from "@/lib/gtmPlays/agent/channels";
import {
  cleanHandoffSlackUserId, DEFAULT_REPLY_AGENT_ENABLED,
} from "@/lib/gtmPlays/agent/settingsFields";
import { clampSendHours, SEND_HOURS_LIMIT } from "@/lib/gtmPlays/agent/people";
import { AGENT_EXCLUDE_BUCKETS, AGENT_PEOPLE_MAX, type AgentExcludeBucket } from "@/lib/gtmPlays/agent/funnel";
import { AGENT_STAGES, LOG_AFTER_FILTERS, LOG_FIND_FILTERS, type AgentStage } from "@/lib/gtmPlays/agent/stage";
import { readAgentSettings } from "@/lib/gtmPlays/agent/store.server";
import {
  AgentActionError,
  agentChannelsToday,
  agentFunnel,
  agentHealth,
  agentNumbers,
  enableAgent,
  listAgentPeopleLog,
  listAgentRuns,
  listCustomerRoleOptions,
  markReplied,
  saveAgentSettingsFromForm,
  setPostingVerdict,
  skipPerson,
  startManualRun,
  stopAgent,
} from "@/lib/gtmPlays/agent/views.server";

import { NETWORK_REQUEST_KINDS, type NetworkRequestKind } from "@/lib/network/requests";
import { POST_CATEGORIES, POST_POSTERS } from "@/lib/network/outreach/types";
import { NetworkPostsError, findPostEmail, searchPosts } from "@/lib/network/outreach/posts.server";
import { draftOutreach, postDetail, postList, replyNow, sendDraft, teamMail, threadDetail, threadList } from "@/lib/network/outreach/ops.server";
import { NetworkSendRefused } from "@/lib/network/outreach/turn.server";

export const runtime = "nodejs";
export const maxDuration = 300;

const uuid = z.string().uuid();
const days = z.coerce.number().int().min(1).max(365).default(90);
/** #5 period: 최근 N일, or a custom range of KST days (both ends YYYY-MM-DD); agent/period.ts resolves and clamps it. */
const periodDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish();
const agentPeriod = { days: days.default(30), from: periodDay, to: periodDay };

type Handler = (data: unknown, user: User) => Promise<unknown>;

// gtm agent
const agentSourceId = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,79}$/);
/**
 * 설정 저장 from the settings form. No `enabled` (only the switch turns the agent on or off: an unknown key is dropped),
 * and `version`, the settings version the form was loaded from (a save from an older screen is turned away).
 */
const agentSettingsSchema = z.object({
  version: z.number().int().min(1).optional(),
  senderName: z.string().trim().max(100).nullable().transform((value) => value || null),
  senderEmail: z.string().trim().toLowerCase().max(320).nullable().transform((value) => value || null)
    .refine((value) => value === null || /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(value), "메일 주소 형식이 아니에요."),
  dailyMailCap: z.number().int().min(0).max(500),
  dailyCostUsd: z.number().min(0).max(1_000),
  /**
   * Korea-time hours, always within 8–21 (agent/people.ts SEND_HOURS_LIMIT: no ads at night without separate consent):
   * an hour outside is moved to the nearest allowed one.
   */
  sendStartHour: z.number().int().transform((hour) => clampSendHours(hour, SEND_HOURS_LIMIT.end).startHour),
  sendEndHour: z.number().int().transform((hour) => clampSendHours(SEND_HOURS_LIMIT.start, hour).endHour),
  /** Korea-time weekdays, 0 = Sunday … 6 = Saturday. */
  sendWeekdays: z.array(z.number().int().min(0).max(6)).max(7)
    .transform((days) => [...new Set(days)].sort((a, b) => a - b))
    .refine((days) => days.length > 0, "보내는 요일을 하루 이상 골라 주세요."),
  followupDays: z.number().int().min(1).max(60),
  quietDaysAfterEnd: z.number().int().min(0).max(365),
  /** 사람 찾기 settings: checked and clamped by normalizeSignalSettings when saved and read. */
  signals: z.record(z.string(), z.unknown()),
  /** Each channel's on/off and daily max: checked and clamped by normalizeChannelSettings (agent/channels.ts). */
  channels: z.record(z.string(), z.unknown()).default({}),
  /** The mailboxes the agent sends from, in order (agent/senders.ts normalizeSenders); none: the one sender above. */
  senders: z.array(z.unknown()).max(MAX_SENDERS).default([]),
  /** The switches under 켜짐/꺼짐 (agent/switches.ts): first mails, follow-ups, Ashley's replies and the mails they lead to. */
  firstMailEnabled: z.boolean().default(true),
  followupEnabled: z.boolean().default(true),
  replyAgentEnabled: z.boolean().default(DEFAULT_REPLY_AGENT_ENABLED),
  handoffSlackUserId: z.string().trim().max(100).nullish()
    .refine((value) => !value || cleanHandoffSlackUserId(value) !== null, "Slack 사용자 ID 형식이 아니에요(예: U01ABCDEF).")
    .transform((value) => cleanHandoffSlackUserId(value)),
}).refine((value) => value.sendStartHour < value.sendEndHour, {
  message: "보내는 시간의 시작이 끝보다 빨라야 해요.", path: ["sendEndHour"],
});
const agentStatus = z.enum(["found", "excluded", "no_fit", "matched", "drafted", "approved", "sent", "skipped", "replied", "ended", "failed"]);
const agentSource = agentSourceId;
/** A 설정 묶음's id (agent/config.ts). */
const agentConfigId = z.string().regex(AGENT_CONFIG_ID);
const includeTest = z.boolean().default(false);
// 링크드인 공고 현황 (tab 6): a read of the Recruiter screens (docs/scheduled/linkedin-jobs-board-sync-ko.md) and its TL;DR.
const boardDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const boardInstant = z.string().datetime({ offset: true }).transform((value) => new Date(value).toISOString());
const boardEvent = z.object({ d: boardDay, kind: z.enum(["repost", "edit", "role"]), note: z.string().optional() });
const linkedinBoardSync = z.object({
  /** When the Recruiter screens were read (default: now). Harper numbers are counted up to this time. */
  observedAt: boardInstant.optional().transform((value) => value ?? new Date().toISOString()),
  /** true: `projects` is every open project, so the others are closed. */
  complete: z.boolean().default(false),
  /** Every open project id, when the projects are sent in several calls (closing looks at this, not only `projects`). */
  openIds: z.array(z.string().trim().min(1)).optional(),
  slots: z.object({ used: z.number().int().min(0), total: z.number().int().min(0) }).nullish(),
  /** The open projects this read could not read (the button sends it with its last call). */
  missed: z.array(z.object({ id: z.string().trim().min(1), name: z.string(), reason: z.string() })).optional(),
  projects: z.array(z.object({
    id: z.string().trim().min(1),
    project: z.string().trim().min(1),
    title: z.string().trim().min(1),
    body: z.string().nullish(),
    slug: z.string().trim().min(1).nullish(),
    posted: boardDay,
    expires: boardDay.nullish(),
    listViews: z.number().int().min(0).nullish(),
    periods: z.array(z.tuple([boardDay, boardDay.nullable()])).optional(),
    days: z.record(boardDay, z.tuple([z.number().int().min(0), z.number().int().min(0)]).nullable()).optional(),
    obs: z.array(z.tuple([boardInstant, boardDay, z.number().int().min(0)])).optional(),
    events: z.array(boardEvent).optional(),
    content: z.record(boardDay, z.object({ title: z.string().optional(), body: z.string().optional(), slug: z.string().nullish() })).optional(),
    liFrom: boardDay.nullish(),
  })),
  /** Reports of known projects the read did not list as open: closes them on LinkedIn's closing day (sync.ts applyClosedRead). */
  closedReads: z.array(z.object({
    id: z.string().trim().min(1),
    days: z.record(boardDay, z.tuple([z.number().int().min(0), z.number().int().min(0)]).nullable()),
    periods: z.array(z.tuple([boardDay, boardDay.nullable()])),
  })).optional(),
});
const linkedinBoardAdvice = z.object({
  generatedAt: boardInstant.optional().transform((value) => value ?? new Date().toISOString()),
  asOf: boardInstant.optional(),
  basis: z.string().optional(),
  items: z.array(z.object({
    lead: z.string().trim().min(1),
    body: z.string(),
    refs: z.array(z.tuple([z.string(), z.string()])).default([]),
  })),
});

/** #5 writes need the same switch as the other plays (sending, paid runs, records). */
// Part-time 테스트 (/network): 보낸 연락과 연락할 글
const networkPage = { limit: z.number().int().min(1).max(200).default(100), offset: z.number().int().min(0).default(0) };
const networkEmail = z.string().trim().toLowerCase().max(320).regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "메일 주소 형식이 아니에요.");
const networkPostFilter = z.object({
  ...networkPage,
  category: z.enum(POST_CATEGORIES).nullish(),
  poster: z.enum(POST_POSTERS).nullish(),
  korea: z.boolean().nullish(),
  hasEmail: z.boolean().nullish(),
  q: z.string().trim().max(100).nullish(),
});
/** Harper가 쓴 첫 메일을 사람이 읽고 고친 것. 코드와 요청 초안은 받은 그대로 돌려준다. */
const networkDraft = z.object({
  postId: uuid,
  toEmail: networkEmail,
  code: z.string().regex(/^n[a-z0-9]{11}$/),
  link: z.string().max(500),
  subject: z.string().trim().min(1).max(300),
  body: z.string().trim().min(1).max(20_000),
  name: z.string().trim().max(200).nullable(),
  company: z.string().trim().max(200).nullable(),
  note: z.string().max(5_000).nullable(),
  request: z.object({
    company: z.string().max(200), postUrl: z.string().max(1_000), postLabel: z.string().max(200),
    kind: z.enum(NETWORK_REQUEST_KINDS.map((kind) => kind.id) as [string, ...string[]]),
    subject: z.string().max(300), body: z.string().max(5_000),
  }),
});

function assertAgentWrites() {
  if (!gtmWritesEnabled()) throw new GtmWritesOffError();
}

const handlers: Record<string, Handler> = {
  config: async () => ({ writes: gtmWritesEnabled() }),

  /** 링크드인 공고 현황: the stored board, read only (the screen works the numbers out from it). */
  "linkedinBoard.view": async () => readLinkedinJobBoard(),
  /** A read of the Recruiter screens folded into the board; Harper numbers are recounted up to that read. */
  "linkedinBoard.sync": async (data) => {
    assertAgentWrites();
    return syncLinkedinJobBoard(linkedinBoardSync.parse(data));
  },
  /** A TL;DR written elsewhere, saved as given (kept for a hand-written one; a press writes its own below). */
  "linkedinBoard.advice": async (data) => {
    assertAgentWrites();
    return saveLinkedinJobBoardAdvice(linkedinBoardAdvice.parse(data));
  },
  /** 업데이트 하기, after its numbers are saved: a new TL;DR from the saved board (the automatic update does not call it). */
  "linkedinBoard.writeAdvice": async () => {
    assertAgentWrites();
    return writeLinkedinJobBoardAdvice();
  },

  /** 메일 현황: every sending domain and GTM mailbox against the limits that stop it, for the period; read only. */
  "mail.status": async (data) => readMailStatus(z.object(agentPeriod).parse(data)),
  /**
   * 메일 현황 · 지난 30일 채우기: turns on the Resend webhook's email.sent (first call) and fills the Resend mail record
   * from Resend's list, one budgeted call at a time (the screen passes the cursor back until done).
   */
  "mail.backfill": async (data) => {
    assertAgentWrites();
    return backfillResendEmailEvents({ cursor: z.object({ cursor: z.string().max(200).nullish() }).parse(data).cursor ?? null });
  },

  "funnel.list": async (data) => listApplyFunnel(z.object({ days: days.default(30) }).parse(data)),
  "funnel.applications": async (data) => listCompanyApplications(z.object({
    // A company's workspace id, or 'mail:<domain>' for a mail domain no company on Harper has.
    key: z.union([uuid, z.string().regex(/^mail:[a-z0-9._-]{1,253}$/)]),
    days: days.default(30),
  }).parse(data)),
  "funnel.candidate": async (data) => ({ preview: await loadCandidatePagePreview(z.object({ talentId: uuid }).parse(data).talentId) }),

  /** #5: settings, numbers and the latest runs, read only. */
  "agent.overview": async (data) => {
    const input = z.object({ ...agentPeriod, includeTest }).parse(data);
    const [settings, funnel, runs, health, conversation] = await Promise.all([
      readAgentSettings(), agentFunnel(input), listAgentRuns(10), agentHealth(), agentConversationHealth(),
    ]);
    return { settings, funnel, runs, health, conversation };
  },
  /** 수치 · 후보: 합계 + a row per site, day or search query, with every step's columns (the panel picks the step). */
  "agent.numbers": async (data) => agentNumbers(z.object({
    ...agentPeriod, includeTest, rows: z.enum(NUMBERS_ROWS), source: agentSource.nullish(), configId: agentConfigId.nullish(),
  }).parse(data)),
  /** Today's mails per channel (and their people) and why the brake turned a channel off, read only. */
  "agent.channels": async () => agentChannelsToday(),
  /** 보내는 메일함: each mailbox's facts (how it sends, why it cannot, today, its last days, its domain's spam rate). */
  "agent.senders": async () => agentSendersView(),
  /** 고객사 공고 아웃리치 (설정): the customer Roles Ops can pick, by company, with the first mails each carried; read only. */
  "agent.customerRoles": async () => listCustomerRoleOptions(),
  /** 수치 · 회사: what the period's candidates led to at outside companies (company mails) and Harper customers. */
  "agent.companyNumbers": async (data) => agentCompanyNumbers(z.object({ ...agentPeriod, includeTest }).parse(data)),
  /** 설정 묶음: every configuration the agent ran with (what each contained), the first used first. */
  "agent.configs": async () => ({ configs: await listAgentConfigs() }),
  /** 로그 · 사람: the numbers' people with the numbers' own filters (a number click shows exactly its people). */
  "agent.people": async (data) => withThreadSummaries(await listAgentPeopleLog(z.object({
    ...agentPeriod, includeTest, source: agentSource.nullish(),
    stage: z.enum(AGENT_STAGES as [AgentStage, ...AgentStage[]]).nullish(), after: z.enum(LOG_AFTER_FILTERS).nullish(),
    find: z.enum(LOG_FIND_FILTERS).nullish(),
    // A 채널 row's people (agent/channels.ts), and the 돕는 쪽 line's people (the givers, left out otherwise).
    channel: z.enum(CANDIDATE_CHANNELS as [AgentCandidateChannel, ...AgentCandidateChannel[]]).nullish(), givers: z.boolean().default(false),
    // A 계정 row's people: the mailbox their first mail went from, or "none" (numbers.ts NO_SENDER: no mail yet).
    sender: z.string().trim().toLowerCase().min(1).max(320).nullish(),
    reason: z.enum(AGENT_EXCLUDE_BUCKETS as [AgentExcludeBucket, ...AgentExcludeBucket[]]).nullish(),
    runId: uuid.nullish(), tuningVersion: z.string().max(40).nullish(), configId: agentConfigId.nullish(), q: z.string().max(200).nullish(),
    // The people found by this search query ("" = the uploaded-file people, who have none), an explicit set (수치 · 회사:
    // up to every person one read takes, so a 합계 number opens too) and 사람이 볼 답장; with ids or awaitingHuman the
    // period does not apply.
    searchQuery: z.string().max(300).nullish(), ids: z.array(uuid).max(AGENT_PEOPLE_MAX).nullish(), awaitingHuman: z.boolean().default(false),
    limit: z.number().int().min(1).max(200).default(50), offset: z.number().int().min(0).default(0),
  }).parse(data))),
  /** 로그 · 사람, one person: everything that happened with them (and about them at companies), in one time order. */
  "agent.thread": async (data) => ({ thread: await readAgentThread(z.object({ id: uuid }).parse(data).id) }),
  /** #5 로그: who got which mail and why (or every step), newest first. */
  /** 검색 기록: one line per search (a site in a run) and per uploaded applicant file, newest first. */
  "agent.searches": async (data) => listAgentSearchLog(z.object({
    ...agentPeriod, includeTest, limit: z.number().int().min(1).max(300).default(100),
  }).parse(data)),
  "agent.log": async (data) => listAgentLog(z.object({
    ...agentPeriod, source: z.string().max(40).nullish(), mailsOnly: z.boolean().default(true), includeTest,
    limit: z.number().int().min(1).max(200).default(50), offset: z.number().int().min(0).default(0),
  }).parse(data)),
  "agent.settings.save": async (data, user) => {
    assertAgentWrites();
    const { version, ...input } = agentSettingsSchema.parse(data);
    const senders = normalizeSenders(input.senders);
    if (senders.dropped) throw new AgentActionError("보내는 메일함 주소를 확인해 주세요 (형식이 틀렸거나 같은 주소가 두 번 있어요).");
    return {
      settings: await saveAgentSettingsFromForm({
        settings: {
          ...input, signals: normalizeSignalSettings(input.signals).settings, channels: normalizeChannelSettings(input.channels).settings,
          senders: senders.senders,
          // The store works out the 2-week window from the switches (agent/switches.ts); the form never sets it.
          followupShareFreeUntil: null,
        },
        loadedVersion: version ?? null, userId: user.id,
      }),
    };
  },
  /** The switch on (the switch off is agent.stop). */
  "agent.enable": async (_data, user) => {
    assertAgentWrites();
    return { settings: await enableAgent({ userId: user.id }) };
  },
  /** A LinkedIn Recruiter applicant export dropped on /ops #5 (.xlsx/.csv as base64) → an import run of the new people. */
  "agent.applicants.upload": async (data, user) => {
    assertAgentWrites();
    const input = z.object({
      fileName: z.string().trim().min(1).max(300),
      base64: z.string().min(1).max(Math.ceil(APPLICANT_FILE_MAX_BYTES / 3) * 4 + 4),
      isTest: z.boolean().default(false),
    }).parse(data);
    const bytes = new Uint8Array(Buffer.from(input.base64, "base64"));
    return importApplicantFile({ fileName: input.fileName, bytes, isTest: input.isTest, userId: user.id });
  },
  "agent.run.start": async (data, user) => {
    assertAgentWrites();
    return { run: await startManualRun({ userId: user.id, isTest: z.object({ isTest: z.boolean().default(false) }).parse(data).isTest }) };
  },
  /** 긴급 중지 works with writes off too: it only stops. */
  "agent.stop": async (_data, user) => stopAgent({ userId: user.id }),
  "agent.person.skip": async (data, user) => {
    assertAgentWrites();
    const input = z.object({ id: uuid, reason: z.string().max(500).default("") }).parse(data);
    return { person: await skipPerson({ id: input.id, userId: user.id, reason: input.reason }) };
  },
  "agent.person.replied": async (data, user) => {
    assertAgentWrites();
    const input = z.object({ id: uuid, text: z.string().max(8_000).default(""), stop: z.boolean().default(false) }).parse(data);
    return { person: await markReplied({ id: input.id, userId: user.id, text: input.text, stop: input.stop }) };
  },
  /** 맞음 / 안 맞음 on one proposed posting (null clears it); the posting is its place in the list, checked by Role and title. */
  "agent.posting.verdict": async (data, user) => {
    assertAgentWrites();
    const input = z.object({
      id: uuid, index: z.number().int().min(0).max(9), roleId: z.string().max(100).nullable(), title: z.string().max(2_000),
      verdict: z.enum(["right", "wrong"]).nullable(),
    }).parse(data);
    return {
      person: await setPostingVerdict({
        id: input.id, ref: { index: input.index, roleId: input.roleId, title: input.title }, value: input.verdict, userId: user.id,
      }),
    };
  },

  // Part-time 테스트 (/network)
  /** 보낸 연락: 대화마다 어디까지 갔는지(보냄·열람·링크 방문·버튼·제출·답장). */
  "network.threads": async (data) => threadList(z.object({ ...networkPage, teamTurn: z.boolean().optional() }).parse(data)),
  "network.thread": async (data) => ({ detail: await threadDetail(z.object({ id: uuid }).parse(data).id) }),
  /** 연락할 곳: 사람을 찾는 LinkedIn 글. */
  "network.posts": async (data) => postList(networkPostFilter.parse(data)),
  "network.post": async (data) => ({ detail: await postDetail(z.object({ id: uuid }).parse(data).id) }),
  /** treg로 LinkedIn 글을 검색해 처음 보는 글을 읽어 둔다(쪽마다 약 $0.004와 글 읽는 모델 비용). */
  "network.search": async (data) => {
    assertAgentWrites();
    return searchPosts(z.object({
      query: z.string().trim().min(1).max(200), days: z.number().int().min(1).max(30).default(7), pages: z.number().int().min(1).max(4).default(1),
    }).parse(data));
  },
  /** 글쓴이의 메일을 treg로 찾는다(한 번에 최대 $0.17). */
  "network.findEmail": async (data) => {
    assertAgentWrites();
    return findPostEmail(z.object({ postId: uuid }).parse(data).postId);
  },
  /** Harper가 글을 읽고 첫 메일을 쓴다. 아무것도 저장하거나 보내지 않는다: 사람이 읽고 보내기를 누른다. */
  "network.draft": async (data) => ({ draft: await draftOutreach(z.object({ postId: uuid, toEmail: networkEmail }).parse(data)) }),
  "network.send": async (data, user) => {
    assertAgentWrites();
    const draft = networkDraft.parse(data);
    return { thread: await sendDraft({ ...draft, request: { ...draft.request, kind: draft.request.kind as NetworkRequestKind } }, user.id) };
  },
  /** 답하지 못한 메일·제출에 Harper가 다시 답한다. */
  "network.reply": async (data) => {
    assertAgentWrites();
    return replyNow(z.object({ id: uuid }).parse(data).id);
  },
  /** 팀원이 대화에 직접 쓴 메일을 보낸다(sendId: 화면이 글 하나에 한 번 만드는 값, 두 번 눌러도 한 통). */
  "network.teamMail": async (data, user) => {
    assertAgentWrites();
    return teamMail(z.object({ threadId: uuid, body: z.string().trim().min(1).max(20_000), sendId: uuid }).parse(data), user.id);
  },
};

export async function POST(request: NextRequest) {
  try {
    const user = await requireInternalApiUser(request);
    const body = (await request.json().catch(() => null)) as { action?: unknown; data?: unknown } | null;
    const handler = typeof body?.action === "string" ? handlers[body.action] : undefined;
    if (!handler) return NextResponse.json({ error: "알 수 없는 action이에요." }, { status: 400 });
    const result = await handler(body?.data ?? {}, user);
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof GtmWritesOffError) return NextResponse.json({ error: error.message, writesOff: true }, { status: 409 });
    if (error instanceof AgentActionError || error instanceof NetworkSendRefused || error instanceof NetworkPostsError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    if (error instanceof z.ZodError) {
      // Name the field and the rule, so the screen says what to fix (e.g. "jd.description: …").
      const issue = error.issues[0];
      const where = issue ? ` (${issue.path.join(".") || "입력"}: ${issue.message})` : "";
      return NextResponse.json({ error: `입력값을 확인해 주세요${where}.`, issues: error.issues }, { status: 400 });
    }
    const billing = billingErrorResponse(error);
    if (billing) return billing;
    console.error("[internal/gtm-plays]", error);
    // Database errors are plain objects, not Error: show their message too (staff only), so the screen says why.
    if (!(error instanceof Error) && error && typeof error === "object" && "message" in error) {
      return NextResponse.json({ error: `요청을 처리하지 못했어요: ${String(error.message).slice(0, 300)}` }, { status: 500 });
    }
    return toInternalApiErrorResponse(error, "요청을 처리하지 못했어요.");
  }
}

import { useState, type ReactNode } from "react";
import { cx, opsTheme } from "@/components/ops/theme";
import {
  CHANNEL_DAILY_MAX_LIMITS, CHANNEL_LABELS, COMPANY_CHANNELS, FILL_CHANNELS, MAIN_CHANNELS, REQUEST_CHANNELS, hasDailyMax, type AgentChannelKey,
  type ChannelSetting,
} from "@/lib/gtmPlays/agent/channels";
import { CUSTOMER_PROFILE_DAILY_MAX_LIMITS, CUSTOMER_ROLE_DAILY_MAX_LIMITS, DEFAULT_CUSTOMER_ROLES, type CustomerRoleSettings } from "@/lib/gtmPlays/agent/customerRoles";
import { clampSendHours, SEND_HOURS_LIMIT } from "@/lib/gtmPlays/agent/people";
import { normalizeDomain, signalSourceInfo, type SignalSourceGroup } from "@/lib/gtmPlays/agent/signals";
import { defaultSignalSourceSetting, type SignalSourceSetting } from "@/lib/gtmPlays/agent/tuning";
import type { AgentSettings } from "@/lib/gtmPlays/agent/types";
import type { ChannelBrake } from "@/lib/gtmPlays/agent/store.server";
import type { CustomerRoleCompany } from "@/lib/gtmPlays/agent/views.server";
import type { AgentSendersView } from "@/lib/gtmPlays/agent/senderViews.server";
import { agentDayCap, primarySender } from "@/lib/gtmPlays/agent/senders";
import { formatKst, useGtmAction } from "../api";
import { Button, ErrorNotice, Hint, Select, TextInput } from "../ui";
import AgentSendersField, { initialSenders, sendersWarning } from "./AgentSendersField";
import { WEEKDAYS, sourceLabel } from "./labels";

const GROUP_LABEL: Record<SignalSourceGroup, string> = { sns: "SNS", community: "개발자 커뮤니티", blog: "블로그", web: "직접 추가한 곳" };
const GROUPS: SignalSourceGroup[] = ["sns", "community", "blog", "web"];
const groupOf = (source: string): SignalSourceGroup => {
  try {
    return signalSourceInfo(source).group;
  } catch {
    return "web";
  }
};

/**
 * Same rule as the sender check before sending (agent/mailRules.ts agentSenderProblem): a name and an address are
 * needed, any domain. Kept here until that file is merged.
 */
export function agentSenderWarning(name: string | null | undefined, email: string | null | undefined): string | null {
  if (!name?.trim() || !email?.trim()) return "발송 꺼짐: 보내는 주소를 넣어 주세요";
  if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(email.trim())) return "보내는 메일 주소 형식이 아니에요.";
  return null;
}

/** The save's dailyMailCap (route.ts: 0..500, the column's own check); the agent goes by each mailbox's daily max. */
const DAILY_MAIL_CAP_FIELD_MAX = 500;

const HINTS = {
  dailyCostUsd: "하루 비용 상한이에요(Ashley 답장 비용은 빼요). 닿으면 그날은 찾기·보내기를 멈춰요.",
  hours: "고른 요일·시간(한국 시간)에만 메일을 보내요. 새 사람 찾기와 메일 쓰기도 고른 요일에만 해요. 시간은 8시~21시 안에서만 골라요.",
  followupDays: "메일을 보낸 뒤 반응이 없으면 이만큼 지나서 후속 메일을 한 번 보내요. 그래도 없으면 끝내요.",
  quietDays: "끝난 사람에게는 이 기간 동안 다시 연락하지 않아요.",
  switches:
    "켜짐/꺼짐 아래에서 하나씩 켜고 꺼요. 첫 메일을 끄면 새 사람 찾기와 메일 쓰기도 멈춰요. 답장을 끄면 Ashley 답장과, 답장에서 이어지는 회사 메일·공고 요청 메일이 멈춰요. 꺼져 있어도 받은 답장은 계속 읽어 둬요. 후속 메일을 다시 켜면 2주 동안은 메일함 하루 최대의 30% 상한 없이 보내요. 첫 메일을 켜면 콜드 한도 일정이 있는 메일함은 시드 점검 2번 연속 통과(다른 메일함이 최근 통과했으면 1번) 뒤 자동으로 시작하고, 건강 게이트가 멈춘 메일함은 2번 연속 통과 뒤 한 단계 낮춰 자동으로 다시 보내요. 반송·스팸 신고로 멈춘 메일함은 직접 다시 켜요.",
  search: "에이전트가 사람을 어디서 찾을지 정해요. 링크드인 지원자 파일은 위에서 따로 올려요.",
  sources: "체크한 곳과 목록 밖 웹에서 사람을 찾아요. 곳마다 검색 예산은 에이전트가 지난 결과를 보고 매일 나눠요. 링크드인 최신 글: treg로 링크드인 자체 검색을 해서 최근 7일 글을 최신순으로 읽어요. 웹 검색에 아직 안 잡힌 어제오늘 글이 나와요. 검색 한 번에 약 $0.002예요.",
  blocked: "여기 넣은 도메인에서는 검색하지도, 사람을 남기지도 않아요. 이 도메인의 주소나 이 도메인 회사에 다니는 후보, 이 회사의 채용 글에도 메일을 보내지 않아요.",
  newDomains: "최근 목록 밖 웹에서 사람을 찾은 도메인이에요. '목록에 넣기'는 1번에, '막기'는 2번에 넣어요.",
  channels: "에이전트가 사람을 찾는 길이에요. 끈 채널의 사람에게는 메일을 쓰지도 보내지도 않아요.\n품질 점검: 최근 14일 첫 메일이 100통을 넘은 채널은, 7일 가입률과 48시간 답장률이 둘 다 3% 미만이거나 수신 거부가 2%를 확실히 넘으면(우연으로 볼 수 없을 때: 100통 중 5명, 300통 중 10명, 1,000통 중 28명부터) 자동으로 꺼요. 다시 켜는 건 여기서 직접 해요.",
  addressSources: "주소를 어디서 얻었는지(출처)별로 최근 30일 첫 메일 반송을 봐요. 50통부터 판단해요.\n반송 1% 초과: treg 확인을 통과한 주소만 보내요 (treg가 찾은 주소는 찾을 때 이미 확인됐어요).\n반송 3% 초과: 그 출처 주소로는 보내지 않고 슬랙에 알려요.\n30일이 지나 반송이 내려가면 저절로 풀려요.",
  mainChannels: "메일함마다 하루 최대 안에서 보내요.",
  fillChannels: "채널마다 하루 최대만큼만 보내요(후속 메일 포함, 0~100통).",
  requestChannels: "공고 페이지에서 '비슷한 공고 추천받기'를 누른 분에게 바로 보내는 메일이에요. 하루 최대만큼만 받고 보내요(후속 메일 포함, 0~100통). 끄면 공고 페이지에서 버튼이 사라져요.",
  companyChannels: "채용 글을 올린 회사의 대표·리더에게 보내는 회사 메일이에요. 하루 최대만큼만 보내요(후속 메일 포함, 0~100통).",
  customerRoles: "체크한 Harper 고객사 공고에 경력이 맞는 사람을 구매 DB에서 찾아 실명 공고로 메일을 보내요. 첫 메일은 하루 최대만큼만, 후속 메일 다음·일반 첫 메일보다 먼저 보내요. 모두 메일함 하루 최대 안이에요. 지금 다른 고객사에 다니는 사람, 회원, 수신거부, 30일 안에 연락한 사람은 빼요. 구매 DB 채널을 끄면 이것도 멈춰요.",
  customerRolesDailyMax: "고객사 공고로 보내는 첫 메일의 하루 최대예요(0~100통). 후속 메일은 세지 않아요.",
  customerProfileDailyMax: "주소가 없는 구매 DB 사람을 LinkedIn 프로필로 고르고 treg로 주소를 찾아 보내는 첫 메일의 하루 최대예요(0~50통, 0이면 꺼짐). 위 하루 최대 안에서, 주소가 있는 사람으로 다 채우지 못한 만큼만 써요. 하루 5통으로 2주 시험하고, 가입이 없으면 꺼요(12/1 결정).",
  mailFactsUnsure: "따로 채점이 '잘 맞음'을 하나도 주지 않았을 때, 그 사람 정보에 없는 것(사는 곳, 경력 연수 등)만 걸려서 '애매'인 공고로 메일을 써요. 맞는지 자체가 의심되는 '애매'와 '안 맞음'은 넣지 않아요. 링크드인 글·프로필처럼 검색으로 찾은 사람만이고, 지원자·구매 DB·고객사 공고는 '잘 맞음'만 보내요. 끄면 12/2 전처럼 '잘 맞음'만 보내요.",
  askFollowup: "후보가 동의해 회사에 물어본 질문(또는 관심)에 회사가 72시간 동안 답하지 않으면, 같은 회사 스레드로 한 번 더 묻고 후보에게 알려요. 72시간이 주말에 끝나면 월요일에 물어요. 회사 메일 규칙은 그대로예요(메일함 한도, 회사마다 하루 한 통, 보내는 시간, 수신거부). 그 뒤로도 답이 없으면(다시 물은 지 4일, 질문한 지 7일이 지나면) 후보에게 마무리 메일을 한 번 보내요. 후보 알림은 그 사람 쪽 평일 낮에만 가요. 14일이 넘은 질문은 새로 시작하지 않아요. 끄면 다시 묻지도, 알리지도 않아요.",
  addresses: "treg로 이메일 찾기: 유료 찾기로 쓸 주소를 못 찾은 사람에게 treg에 한 번 더 물어요. 한 사람에 최대 $0.35예요. 지금 회사 메일 주소로도 보내기: LinkedIn에 적힌 지금 회사의 도메인 주소에도 보내요. 구조조정 검색으로 찾은 사람과 info@, jobs@ 같은 공용 주소에는 보내지 않아요. 둘 다 끄면 개인 메일과 본인 도메인 주소에만 보내요.",
} as const;

/** 채널's groups, in the queue's order (agent/channels.ts): the existing channels, the new ones, the job-page requests, then the company side. */
const CHANNEL_GROUPS: ReadonlyArray<{ label: string; hint: string; keys: readonly AgentChannelKey[] }> = [
  { label: "기본", hint: HINTS.mainChannels, keys: MAIN_CHANNELS },
  { label: "보충", hint: HINTS.fillChannels, keys: FILL_CHANNELS },
  { label: "공고 페이지", hint: HINTS.requestChannels, keys: REQUEST_CHANNELS },
  { label: "회사 쪽", hint: HINTS.companyChannels, keys: COMPANY_CHANNELS },
];

const clampDailyMax = (value: number) =>
  Math.min(CHANNEL_DAILY_MAX_LIMITS.max, Math.max(CHANNEL_DAILY_MAX_LIMITS.min, Math.round(Number.isFinite(value) ? value : 0)));

/** Why 고객사 공고 아웃리치 is switched on and still sends nothing (agent/customerRoles.ts customerRolesOn), or "" when it works. */
function customerIdle(customer: CustomerRoleSettings, dbChannelOn: boolean): string {
  if (!customer.roleIds.length) return "고른 공고가 없어요";
  if (customer.dailyMax <= 0) return "하루 최대가 0통이에요";
  if (!dbChannelOn) return "구매 DB 채널이 꺼져 있어요";
  return "";
}

/** What the form edits: everything but the on/off (only the switch changes it) and the version (sent apart). */
type Draft = Omit<AgentSettings, "updatedAt" | "version" | "enabled">;

function NumberInput({ value, onChange, min, max, step = 1, className }: {
  value: number; onChange: (value: number) => void; min: number; max: number; step?: number; className?: string;
}) {
  return (
    <TextInput
      type="number" min={min} max={max} step={step} value={Number.isFinite(value) ? value : ""}
      onChange={(event) => onChange(Number(event.target.value))} className={cx("w-24", className)}
    />
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div>
      <span className="mb-1 flex items-center gap-1 text-[12px] text-neutral-muted">{label}{hint ? <Hint label={label} text={hint} /> : null}</span>
      {children}
    </div>
  );
}

/**
 * 설정: everything the agent runs with, saved together as the next version: the sender, caps and hours, and 검색 관련
 * 설정 (Shaun 11/17): 1. 기본으로 찾는 곳 (the default list, all on, plus domains Ops adds) with its share of the search
 * budget in the heading (the rest searches the web outside the list), and 2. 막을 도메인. The 찾는 기준 has no screen:
 * the code defaults apply. A save carries the version the form was loaded from; the server turns away a save from an
 * older screen, and never changes the on/off from here.
 */
export default function AgentSettingsForm({ settings, writes, onSaved, newDomains = [], brakes = {}, quality = {}, sources = [], customerRoles = null, customerRolesError = null, senderFacts = null }: {
  settings: AgentSettings; writes: boolean; onSaved: (settings: AgentSettings) => void;
  /** 보내는 메일함's facts beside the list (agent.senders); null while loading. */
  senderFacts?: AgentSendersView | null;
  /** Domains the open-web search kept people on in recent runs (most first). */
  newDomains?: Array<{ domain: string; kept: number }>;
  /** Why and when the brake turned each channel off (agent.channels): shown on the channel's row while it is off. */
  brakes?: Partial<Record<AgentChannelKey, ChannelBrake>>;
  /** 채널 품질 점검's line per judged channel (agent/channelQuality.ts): its numbers, or 표본 부족. */
  quality?: Partial<Record<AgentChannelKey, string>>;
  /** 주소 출처 점검's line per address source (agent/sourceGate.ts). */
  sources?: string[];
  /** The customer Roles 고객사 공고 아웃리치 can pick, by company (agent.customerRoles); null while loading. */
  customerRoles?: CustomerRoleCompany[] | null;
  /** Why agent.customerRoles could not be read (the list then never comes). */
  customerRolesError?: string | null;
}) {
  // The parent remounts this form (key) when saved settings change, so the draft starts from them. Hours saved
  // before the 8–21 limit start inside it.
  const [draft, setDraft] = useState<Draft>(() => {
    const { updatedAt: _updatedAt, version: _version, enabled: _enabled, ...rest } = settings;
    // Settings saved before the mailbox list start from the one sender they had.
    return { ...rest, ...clampSendHours(rest.sendStartHour, rest.sendEndHour), senders: initialSenders(settings) };
  });
  const [newSource, setNewSource] = useState("");
  const [newBlocked, setNewBlocked] = useState("");
  // Companies shown in 고객사 공고 아웃리치 besides the ones with a picked Role: the ones added in this form.
  const [addedCompanies, setAddedCompanies] = useState<string[]>([]);
  const [newCompany, setNewCompany] = useState("");
  const save = useGtmAction<{ settings: AgentSettings }>();
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((current) => ({ ...current, [key]: value }));
  const signals = draft.signals;
  const setSource = (source: string, patch: Partial<SignalSourceSetting>) => setDraft((current) => ({
    ...current,
    signals: {
      ...current.signals,
      sources: { ...current.signals.sources, [source]: { ...(current.signals.sources[source] ?? defaultSignalSourceSetting(source)), ...patch } },
    },
  }));
  const setChannel = (key: AgentChannelKey, patch: Partial<ChannelSetting>) => setDraft((current) => ({
    ...current, channels: { ...current.channels, [key]: { ...current.channels[key], ...patch } },
  }));
  const setSignals = (patch: Partial<Draft["signals"]>) => setDraft((current) => ({ ...current, signals: { ...current.signals, ...patch } }));
  const warning = sendersWarning(draft.senders);
  const listed = new Set(Object.keys(signals.sources));
  const offered = newDomains.filter((item) => !listed.has(item.domain) && !signals.blockedDomains.includes(item.domain));
  const addSource = (value: string) => {
    const domain = normalizeDomain(value);
    if (!domain) return;
    setSource(domain, { enabled: true });
    setNewSource("");
  };
  const removeSource = (id: string) => setDraft((current) => {
    const sources = { ...current.signals.sources };
    delete sources[id];
    return { ...current, signals: { ...current.signals, sources } };
  });
  const addBlocked = (value: string) => {
    const domain = normalizeDomain(value);
    if (!domain) return;
    setSignals({ blockedDomains: [...new Set([...signals.blockedDomains, domain])] });
    setNewBlocked("");
  };
  // Settings read before the field existed (a server still on the earlier build) start from the default: off.
  const customer = signals.customerRoles ?? DEFAULT_CUSTOMER_ROLES;
  const setCustomer = (patch: Partial<CustomerRoleSettings>) => setSignals({ customerRoles: { ...customer, ...patch } });
  const pickedRoles = new Set(customer.roleIds);
  const toggleRole = (roleId: string, on: boolean) => setCustomer({
    roleIds: on ? [...new Set([...customer.roleIds, roleId])] : customer.roleIds.filter((id) => id !== roleId),
  });
  const companies = customerRoles ?? [];
  const shownCompanies = companies.filter((company) =>
    addedCompanies.includes(company.workspaceId) || company.roles.some((role) => pickedRoles.has(role.roleId)));
  const otherCompanies = companies.filter((company) => !shownCompanies.includes(company));
  // Picked Roles the list does not have (a Role gone from company_roles): counted so the save says what it keeps.
  const listedRoleIds = new Set(companies.flatMap((company) => company.roles.map((role) => role.roleId)));
  const unlistedPicked = customerRoles ? customer.roleIds.filter((id) => !listedRoleIds.has(id)) : [];
  const addCompany = (workspaceId: string) => {
    if (!workspaceId) return;
    setAddedCompanies((current) => [...new Set([...current, workspaceId])]);
    setNewCompany("");
  };
  // The hours as they will be saved (inside 8–21), and whether that moves what was typed.
  const hours = clampSendHours(draft.sendStartHour, draft.sendEndHour);
  const hoursMoved = hours.startHour !== draft.sendStartHour || hours.endHour !== draft.sendEndHour;
  const submit = async () => {
    // The older sender fields follow the list's first mailbox that is on, and the older day cap is what the mailboxes
    // that are on may send together (the server saves them so too; the limit itself is each mailbox's, Shaun 12/2).
    const primary = primarySender(draft.senders);
    const dailyMailCap = Math.min(DAILY_MAIL_CAP_FIELD_MAX, Math.max(0, agentDayCap(draft)));
    const result = await save.run("agent.settings.save", {
      ...draft, ...hours, dailyMailCap, senderName: primary?.name || draft.senderName, senderEmail: primary?.email ?? draft.senderEmail,
      version: settings.version,
    } as unknown as Record<string, unknown>);
    if (result) onSaved(result.settings);
  };
  const { start: earliest, end: latest } = SEND_HOURS_LIMIT;
  return (
    <div className="space-y-5">
      {warning ? <p className={opsTheme.errorNotice}>{warning}</p> : null}
      <AgentSendersField senders={draft.senders} saved={settings.senders} facts={senderFacts} onChange={(senders) => set("senders", senders)} />
      <div className="flex flex-wrap gap-4">
        <Field label="하루 비용 상한($)" hint={HINTS.dailyCostUsd}>
          <NumberInput value={draft.dailyCostUsd} min={0} max={1000} step={0.5} onChange={(value) => set("dailyCostUsd", value)} />
        </Field>
        <Field label="보내는 요일·시간(한국 시간)" hint={HINTS.hours}>
          <div className="space-y-1.5 text-sm">
          <span className="flex flex-wrap items-center gap-1">
            {WEEKDAYS.map(({ day, label }) => (
              <label key={day} className="mr-1 flex items-center gap-1">
                <input
                  type="checkbox"
                  checked={draft.sendWeekdays.includes(day)}
                  onChange={(event) => set("sendWeekdays", event.target.checked
                    ? [...draft.sendWeekdays, day].sort((a, b) => a - b)
                    : draft.sendWeekdays.filter((value) => value !== day))}
                />
                {label}
              </label>
            ))}
          </span>
          <span className="flex items-center gap-1 whitespace-nowrap">
            <span className="w-20 shrink-0"><NumberInput value={draft.sendStartHour} min={earliest} max={latest - 1} onChange={(value) => set("sendStartHour", value)} className="w-20" /></span>
            시 ~
            <span className="w-20 shrink-0"><NumberInput value={draft.sendEndHour} min={earliest + 1} max={latest} onChange={(value) => set("sendEndHour", value)} className="w-20" /></span>
            시
          </span>
          {hoursMoved ? (
            <span className="block text-[12px] text-neutral-muted">
              {earliest}시~{latest}시 안에서만 보내서, 저장하면 {hours.startHour}시~{hours.endHour}시로 맞춰요
            </span>
          ) : null}
          </div>
        </Field>
        <Field label="후속 메시지(일 뒤)" hint={HINTS.followupDays}>
          <NumberInput value={draft.followupDays} min={1} max={60} onChange={(value) => set("followupDays", value)} />
        </Field>
        <Field label="끝난 뒤 쉬는 기간(일)" hint={HINTS.quietDays}>
          <NumberInput value={draft.quietDaysAfterEnd} min={0} max={365} onChange={(value) => set("quietDaysAfterEnd", value)} />
        </Field>
      </div>

      <div className="space-y-2 border-t border-neutral-1000-a05 pt-4">
        <span className="flex items-center gap-1 text-[14px] font-semibold">보내는 것<Hint label="보내는 것" text={HINTS.switches} /></span>
        <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
          {([
            ["firstMailEnabled", "첫 메일"],
            ["followupEnabled", "후속 메일"],
            ["replyAgentEnabled", "Ashley 답장"],
          ] as const).map(([key, label]) => (
            <label key={key} className="flex items-center gap-1.5">
              <input type="checkbox" checked={draft[key]} onChange={(event) => set(key, event.target.checked)} />
              {label}
            </label>
          ))}
        </div>
      </div>

      <div className="space-y-2 border-t border-neutral-1000-a05 pt-4">
        <span className="flex items-center gap-1 text-[14px] font-semibold">채널<Hint label="채널" text={HINTS.channels} /></span>
        {CHANNEL_GROUPS.map((group, index) => (
          <div key={group.label} className={cx("flex items-start gap-x-4 text-sm", index === CHANNEL_GROUPS.length - 1 && "border-t border-neutral-1000-a05 pt-2")}>
            <span className="flex w-28 shrink-0 items-center gap-1 pt-0.5 text-[12px] text-neutral-muted">{group.label}<Hint label={group.label} text={group.hint} /></span>
            <div className="min-w-0 flex-1 space-y-1">
              {group.keys.map((key) => {
                const setting = draft.channels[key];
                const label = CHANNEL_LABELS[key];
                // The brake's reason while the saved channel is still off; checking it again restarts it on save.
                const brake = !settings.channels[key]?.enabled ? brakes[key] : undefined;
                const reason = brake?.reason ? brake.reason.replace(`${label}: `, "") : null;
                return (
                  <div key={key}>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <label className="flex w-44 shrink-0 items-center gap-1.5">
                        <input type="checkbox" checked={setting.enabled} onChange={(event) => setChannel(key, { enabled: event.target.checked })} />
                        {label}
                      </label>
                      {hasDailyMax(key) ? (
                        <span className="flex items-center gap-1 whitespace-nowrap text-[12px]">
                          하루 최대
                          <span className="w-20 shrink-0">
                            <NumberInput
                              value={setting.dailyMax ?? 0} min={CHANNEL_DAILY_MAX_LIMITS.min} max={CHANNEL_DAILY_MAX_LIMITS.max}
                              onChange={(value) => setChannel(key, { dailyMax: clampDailyMax(value) })} className="w-20"
                            />
                          </span>
                          통
                        </span>
                      ) : null}
                    </div>
                    {reason && !setting.enabled ? (
                      <p className="mt-0.5 text-[12px] text-critical">{reason}{brake?.at ? ` · ${formatKst(brake.at)}` : ""}</p>
                    ) : null}
                    {reason && setting.enabled ? (
                      <p className="mt-0.5 text-[12px] text-neutral-muted">저장하면 다시 켜고, 반송·스팸 신고·첫 메일 반응을 이때부터 다시 세요.</p>
                    ) : null}
                    {quality[key] && !reason ? <p className="mt-0.5 text-[11.5px] text-neutral-muted">{quality[key]}</p> : null}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {sources.length ? (
        <div className="space-y-1 border-t border-neutral-1000-a05 pt-4">
          <span className="flex items-center gap-1 text-[14px] font-semibold">주소 출처 점검<Hint label="주소 출처 점검" text={HINTS.addressSources} /></span>
          {sources.map((line) => <p key={line} className="text-[12px] text-neutral-muted">{line}</p>)}
        </div>
      ) : null}

      <div className="space-y-2 border-t border-neutral-1000-a05 pt-4 text-sm">
        <span className="flex items-center gap-1 text-[14px] font-semibold">고객사 공고 아웃리치<Hint label="고객사 공고 아웃리치" text={HINTS.customerRoles} /></span>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={customer.enabled} onChange={(event) => setCustomer({ enabled: event.target.checked })} />
            켜기
          </label>
          <span className="flex items-center gap-1 whitespace-nowrap text-[12px]">
            하루 최대
            <Hint label="하루 최대" text={HINTS.customerRolesDailyMax} />
            <span className="w-20 shrink-0">
              <NumberInput
                value={customer.dailyMax} min={CUSTOMER_ROLE_DAILY_MAX_LIMITS.min} max={CUSTOMER_ROLE_DAILY_MAX_LIMITS.max}
                onChange={(value) => setCustomer({
                  dailyMax: Math.min(CUSTOMER_ROLE_DAILY_MAX_LIMITS.max, Math.max(CUSTOMER_ROLE_DAILY_MAX_LIMITS.min, Math.round(Number.isFinite(value) ? value : 0))),
                })}
                className="w-20"
              />
            </span>
            통
          </span>
          <span className="flex items-center gap-1 whitespace-nowrap text-[12px]">
            그중 주소 찾기
            <Hint label="그중 주소 찾기" text={HINTS.customerProfileDailyMax} />
            <span className="w-20 shrink-0">
              <NumberInput
                value={customer.profileDailyMax} min={CUSTOMER_PROFILE_DAILY_MAX_LIMITS.min} max={CUSTOMER_PROFILE_DAILY_MAX_LIMITS.max}
                onChange={(value) => setCustomer({
                  profileDailyMax: Math.min(CUSTOMER_PROFILE_DAILY_MAX_LIMITS.max, Math.max(CUSTOMER_PROFILE_DAILY_MAX_LIMITS.min, Math.round(Number.isFinite(value) ? value : 0))),
                })}
                className="w-20"
              />
            </span>
            통
          </span>
        </div>
        {customer.enabled && customerIdle(customer, draft.channels.db.enabled) ? (
          <p className="text-[12px] text-critical">켜져 있지만 지금은 쉬어요 · {customerIdle(customer, draft.channels.db.enabled)}</p>
        ) : null}
        {customerRolesError ? <p className="text-[12px] text-critical">공고 목록을 불러오지 못했어요 · {customerRolesError}</p>
          : customerRoles === null ? <p className="text-[12px] text-neutral-muted">공고를 불러오는 중…</p>
            : !companies.length ? <p className="text-[12px]">고를 수 있는 고객사 공고가 없어요</p> : null}
        {shownCompanies.map((company) => (
          <div key={company.workspaceId} className="flex items-start gap-x-4">
            <span className="w-28 shrink-0 pt-0.5 text-[12px] text-neutral-muted">{company.companyName}</span>
            <div className="min-w-0 flex-1 space-y-1">
              {company.roles.length ? company.roles.map((role) => (
                <div key={role.roleId} className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                  <label className="flex min-w-0 items-center gap-1.5">
                    <input type="checkbox" checked={pickedRoles.has(role.roleId)} onChange={(event) => toggleRole(role.roleId, event.target.checked)} />
                    <span className={cx(!role.open && "line-through")}>{role.title}</span>
                    {role.location ? <span className="text-[12px] text-neutral-soft">· {role.location}</span> : null}
                  </label>
                  {!role.open ? <span className="text-[12px] text-critical">마감</span> : null}
                  {role.sentTotal || role.sentToday ? (
                    <span className="whitespace-nowrap text-[12px] tabular-nums">오늘 {role.sentToday} · 누적 {role.sentTotal}통</span>
                  ) : null}
                </div>
              )) : <span className="text-[12px]">열린 공고가 없어요</span>}
            </div>
          </div>
        ))}
        {unlistedPicked.length ? (
          <p className="text-[12px] text-critical">목록에 없는 공고 {unlistedPicked.length}개가 골라져 있어요. 저장해도 그대로 남고, 메일은 가지 않아요.</p>
        ) : null}
        {otherCompanies.length ? (
          <form className="flex items-center gap-2" onSubmit={(event) => { event.preventDefault(); addCompany(newCompany); }}>
            <span className="w-72 shrink-0">
              <Select aria-label="회사 고르기" value={newCompany} onChange={(event) => setNewCompany(event.target.value)} className="w-72">
                <option value="">회사 고르기</option>
                {otherCompanies.map((company) => (
                  <option key={company.workspaceId} value={company.workspaceId}>{company.companyName} · 공고 {company.roles.filter((role) => role.open).length}개</option>
                ))}
              </Select>
            </span>
            <Button type="submit" className="whitespace-nowrap" disabled={!newCompany}>추가</Button>
          </form>
        ) : null}
      </div>

      <div className="space-y-1.5 border-t border-neutral-1000-a05 pt-4 text-sm">
        <span className="flex items-center gap-1 text-[14px] font-semibold">이메일 주소<Hint label="이메일 주소" text={HINTS.addresses} /></span>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={signals.vendorLookup} onChange={(event) => setSignals({ vendorLookup: event.target.checked })} />
          treg로 이메일 찾기 (유료 찾기로 못 찾은 사람)
        </label>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={signals.workAddresses} onChange={(event) => setSignals({ workAddresses: event.target.checked })} />
          지금 회사 메일 주소로도 보내기
        </label>
      </div>

      <div className="space-y-1.5 border-t border-neutral-1000-a05 pt-4 text-sm">
        <span className="flex items-center gap-1 text-[14px] font-semibold">메일에 넣는 공고<Hint label="메일에 넣는 공고" text={HINTS.mailFactsUnsure} /></span>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={signals.mailFactsUnsure} onChange={(event) => setSignals({ mailFactsUnsure: event.target.checked })} />
          검색으로 찾은 사람: &apos;잘 맞음&apos;이 없으면 정보가 부족해 &apos;애매&apos;인 공고로 보내기
        </label>
      </div>

      <div className="space-y-1.5 border-t border-neutral-1000-a05 pt-4 text-sm">
        <span className="flex items-center gap-1 text-[14px] font-semibold">회사가 답하지 않은 질문<Hint label="회사가 답하지 않은 질문" text={HINTS.askFollowup} /></span>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={signals.askFollowup} onChange={(event) => setSignals({ askFollowup: event.target.checked })} />
          72시간 뒤 회사에 한 번 더 묻고 후보에게 알리기
        </label>
      </div>

      <div className="space-y-4 border-t border-neutral-1000-a05 pt-4">
        <span className="flex items-center gap-1 text-[14px] font-semibold">검색 관련 설정<Hint label="검색 관련 설정" text={HINTS.search} /></span>

        <div>
          <span className="mb-2 flex items-center gap-1 whitespace-nowrap text-[13px] font-medium">
            1. 기본으로 찾는 곳<Hint label="기본으로 찾는 곳" text={HINTS.sources} />
          </span>
          <div className="space-y-1.5">
            {GROUPS.map((group) => {
              const ids = Object.keys(signals.sources).filter((id) => groupOf(id) === group);
              if (!ids.length) return null;
              return (
                <div key={group} className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                  <span className="w-28 shrink-0 text-[12px] text-neutral-muted">{GROUP_LABEL[group]}</span>
                  {ids.map((id) => (
                    <span key={id} className="flex items-center gap-1.5 whitespace-nowrap">
                      <label className="flex items-center gap-1.5">
                        <input type="checkbox" checked={signals.sources[id].enabled} onChange={(event) => setSource(id, { enabled: event.target.checked })} />
                        {sourceLabel(id)}
                      </label>
                      {group === "web" ? (
                        <button type="button" aria-label={`${sourceLabel(id)} 빼기`} className={cx(opsTheme.link, "text-[12px]")} onClick={() => removeSource(id)}>×</button>
                      ) : null}
                    </span>
                  ))}
                </div>
              );
            })}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
              <span className="w-28 shrink-0 text-[12px] text-neutral-muted">treg 검색</span>
              <label className="flex items-center gap-1.5 whitespace-nowrap">
                <input type="checkbox" checked={signals.freshPosts} onChange={(event) => setSignals({ freshPosts: event.target.checked })} />
                링크드인 최신 글
              </label>
            </div>
          </div>
          <form className="mt-2 flex items-center gap-2" onSubmit={(event) => { event.preventDefault(); addSource(newSource); }}>
            <span className="w-72 shrink-0"><TextInput value={newSource} onChange={(event) => setNewSource(event.target.value)} placeholder="도메인 추가 (예: brunch.co.kr)" /></span>
            <Button type="submit" className="whitespace-nowrap" disabled={!normalizeDomain(newSource)}>추가</Button>
          </form>
          {offered.length ? (
            <div className="mt-2">
              <span className="mb-1 flex items-center gap-1 text-[12px] text-neutral-muted">목록 밖 웹에서 새로 찾은 도메인<Hint label="새로 찾은 도메인" text={HINTS.newDomains} /></span>
              <div className="flex flex-wrap gap-2">
                {offered.map((item) => (
                  <span key={item.domain} className="flex items-center gap-1.5 rounded-md bg-bg-weak px-2 py-1 text-[12px]">
                    {item.domain} · {item.kept}명
                    <button type="button" className={opsTheme.link} onClick={() => setSource(item.domain, { enabled: true })}>목록에 넣기</button>
                    <button type="button" className={opsTheme.link} onClick={() => addBlocked(item.domain)}>막기</button>
                  </span>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        <div className="space-y-2">
        <span className="flex items-center gap-1 text-[13px] font-medium">2. 막을 도메인<Hint label="막을 도메인" text={HINTS.blocked} /></span>
        <div className="flex flex-wrap gap-2">
          {signals.blockedDomains.map((domain) => (
            <span key={domain} className="flex items-center gap-1.5 rounded-md bg-bg-weak px-2 py-1 text-[12px]">
              {domain}
              <button type="button" aria-label={`${domain} 빼기`} className={opsTheme.link} onClick={() => setSignals({ blockedDomains: signals.blockedDomains.filter((item) => item !== domain) })}>×</button>
            </span>
          ))}
        </div>
        <form className="flex items-center gap-2" onSubmit={(event) => { event.preventDefault(); addBlocked(newBlocked); }}>
          <span className="w-72 shrink-0"><TextInput value={newBlocked} onChange={(event) => setNewBlocked(event.target.value)} placeholder="막을 도메인 추가 (예: example.com)" /></span>
          <Button type="submit" className="whitespace-nowrap" disabled={!normalizeDomain(newBlocked)}>추가</Button>
        </form>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button variant="primary" loading={save.loading} disabled={!writes} onClick={() => void submit()}>설정 저장</Button>
        {!writes ? <span className="text-[12px]">이 서버는 쓰기가 꺼져 있어서 저장할 수 없어요.</span> : null}
        {settings.updatedAt ? <span className="text-[12px] text-neutral-muted">마지막 저장 {formatKst(settings.updatedAt)}</span> : null}
      </div>
      <ErrorNotice message={save.error} />
    </div>
  );
}

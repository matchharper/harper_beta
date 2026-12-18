import { useState } from "react";
import { ArrowUp, X } from "lucide-react";
import { cx, opsTheme } from "@/components/ops/theme";
import { gmailSpamLine } from "@/lib/gtmPlays/agent/postmaster";
import {
  MAX_SENDERS, SENDER_DAILY_CAP_MAX, cleanSenderEmail, isSenderEmail, senderDomain, senderProvider, senderRoomLeft, type AgentSender,
} from "@/lib/gtmPlays/agent/senders";
import type { AgentSendersView } from "@/lib/gtmPlays/agent/senderViews.server";
import { formatKst } from "../api";
import { Button, Hint, TextInput } from "../ui";
import { coldEnded, coldPlanLabel, dailyCapHoldsCold, endedPlan } from "@/lib/gtmPlays/agent/coldPlan";
import { kstClock } from "@/lib/gtmPlays/agent/people";
import { seedArmLabel } from "@/lib/gtmPlays/agent/seedChecks";

const HINT = "에이전트 메일을 보내는 메일함이에요. 한도는 메일함마다의 하루 최대뿐이에요(그 메일함의 후보·회사 메일 합계, Ashley 답장은 빼요). "
  + "하루 전체는 켜진 메일함 하루 최대의 합이고, 한 메일함이 꺼지면 그 메일함 몫만 빠져요. "
  + "새 첫 메일은 켜진 메일함 중 오늘 가장 적게 보낸 곳에서 나가요. "
  + "후속 메일과 Ashley 답장은 첫 메일을 보낸 메일함에서 나가고, 회사 메일은 켜진 첫 메일함에서 나가요. 답장은 그 메일함으로 와요. "
  + "끄면 그 메일함에서는 새 메일(첫 메일·후속 메일)을 보내지 않고, 답장은 계속 읽고 Ashley가 답해요. "
  + "은퇴는 콜드메일에서 빼는 거예요. 첫 메일을 보내지 않고, 그 메일함에서 시작한 사람의 후속 메일은 보내지 않고 끝내요(끄기는 쉬는 거라 후속 메일이 기다려요). 답장은 계속 읽고 Ashley가 답해요. "
  + "콜드 한도 일정은 후보 콜드메일(첫 메일·후속 메일)만 하루 최대 안에서 더 줄여요. 줄이기는 하루 40→20→10→0통을 한 주씩, 워밍업은 첫 주 10→18통·둘째 주 20→25통·그다음 30통이고, 건강 기준을 넘으면 매주 20%씩 150통까지 올려요. 일정을 고르면 시드 대기로 시작해요: 첫 메일은 보내지 않고(후속 메일은 첫날 한도 안에서 보내요), 첫 메일 스위치가 켜져 있을 때 그 메일함의 시드 점검이 2번 연속 통과하면(다른 메일함이 최근 3일 안에 통과했으면 스팸 없이 1번 통과하면) 그날부터 저절로 보내요. "
  + "건강 게이트(시드 점검 스팸, 페이지 방문·답장 급감, 수신 거부)가 멈춘 메일함은 멈춘 뒤 시드 점검이 2번 연속 통과하면 저절로 다시 보내요. 워밍업은 한 단계 낮춰서(첫 2주 안이면 1일째부터), 줄이기는 일정 그대로예요. 반송·스팸 신고로 멈춘 메일함은 직접 다시 켜요. "
  + "하루 최대는 deprecated예요(Shaun 12/14): 콜드 한도 일정이 있는 메일함은 150으로 두고, 양은 일정이 정해요. 하루 최대가 일정보다 낮으면 워밍업이 거기서 멈추고 줄에 빨갛게 알려요. 회사 메일과 동의한 후보의 메일은 일정과 상관없어요. "
  + "은퇴한 메일함은 시드 점검을 2번 연속 통과하면 저절로 워밍업 1일째부터 돌아와요. 원하지 않으면 '자동 복귀 안 함'을 켜요. "
  + "talentharper.com 주소는 Gmail로, 다른 주소는 Resend로 보내요.";

const PROVIDER_LABEL = { gmail: "Gmail", resend: "Resend" } as const;

/** What is wrong with the list as typed (the save would be turned away, or nothing would go out), or null. */
export function sendersWarning(senders: readonly AgentSender[]): string | null {
  const emails = senders.map((sender) => cleanSenderEmail(sender.email));
  const bad = senders.find((sender) => !isSenderEmail(sender.email));
  if (bad) return `메일함 주소 형식이 아니에요: ${bad.email || "(빈칸)"}`;
  const twice = emails.find((email, index) => emails.indexOf(email) !== index);
  if (twice) return `같은 메일함이 두 번 있어요: ${twice}`;
  const unnamed = senders.find((sender) => sender.enabled && !sender.name.trim());
  if (unnamed) return `켜진 메일함에 보내는 사람 이름이 없어요: ${unnamed.email}`;
  const uncapped = senders.find((sender) => sender.dailyCap === null);
  if (uncapped) return `메일함마다 하루 최대를 넣어 주세요: ${uncapped.email}`;
  if (!senders.some((sender) => sender.enabled && !sender.retired)) return "발송 꺼짐: 켜진 보내는 메일함이 없어요 (은퇴한 메일함은 답장만 해요)";
  return null;
}

/**
 * The list the form starts from: the saved one, or the older settings' one sender as its only row, with the older day's
 * cap as its own daily max (12/1: matchharper.com stays at 150 a day). Every row has a daily max: it is the only limit.
 */
export function initialSenders(settings: {
  senders: AgentSender[]; senderEmail: string | null; senderName: string | null; dailyMailCap: number;
}): AgentSender[] {
  const cap = Math.min(SENDER_DAILY_CAP_MAX, Math.max(0, Math.round(settings.dailyMailCap)));
  if (settings.senders.length) return settings.senders.map((sender) => ({ ...sender, dailyCap: sender.dailyCap ?? cap }));
  const email = cleanSenderEmail(settings.senderEmail);
  return email ? [{ email, name: settings.senderName?.trim() ?? "", enabled: true, dailyCap: cap }] : [];
}

/**
 * 설정 · 보내는 메일함 (agent/senders.ts): the mailboxes in order, each with its on/off, name and daily max, and beside it
 * how it sends, today's mails, its last days as its brake counts them and why it cannot send now. A mailbox added here
 * comes in off, with a daily max of 10, so nothing goes from it before Ops turns it on and saves.
 */
export default function AgentSendersField({ senders, saved, facts, onChange }: {
  senders: AgentSender[];
  /** The saved list (a brake's reason shows while the saved row is off). */
  saved: readonly AgentSender[];
  facts: AgentSendersView | null;
  onChange: (senders: AgentSender[]) => void;
}) {
  const [newEmail, setNewEmail] = useState("");
  const set = (index: number, patch: Partial<AgentSender>) => onChange(senders.map((sender, at) => (at === index ? { ...sender, ...patch } : sender)));
  const move = (index: number) => {
    if (index <= 0) return;
    const next = [...senders];
    [next[index - 1], next[index]] = [next[index], next[index - 1]];
    onChange(next);
  };
  const add = () => {
    const email = cleanSenderEmail(newEmail);
    if (!isSenderEmail(email) || senders.some((sender) => sender.email === email) || senders.length >= MAX_SENDERS) return;
    onChange([...senders, { email, name: senders[0]?.name ?? "", enabled: false, dailyCap: 10 }]);
    setNewEmail("");
  };
  const factOf = (email: string) => facts?.senders.find((item) => item.email === cleanSenderEmail(email)) ?? null;
  const gmailDomains = facts?.gmailDomains ?? [];
  // What the mailboxes that are on may send in a day together: the day's whole (agent/senders.ts agentDayCap).
  const on = senders.filter((sender) => sender.enabled);
  const capTotal = on.filter((sender) => !sender.retired).reduce((total, sender) => total + (sender.dailyCap ?? 0), 0);
  const unlisted = (facts?.senders ?? []).filter((item) => !senders.some((sender) => sender.email === item.email));
  const domains = [...new Set(senders.map((sender) => senderDomain(sender.email)).filter(Boolean))];
  return (
    <div className="space-y-2 text-sm">
      <span className="flex items-center gap-1 text-[14px] font-semibold">보내는 메일함<Hint label="보내는 메일함" text={HINT} /></span>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] border-collapse text-left">
          <thead>
            <tr className="text-[12px] text-neutral-muted">
              <th className="py-1 pr-2 font-normal">켜짐</th>
              <th className="py-1 pr-2 font-normal">은퇴</th>
              <th className="py-1 pr-2 font-normal">주소</th>
              <th className="py-1 pr-2 font-normal">보내는 사람 이름</th>
              <th className="py-1 pr-2 font-normal">보내는 방법</th>
              <th className="py-1 pr-2 font-normal">하루 최대 (deprecated)</th>
              <th className="py-1 pr-2 font-normal">오늘</th>
              <th className="py-1 pr-2 font-normal">최근 {facts?.brakeDays ?? 7}일</th>
              <th className="py-1 font-normal" aria-label="순서·빼기" />
            </tr>
          </thead>
          <tbody>
            {senders.map((sender, index) => {
              const fact = factOf(sender.email);
              const provider = (gmailDomains.length || fact) ? fact?.provider ?? senderProvider(sender.email, gmailDomains) : null;
              const wasOn = saved.find((item) => item.email === sender.email)?.enabled ?? false;
              // The brake's reason while the saved row is off; turning it on again restarts its count on save.
              const brakeLine = fact?.brake?.reason
                ? (sender.enabled && !wasOn ? "저장하면 다시 켜고, 반송·스팸 신고를 이때부터 다시 세요." : `${fact.brake.reason}${fact.brake.at ? ` · ${formatKst(fact.brake.at)}` : ""}`)
                : null;
              const setupLine = !fact?.brake && fact?.problem ? fact.problem
                : provider === "gmail" && facts && !facts.gmailReady && !fact ? "이 서버에 이 도메인의 Google 서비스 계정 키가 없어요" : null;
              const left = senderRoomLeft(sender, fact?.sentToday ?? 0);
              // The daily max as typed holding the schedule (the daily max is not raised by itself).
              const capHold = sender.retired ? null : dailyCapHoldsCold(sender, kstClock(new Date()).day);
              return (
                <tr key={`${sender.email}-${index}`} className="border-t border-neutral-1000-a05 align-top">
                  <td className="py-1.5 pr-2">
                    <input type="checkbox" aria-label={`${sender.email} 켜기`} checked={sender.enabled} onChange={(event) => set(index, { enabled: event.target.checked })} />
                  </td>
                  <td className="py-1.5 pr-2">
                    <input
                      type="checkbox" aria-label={`${sender.email} 은퇴`} checked={Boolean(sender.retired)}
                      title="콜드메일에서 빼요: 첫 메일을 보내지 않고, 후속 메일은 보내지 않고 끝내요. 답장은 계속해요."
                      onChange={(event) => set(index, { retired: event.target.checked || undefined })}
                    />
                  </td>
                  <td className="py-1.5 pr-2">
                    <span className="whitespace-nowrap">{sender.email}</span>
                    {index === 0 ? <span className="ml-1 text-[11px] text-neutral-muted">첫 메일함</span> : null}
                    {sender.retired ? <span className="ml-1 text-[11px] text-neutral-muted">은퇴 · 답장만</span> : null}
                    {sender.retired ? (
                      <label className="ml-2 inline-flex items-center gap-1 text-[11px] text-neutral-muted">
                        <input type="checkbox" checked={Boolean(sender.noAutoReturn)} onChange={(event) => set(index, { noAutoReturn: event.target.checked || undefined })} />
                        자동 복귀 안 함
                      </label>
                    ) : null}
                    <span className="mt-0.5 flex items-center gap-1 text-[12px] text-neutral-muted">
                      <select
                        aria-label={`${sender.email} 콜드 한도 일정`} className="rounded border border-neutral-1000-a10 bg-transparent px-1 py-0.5"
                        value={coldEnded(sender.coldPlan) ? "ended" : sender.coldPlan?.kind ?? ""}
                        onChange={(event) => {
                          const kind = event.target.value;
                          const current = coldEnded(sender.coldPlan) ? "ended" : sender.coldPlan?.kind;
                          // 첫 메일 끝냄 (Shaun 12/18): it never starts; choosing 줄이기 again starts a new taper, waiting for seed checks.
                          if (kind === "ended") set(index, { coldPlan: current === "ended" ? sender.coldPlan : endedPlan(kstClock(new Date()).day) });
                          else set(index, { coldPlan: kind === "taper" || kind === "warmup" ? (current === kind ? sender.coldPlan : { kind, start: null }) : undefined });
                        }}
                      >
                        <option value="">콜드 한도 일정 없음</option>
                        <option value="taper">줄이기 (40→20→10→0통)</option>
                        <option value="warmup">워밍업 (10통부터)</option>
                        <option value="ended">첫 메일 끝냄 (다시 시작 안 함)</option>
                      </select>
                      {coldPlanLabel(sender, kstClock(new Date()).day) ?? ""}
                    </span>
                    {fact?.cold ? <p className={cx("mt-0.5 text-[12px]", fact.cold.alert ? "text-critical" : "text-neutral-muted")}>{fact.cold.text}</p> : null}
                    {capHold ? <p className="mt-0.5 text-[12px] text-critical">{capHold}</p> : null}
                    {brakeLine ? <p className={cx("mt-0.5 text-[12px]", sender.enabled && !wasOn ? "text-neutral-muted" : "text-critical")}>{brakeLine}</p> : null}
                    {setupLine ? <p className="mt-0.5 text-[12px] text-critical">{setupLine}</p> : null}
                    {fact?.seed ? <p className={cx("mt-0.5 text-[12px]", fact.seed.alert ? "text-critical" : "text-neutral-muted")}>{fact.seed.text}</p> : null}
                  </td>
                  <td className="py-1.5 pr-2">
                    <TextInput aria-label={`${sender.email} 보내는 사람 이름`} value={sender.name} onChange={(event) => set(index, { name: event.target.value })} className="w-40" />
                  </td>
                  <td className="py-1.5 pr-2 text-[12px]">{provider ? PROVIDER_LABEL[provider] : "—"}</td>
                  <td className="py-1.5 pr-2">
                    <span className="flex items-center gap-1 whitespace-nowrap text-[12px]">
                      <TextInput
                        type="number" min={0} max={SENDER_DAILY_CAP_MAX} required aria-label={`${sender.email} 하루 최대`}
                        value={sender.dailyCap ?? ""} className="w-20"
                        onChange={(event) => {
                          const raw = event.target.value;
                          const value = Math.round(Number(raw));
                          set(index, { dailyCap: raw === "" || !Number.isFinite(value) ? null : Math.min(SENDER_DAILY_CAP_MAX, Math.max(0, value)) });
                        }}
                      />
                      통
                    </span>
                  </td>
                  <td className="py-1.5 pr-2 whitespace-nowrap text-[12px] tabular-nums">
                    {fact ? `${fact.sentToday}통${Number.isFinite(left) ? ` (남음 ${left})` : ""}` : "—"}
                  </td>
                  <td className="py-1.5 pr-2 whitespace-nowrap text-[12px] tabular-nums">
                    {fact ? `${fact.recent.sent}통 · 반송 ${fact.recent.bounced} · 신고 ${fact.recent.complained}` : "—"}
                  </td>
                  <td className="py-1.5 whitespace-nowrap">
                    <button type="button" aria-label={`${sender.email} 위로`} disabled={index === 0} className={cx(opsTheme.link, "mr-2 disabled:opacity-30")} onClick={() => move(index)}>
                      <ArrowUp className="h-3.5 w-3.5" aria-hidden />
                    </button>
                    <button
                      type="button" aria-label={`${sender.email} 빼기`} disabled={senders.length <= 1} className={cx(opsTheme.link, "disabled:opacity-30")}
                      title={senders.length <= 1 ? "마지막 메일함은 뺄 수 없어요 (멈추려면 끄세요)" : undefined}
                      onClick={() => onChange(senders.filter((_, at) => at !== index))}
                    >
                      <X className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <form className="flex items-center gap-2" onSubmit={(event) => { event.preventDefault(); add(); }}>
        <span className="w-72 shrink-0">
          <TextInput value={newEmail} onChange={(event) => setNewEmail(event.target.value)} placeholder="메일함 추가 (예: ashley@talentharper.com)" />
        </span>
        <Button type="submit" className="whitespace-nowrap" disabled={!isSenderEmail(newEmail) || senders.some((sender) => sender.email === cleanSenderEmail(newEmail))}>추가</Button>
        <span className="text-[12px] text-neutral-muted">새 메일함은 꺼진 채 하루 최대 10통으로 들어가요. 켜고 저장해야 보내요.</span>
      </form>
      <p className="text-[12px] text-neutral-muted">
        하루에 보낼 수 있는 메일 {capTotal}통 (켜진 메일함 하루 최대의 합, 후보·회사 메일 모두)
      </p>
      {domains.map((domain) => {
        const line = gmailSpamLine(facts?.spam[domain] ?? null);
        return line ? (
          <p key={domain} className={cx("text-[12px]", line.alert ? "text-critical" : "text-neutral-muted")} title={line.title}>{domain} · {line.text}</p>
        ) : null;
      })}
      {facts?.seedNote ? <p className="text-[12px] text-neutral-muted">{facts.seedNote}</p> : null}
      {facts?.seedArms?.length ? (
        <div className="text-[12px]">
          <p className="text-neutral-muted">시드 시험 결과 (12/15~12/18, 개인 Gmail 시드, 모든 메일함 합계 · 실제 메일은 그대로)</p>
          <table className="mt-1">
            <thead>
              <tr className="text-left text-neutral-muted">
                <th className="py-0.5 pr-3 font-normal">시험</th>
                <th className="py-0.5 pr-3 font-normal">점검</th>
                <th className="py-0.5 pr-3 font-normal">받은편지함</th>
                <th className="py-0.5 pr-3 font-normal">탭</th>
                <th className="py-0.5 pr-3 font-normal">스팸함</th>
                <th className="py-0.5 pr-3 font-normal">안 옴</th>
              </tr>
            </thead>
            <tbody>
              {facts.seedArms.map((row) => (
                <tr key={row.arm}>
                  <td className="py-0.5 pr-3">{seedArmLabel(row.arm)}</td>
                  <td className="py-0.5 pr-3">{row.checks}번</td>
                  <td className="py-0.5 pr-3">{row.inbox}/{row.total}</td>
                  <td className="py-0.5 pr-3">{row.tabs}</td>
                  <td className={cx("py-0.5 pr-3", row.spam ? "text-critical" : "")}>{row.spam}</td>
                  <td className="py-0.5 pr-3">{row.missing}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {unlisted.length ? (
        <p className="text-[12px] text-neutral-muted">
          목록에 없지만 최근 메일을 보낸 메일함: {unlisted.map((item) => item.email).join(", ")} (새 메일은 보내지 않고, 답장은 계속 읽어요)
        </p>
      ) : null}
    </div>
  );
}

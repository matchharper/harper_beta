import Head from "next/head";
import { useRouter } from "next/router";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { LoaderCircle, RefreshCw } from "lucide-react";
import OpsShell from "@/components/ops/OpsShell";
import { cx, opsTheme } from "@/components/ops/theme";
import { BareButton } from "@/components/ui/button";
import { fetchWithInternalAuth } from "@/lib/internalApiClient";

/**
 * AI 헤드헌터(headhunter/)의 팀 화면. 건과 사람의 책상을 읽고, 보류된 메시지를 내보내거나 버리고, 책상이 팀에 물은
 * 말에 답하고, 실패한 사건을 다시 돌린다. 서버 쪽은 src/lib/headhunter/ops.server.ts.
 */

type Row = Record<string, any>;
type Overview = {
  searches: Row[]; people: Row[]; held: Row[]; asks: Row[]; failed: Row[]; playbook: Row[]; unbound: Row[];
  spend: { n: number; lookups: number; lookupCount: number };
  runner: { last_finished: string | null; last_started: string | null };
  connections: Record<string, number>;
};
type Desk = {
  desk: string; kind: "searches" | "people"; record: Row; files: Row[]; messages: Row[]; events: Row[]; wakes: Row[]; links: Row[];
  slack: Row[]; lookups: Row[]; ledger: Row[]; docs: Row[]; calls: Row[];
};
type Tab = "searches" | "people" | "held" | "asks" | "failed" | "playbook";

const call = <T,>(action: string, data: unknown = {}) =>
  fetchWithInternalAuth<T>("/api/internal/headhunter", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, data }) });

const when = (value: string | null | undefined) => {
  if (!value) return "—";
  return new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(value));
};
const usd = (value: unknown) => `$${Number(value ?? 0).toFixed(2)}`;

const LEDGER: Record<string, string> = {
  calibration: "방향 맞추기", recommendation: "소개", status: "상황 알림", wants_to_meet: "만나고 싶어 함", passed: "회사가 거절", example_liked: "예시가 맞다고 함", example_maybe: "만나 볼 수는 있다고 함", example_not_it: "예시가 아니라고 함",
  meeting_set: "만남 잡힘", met: "만남", fell_through: "무산",
  wants_in: "후보가 만나고 싶어 함", turned_down: "후보가 거절", not_brought: "Harper가 잇지 않음",
};
const CALL: Record<string, string> = {
  ready: "기다리는 중", joining: "들어가는 중", joined: "방에서 기다리는 중", live: "통화 중", ended: "끝남", cancelled: "취소",
  finished: "마침", time_limit: "시간이 다 됨", they_left: "상대가 나감", connection_lost: "연결이 끊김", nobody_spoke: "들어왔지만 말이 없었음", could_not_join: "Harper가 못 들어감",
};
const DELIVERY: Record<string, string> = {
  held: "보류", queued: "보낼 차례", sending: "보내는 중", sent: "보냄", failed: "실패", bounced: "반송", discarded: "버림",
};

function Badge({ children, tone = "default" }: { children: React.ReactNode; tone?: "default" | "strong" | "critical" | "positive" }) {
  return (
    <span
      className={cx(
        tone === "strong" ? opsTheme.badgeStrong : opsTheme.badge,
        tone === "critical" && "bg-critical-faded text-critical",
        tone === "positive" && "bg-positive-faded text-positive",
        "px-2 py-0.5 text-[11.5px]"
      )}
    >
      {children}
    </span>
  );
}

function Pre({ text, max = 0 }: { text: string; max?: number }) {
  const [open, setOpen] = useState(false);
  const long = max > 0 && text.length > max;
  return (
    <div>
      <pre className="whitespace-pre-wrap break-words font-sans text-[13px] leading-[1.6] text-neutral-primary">{long && !open ? `${text.slice(0, max)}…` : text}</pre>
      {long ? (
        <button type="button" onClick={() => setOpen(!open)} className={cx(opsTheme.link, "mt-1 text-[12px]")}>
          {open ? "접기" : `전체 (${text.length.toLocaleString()}자)`}
        </button>
      ) : null}
    </div>
  );
}

function Section({ title, right, children }: { title: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className={cx(opsTheme.panel, "p-4")}>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-[14px] font-semibold">{title}</h2>
        {right}
      </div>
      {children}
    </section>
  );
}

function HeldCard({ msg, onDone, onOpenDesk }: { msg: Row; onDone: () => void; onOpenDesk: (desk: string) => void }) {
  const [text, setText] = useState<string>(msg.body);
  const [subject, setSubject] = useState<string>(msg.subject ?? "");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const act = async (action: "release" | "discard") => {
    setBusy(true);
    setError("");
    try {
      if (action === "release")
        await call("release", { id: msg.id, ...(text !== msg.body ? { text } : {}), ...(subject !== (msg.subject ?? "") ? { subject } : {}) });
      else await call("discard", { id: msg.id, reason });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={cx(opsTheme.panelSoft, "space-y-2 p-3")}>
      <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
        <button type="button" className={opsTheme.link} onClick={() => onOpenDesk(msg.desk)}>
          {msg.desk}
        </button>
        <span className="text-neutral-muted">→ {msg.who}</span>
        <Badge>{msg.channel}</Badge>
        {msg.intro_for ? <Badge tone="strong">소개</Badge> : null}
        <span className="text-neutral-muted">{when(msg.ts)}</span>
        {msg.to_emails?.length ? <span className="text-neutral-muted">{msg.to_emails.join(", ")}</span> : null}
      </div>
      {msg.for_team ? <p className="whitespace-pre-wrap text-[12.5px] text-neutral-muted">Harper가 팀에: {msg.for_team}</p> : null}
      {msg.channel === "email" ? <input value={subject} onChange={(e) => setSubject(e.target.value)} className={cx(opsTheme.input, "h-9")} /> : null}
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={Math.min(18, Math.max(5, text.split("\n").length + 1))} className={cx(opsTheme.textarea, "py-2")} />
      <div className="flex flex-wrap items-center gap-2">
        <BareButton type="button" disabled={busy} onClick={() => void act("release")} className={cx(opsTheme.buttonPrimary, "h-8 px-3")}>
          {text !== msg.body || subject !== (msg.subject ?? "") ? "고친 글로 보내기" : "보내기"}
        </BareButton>
        <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="버리는 이유 (책상에 전해짐)" className={cx(opsTheme.input, "h-8 max-w-[360px] flex-1")} />
        <BareButton type="button" disabled={busy} onClick={() => void act("discard")} className={cx(opsTheme.buttonSecondary, "h-8 px-3")}>
          버리기
        </BareButton>
        {error ? <span className="text-[12px] text-critical">{error}</span> : null}
      </div>
    </div>
  );
}

function TellBox({ desk, onSent, placeholder }: { desk: string; onSent: () => void; placeholder?: string }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const send = async () => {
    setBusy(true);
    setError("");
    try {
      await call("tell", { desk, text });
      setText("");
      onSent();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-2">
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} placeholder={placeholder ?? "팀이 이 책상에 쓰는 말"} className={cx(opsTheme.textarea, "py-2")} />
      <div className="flex items-center gap-2">
        <BareButton type="button" disabled={busy || !text.trim()} onClick={() => void send()} className={cx(opsTheme.buttonPrimary, "h-8 px-3")}>
          보내고 깨우기
        </BareButton>
        {error ? <span className="text-[12px] text-critical">{error}</span> : null}
      </div>
    </div>
  );
}

function WakeRow({ wake }: { wake: Row }) {
  const [open, setOpen] = useState(false);
  const steps: Row[] = wake.steps ?? [];
  const tools = steps.filter((s) => s.type === "tool").map((s) => String(s.name).replace("mcp__harper__", ""));
  return (
    <div className="border-b border-neutral-1000-a05 py-2 last:border-0">
      <button type="button" onClick={() => setOpen(!open)} className="flex w-full flex-wrap items-center gap-2 text-left text-[12.5px]">
        <span className="font-medium">{wake.id}</span>
        <span className="text-neutral-muted">{when(wake.at)}</span>
        <Badge tone={wake.ended === "success" ? "default" : wake.ended ? "critical" : "strong"}>{wake.ended ?? "실행 중"}</Badge>
        <span className="text-neutral-muted">
          도구 {wake.turns}번
        </span>
        <span className="truncate text-neutral-muted">{tools.join(" · ")}</span>
      </button>
      {open ? (
        <div className="mt-2 space-y-2 pl-2">
          {(wake.events ?? []).map((e: Row) => (
            <div key={e.id} className="text-[12px] text-neutral-muted">
              ← {e.kind} · {e.from}: {String(e.text).slice(0, 300)}
            </div>
          ))}
          {steps
            .filter((s) => s.type === "tool")
            .map((s, i) => (
              <div key={i} className={cx(opsTheme.panelMuted, "p-2")}>
                <div className="text-[12px] font-medium">{String(s.name).replace("mcp__harper__", "")}</div>
                <Pre text={typeof s.input === "object" ? JSON.stringify(s.input, null, 2) : String(s.input ?? "")} max={600} />
              </div>
            ))}
          <div className={cx(opsTheme.panelSoft, "p-2")}>
            <Pre text={wake.conclusion ?? ""} max={1200} />
          </div>
        </div>
      ) : null}
    </div>
  );
}

function DeskView({ desk, onOpenDesk, reload }: { desk: Desk; onOpenDesk: (desk: string) => void; reload: () => void }) {
  const r = desk.record;
  const order = (path: string) => (path.endsWith("STATUS.md") ? 0 : path.endsWith("BRIEF.md") || path.endsWith("PERSON.md") ? 1 : path.endsWith("PITCH.md") ? 2 : 3);
  const files = [...desk.files].sort((a, b) => order(a.path) - order(b.path) || a.path.localeCompare(b.path));
  return (
    <div className="space-y-4">
      <Section
        title={desk.kind === "searches" ? `${r.company} · ${desk.desk}` : `${r.name} · ${desk.desk}`}
        right={
          <div className="flex flex-wrap gap-1.5">
            {r.suppressed_at ? <Badge tone="critical">수신거부 {when(r.suppressed_at)}</Badge> : null}
            {r.closed_at ? <Badge>닫힘</Badge> : null}
            {desk.kind === "searches" ? <Badge>{r.origin === "team" ? "팀이 연 건" : "회사 요청"}</Badge> : null}
            {desk.kind === "people" && r.talent_id ? <Badge tone="positive">Career 가입자</Badge> : null}
          </div>
        }
      >
        <div className="space-y-1 text-[12.5px] text-neutral-muted">
          {desk.kind === "searches" ? (
            <div>
              연락처: {(r.contacts ?? []).map((c: Row) => `${c.name} <${c.email}>`).join(", ") || "없음"}
              {desk.slack.length ? ` · Slack ${desk.slack.map((c) => `#${c.name ?? c.channel_id}`).join(", ")}` : ""}
            </div>
          ) : (
            <div>
              주소: {(r.emails ?? []).join(", ") || "없음"} · 프로필: {(r.refs ?? []).join(", ")}
              {desk.lookups.length ? ` · 주소 찾기 ${desk.lookups.map((l) => `${l.source} ${l.found ? "찾음" : "없음"} ${usd(l.cost_usd)}`).join(", ")}` : ""}
            </div>
          )}
          {r.suppressed_reason ? <div>수신거부 이유: {r.suppressed_reason}</div> : null}
        </div>
        <div className="mt-3">
          <TellBox desk={desk.desk} onSent={reload} />
        </div>
      </Section>

      <Section title={desk.kind === "searches" ? `후보 ${desk.links.length}` : `이 사람을 찾은 건 ${desk.links.length}`}>
        <div className="space-y-1">
          {desk.links.map((l) => (
            <div key={`${l.search_id}-${l.person_id}`} className="flex flex-wrap items-center gap-2 text-[12.5px]">
              <button type="button" className={opsTheme.link} onClick={() => onOpenDesk(desk.kind === "searches" ? `people/${l.person_id}` : `searches/${l.search_id}`)}>
                {desk.kind === "searches" ? l.name : l.company}
              </button>
              <span className="text-neutral-muted">{when(l.opened_at)}</span>
              {l.consent ? <Badge tone={l.consent.named ? "positive" : "default"}>{l.consent.named ? "이름 공개 동의" : "이름 없이 동의"}</Badge> : <Badge>동의 없음</Badge>}
              {l.suppressed_at ? <Badge tone="critical">수신거부</Badge> : null}
              {l.consent?.agreed ? <span className="text-neutral-muted">“{l.consent.agreed}”</span> : null}
            </div>
          ))}
        </div>
      </Section>

      {desk.ledger.length ? (
        <Section title={`회사에 알린 것과 양쪽의 답 ${desk.ledger.length}`}>
          <div className="space-y-1.5">
            {desk.ledger.map((l) => (
              <div key={l.id} className="text-[12.5px]">
                <span className="mr-2 text-neutral-muted">{when(l.at)}</span>
                <Badge tone={["met", "meeting_set", "wants_to_meet", "wants_in"].includes(l.kind) ? "positive" : ["fell_through", "turned_down"].includes(l.kind) ? "critical" : "default"}>{LEDGER[l.kind] ?? l.kind}</Badge>
                <span className="mx-2 font-medium">{l.name}</span>
                <span>{l.body}</span>
                {l.delivery && l.delivery !== "sent" ? <span className="ml-2 text-neutral-muted">({DELIVERY[l.delivery] ?? l.delivery})</span> : null}
                {l.forecast ? <div className="text-neutral-muted">만남 예상: {l.forecast}</div> : null}
              </div>
            ))}
          </div>
        </Section>
      ) : null}

      {desk.calls.length ? (
        <Section title={`통화 ${desk.calls.length}`}>
          <div className="space-y-2">
            {desk.calls.map((c) => (
              <details key={c.id} className={cx(opsTheme.panelSoft, "p-3")}>
                <summary className="cursor-pointer text-[12.5px]">
                  <Badge tone={c.status === "live" ? "strong" : "default"}>{CALL[c.end_reason ?? c.status] ?? c.status}</Badge> <span className="font-medium">{c.with_whom}</span>{" "}
                  <span className="text-neutral-muted">· {c.minutes}분 · {c.started_at ? `${when(c.started_at)} 시작` : c.planned_at ? `${when(c.planned_at)} 약속` : "편할 때"} · {c.goal}</span>
                </summary>
                <div className="mt-2 space-y-2">
                  {[["알고 있는 것", c.brief], ["물을 것", c.questions], ["끝내는 법", c.ending], ["나눈 말", c.transcript.map((t: Row) => `${t.who === "harper" ? "Harper" : "상대"}: ${t.text}`).join("\n")]].map(([title, text]) =>
                    text ? (
                      <div key={title}>
                        <div className="text-[12px] text-neutral-muted">{title}</div>
                        <Pre text={text} max={3000} />
                      </div>
                    ) : null
                  )}
                </div>
              </details>
            ))}
          </div>
        </Section>
      ) : null}

      {desk.docs.length ? (
        <Section title={`공유한 문서 ${desk.docs.length}`}>
          <div className="space-y-2">
            {desk.docs.map((d) => (
              <details key={d.id} className={cx(opsTheme.panelSoft, "p-3")}>
                <summary className="cursor-pointer text-[12.5px]">
                  <span className="font-medium">{d.title}</span>{" "}
                  <span className="text-neutral-muted">· {d.version}번째 판 · {d.updated_by}, {when(d.updated_at)} · {d.shared ? "링크가 있으면 누구나" : "받은 사람만"}</span>
                  {d.version > d.seen_version ? <Badge tone="strong">Harper가 아직 안 읽음</Badge> : null}
                </summary>
                <div className="mt-2">
                  <Pre text={d.body} />
                </div>
              </details>
            ))}
          </div>
        </Section>
      ) : null}

      <Section title={`대화 ${desk.messages.length}`}>
        <div className="space-y-2">
          {desk.messages.map((m) => (
            <div key={m.id} className={cx(m.dir === "in" ? opsTheme.panelMuted : opsTheme.panelSoft, "p-3")}>
              <div className="mb-1 flex flex-wrap items-center gap-2 text-[12px] text-neutral-muted">
                <span className="font-medium text-neutral-primary">{m.dir === "in" ? m.who : `Harper → ${m.who}`}</span>
                <Badge>{m.channel}</Badge>
                {m.dir === "out" && m.delivery ? <Badge tone={["failed", "bounced"].includes(m.delivery) ? "critical" : m.delivery === "held" ? "strong" : "default"}>{DELIVERY[m.delivery] ?? m.delivery}</Badge> : null}
                {m.intro_for ? <Badge tone="strong">소개</Badge> : null}
                <span>{when(m.ts)}</span>
                {m.subject ? <span>· {m.subject}</span> : null}
                {m.delivery_detail ? <span className="text-critical">· {m.delivery_detail}</span> : null}
              </div>
              <Pre text={m.body} max={1500} />
            </div>
          ))}
        </div>
      </Section>

      <Section title={`파일 ${files.length}`}>
        <div className="space-y-2">
          {files.map((f) => (
            <details key={f.path} open={f.path.endsWith("STATUS.md")} className={cx(opsTheme.panelSoft, "p-3")}>
              <summary className="cursor-pointer text-[12.5px]">
                <span className="font-medium">{f.path}</span> <span className="text-neutral-muted">· {when(f.updated_at)} · {f.body.length.toLocaleString()}자</span>
              </summary>
              <div className="mt-2">
                <Pre text={f.body} />
              </div>
            </details>
          ))}
        </div>
      </Section>

      <Section title="사건">
        <div className="space-y-1 text-[12.5px]">
          {desk.events.map((e) => (
            <div key={e.id} className="flex flex-wrap gap-2">
              <Badge tone={e.status === "failed" ? "critical" : e.status === "pending" ? "strong" : "default"}>{e.status}</Badge>
              <span className="text-neutral-muted">{when(e.due_at)}</span>
              <span>{e.kind}</span>
              <span className="text-neutral-muted">{e.from_label}</span>
              {e.quiet ? <Badge>조용히</Badge> : null}
              <span className="min-w-0 flex-1 truncate">{e.body}</span>
            </div>
          ))}
        </div>
      </Section>

      <Section title={`깨우기 ${desk.wakes.length}`}>
        {desk.wakes.map((w) => (
          <WakeRow key={w.id} wake={w} />
        ))}
      </Section>
    </div>
  );
}

function ProposalCard({ file, onDone }: { file: Row; onDone: () => void }) {
  const [target, setTarget] = useState(`playbook/${String(file.path).split("/").pop()}`);
  const [body, setBody] = useState<string>(file.body);
  const [error, setError] = useState("");
  const act = async (action: "acceptProposal" | "dismissProposal") => {
    setError("");
    try {
      await call(action, action === "acceptProposal" ? { proposal: file.path, target, body } : { proposal: file.path });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <div className={cx(opsTheme.panelSoft, "space-y-2 p-3")}>
      <div className="text-[12.5px] text-neutral-muted">
        {file.path} · {when(file.updated_at)}
      </div>
      <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={10} className={cx(opsTheme.textarea, "py-2")} />
      <div className="flex flex-wrap items-center gap-2">
        <input value={target} onChange={(e) => setTarget(e.target.value)} className={cx(opsTheme.input, "h-8 max-w-[360px]")} />
        <BareButton type="button" onClick={() => void act("acceptProposal")} className={cx(opsTheme.buttonPrimary, "h-8 px-3")}>
          정본으로
        </BareButton>
        <BareButton type="button" onClick={() => void act("dismissProposal")} className={cx(opsTheme.buttonSecondary, "h-8 px-3")}>
          버리기
        </BareButton>
        {error ? <span className="text-[12px] text-critical">{error}</span> : null}
      </div>
    </div>
  );
}

function NewSearch({ onOpened }: { onOpened: (desk: string) => void }) {
  const [company, setCompany] = useState("");
  const [contact, setContact] = useState("");
  const [email, setEmail] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const open = async () => {
    setError("");
    try {
      const result = await call<{ desk: string }>("openSearch", { company, contacts: email ? [{ name: contact || email.split("@")[0], email }] : [], note });
      setCompany("");
      setContact("");
      setEmail("");
      setNote("");
      onOpened(result.desk);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <details className={cx(opsTheme.panel, "p-4")}>
      <summary className="cursor-pointer text-[14px] font-semibold">팀이 건 열기</summary>
      <div className="mt-3 grid gap-2 md:grid-cols-3">
        <input value={company} onChange={(e) => setCompany(e.target.value)} placeholder="회사" className={cx(opsTheme.input, "h-9")} />
        <input value={contact} onChange={(e) => setContact(e.target.value)} placeholder="연락할 사람" className={cx(opsTheme.input, "h-9")} />
        <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="메일 주소" className={cx(opsTheme.input, "h-9")} />
      </div>
      <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={4} placeholder="Harper에게: 왜 이 회사인지, 무엇을 알고 있는지" className={cx(opsTheme.textarea, "mt-2 py-2")} />
      <div className="mt-2 flex items-center gap-2">
        <BareButton type="button" disabled={!company.trim() || !note.trim()} onClick={() => void open()} className={cx(opsTheme.buttonPrimary, "h-8 px-3")}>
          열고 깨우기
        </BareButton>
        {error ? <span className="text-[12px] text-critical">{error}</span> : null}
      </div>
    </details>
  );
}

/** 만나자고 한 쪽이 실제로 만났는지. 두 쪽은 나쁜 경험이 달라 따로 센다. */
function Connections({ c }: { c: Overview["connections"] }) {
  const personLost = c.person_yes_passed + c.person_yes_not_brought + c.person_yes_fell_through;
  const row = (label: string, yes: number, met: number, lost: number, why: string) => {
    const decided = met + lost;
    return (
      <div>
        <div className="flex items-baseline justify-between gap-3">
          <span>{label} {yes}명</span>
          <span className="font-medium text-neutral-primary">
            만남 {met}명{decided ? ` · 끝난 ${decided}명 중 ${Math.round((met / decided) * 100)}%` : ""}
          </span>
        </div>
        {lost ? <div className="text-neutral-muted">못 만남 {lost}명{why}</div> : null}
      </div>
    );
  };
  return (
    <div className={cx(opsTheme.panel, "space-y-2 p-3 text-[12.5px]")}>
      {row("회사가 만나자고 함", c.company_yes, c.company_yes_met, c.company_yes_lost, "")}
      {row("후보가 만나고 싶어 함", c.person_yes, c.person_yes_met, personLost, `: 회사 거절 ${c.person_yes_passed}, Harper 판단 ${c.person_yes_not_brought}, 무산 ${c.person_yes_fell_through}`)}
    </div>
  );
}

export default function OpsHeadhunterPage() {
  const router = useRouter();
  const [overview, setOverview] = useState<Overview | null>(null);
  const [desk, setDesk] = useState<Desk | null>(null);
  const [tab, setTab] = useState<Tab>("searches");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bindTarget, setBindTarget] = useState<Record<string, string>>({});
  const deskId = typeof router.query.desk === "string" ? router.query.desk : null;

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setOverview(await call<Overview>("overview"));
      if (deskId) setDesk((await call<{ desk: Desk | null }>("desk", { desk: deskId })).desk);
      else setDesk(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [deskId]);

  useEffect(() => {
    if (router.isReady) void load();
  }, [router.isReady, load]);

  const openDesk = (next: string) => void router.push({ pathname: "/ops/headhunter", query: { desk: next } }, undefined, { shallow: true });
  const proposals = useMemo(() => (overview?.playbook ?? []).filter((f) => String(f.path).startsWith("playbook/proposals/")), [overview]);
  const tabs: [Tab, string, number][] = overview
    ? [
        ["searches", "건", overview.searches.length],
        ["people", "사람", overview.people.length],
        ["held", "보류", overview.held.length],
        ["asks", "팀 질문", overview.asks.length],
        ["failed", "실패", overview.failed.length],
        ["playbook", "playbook", proposals.length],
      ]
    : [];
  const failedAction = async (action: "retry" | "dismiss") => {
    await call(action, { ids: [...selected] });
    setSelected(new Set());
    void load();
  };

  return (
    <>
      <Head>
        <title>헤드헌터 · Harper Ops</title>
      </Head>
      <OpsShell
        title="헤드헌터"
        actions={
          <BareButton type="button" onClick={() => void load()} disabled={loading} className={cx(opsTheme.buttonSecondary, "h-9 px-3")}>
            <RefreshCw className={cx("h-4 w-4", loading && "animate-spin")} />
            새로고침
          </BareButton>
        }
      >
        {error ? <div className={cx(opsTheme.errorNotice, "mb-4")}>{error}</div> : null}
        {!overview ? (
          <div className="flex items-center gap-2 text-sm text-neutral-muted">
            <LoaderCircle className="h-4 w-4 animate-spin" />
          </div>
        ) : (
          <div className="grid gap-4 lg:grid-cols-[380px_minmax(0,1fr)]">
            <div className="space-y-3">
              <div className={cx(opsTheme.panel, "flex flex-wrap gap-x-4 gap-y-1 p-3 text-[12.5px] text-neutral-muted")}>
                <span>최근 7일 깨우기 {overview.spend.n}번</span>
                <span>주소 찾기 {overview.spend.lookupCount}번 {usd(overview.spend.lookups)}</span>
                <span>마지막 실행 {when(overview.runner?.last_finished)}</span>
              </div>
              <Connections c={overview.connections} />
              {overview.unbound.length ? (
                <div className={cx(opsTheme.panel, "space-y-2 p-3")}>
                  {overview.unbound.map((c) => (
                    <div key={c.channel_id} className="flex flex-wrap items-center gap-2 text-[12.5px]">
                      <span>#{c.name ?? c.channel_id}</span>
                      <select
                        value={bindTarget[c.channel_id] ?? ""}
                        onChange={(e) => setBindTarget({ ...bindTarget, [c.channel_id]: e.target.value })}
                        className={cx(opsTheme.input, "h-8 w-auto")}
                      >
                        <option value="">건 고르기</option>
                        {overview.searches.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.company}
                          </option>
                        ))}
                      </select>
                      <BareButton
                        type="button"
                        disabled={!bindTarget[c.channel_id]}
                        onClick={() => void call("bindSlack", { channelId: c.channel_id, searchId: bindTarget[c.channel_id] }).then(() => load())}
                        className={cx(opsTheme.buttonPrimary, "h-8 px-3")}
                      >
                        Slack 채널 잇기
                      </BareButton>
                    </div>
                  ))}
                </div>
              ) : null}
              <div className="flex flex-wrap gap-1">
                {tabs.map(([id, label, count]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setTab(id)}
                    className={cx("h-8 rounded-md px-3 text-[13px]", tab === id ? "bg-surface-inverse text-neutral-00" : "bg-bg-weak text-neutral-primary")}
                  >
                    {label} {count}
                  </button>
                ))}
              </div>
              <div className={cx(opsTheme.panel, "max-h-[calc(100vh-260px)] space-y-1 overflow-y-auto p-2")}>
                {tab === "searches"
                  ? overview.searches.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => openDesk(`searches/${s.id}`)}
                        className={cx("block w-full rounded-md px-3 py-2 text-left text-[13px]", deskId === `searches/${s.id}` ? "bg-surface-inverse text-neutral-00" : "hover:bg-bg-weak")}
                      >
                        <div className="flex items-center gap-2">
                          <span className="font-medium">{s.company}</span>
                          {s.due ? <Badge tone="strong">깨울 차례</Badge> : null}
                          {s.suppressed_at ? <Badge tone="critical">수신거부</Badge> : null}
                        </div>
                        <div className="text-[12px] opacity-70">
                          후보 {s.people} · 동의 {s.cleared} · {s.origin === "team" ? "팀이 연 건" : "회사 요청"} · 마지막 {when(s.last_message)}
                        </div>
                      </button>
                    ))
                  : null}
                {tab === "people"
                  ? overview.people.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => openDesk(`people/${p.id}`)}
                        className={cx("block w-full rounded-md px-3 py-2 text-left text-[13px]", deskId === `people/${p.id}` ? "bg-surface-inverse text-neutral-00" : "hover:bg-bg-weak")}
                      >
                        <div className="flex items-center gap-2">
                          <span className="font-medium">{p.name}</span>
                          {p.career ? <Badge tone="positive">Career</Badge> : null}
                          {p.suppressed_at ? <Badge tone="critical">수신거부</Badge> : null}
                        </div>
                        <div className="text-[12px] opacity-70">
                          {(p.searches ?? []).join(", ")} · 마지막 답 {when(p.last_reply)}
                        </div>
                      </button>
                    ))
                  : null}
                {tab === "asks"
                  ? overview.asks.map((a) => (
                      <div key={a.id} className={cx(opsTheme.panelSoft, "space-y-2 p-3")}>
                        <button type="button" className={cx(opsTheme.link, "text-[12.5px]")} onClick={() => openDesk(a.desk)}>
                          {a.desk} · {when(a.ts)}
                        </button>
                        <Pre text={a.body} max={600} />
                        <TellBox desk={a.desk} onSent={() => void load()} placeholder="답" />
                      </div>
                    ))
                  : null}
                {tab === "failed" ? (
                  <>
                    <div className="flex gap-2 p-1">
                      <BareButton type="button" disabled={!selected.size} onClick={() => void failedAction("retry")} className={cx(opsTheme.buttonPrimary, "h-8 px-3")}>
                        다시 돌리기
                      </BareButton>
                      <BareButton type="button" disabled={!selected.size} onClick={() => void failedAction("dismiss")} className={cx(opsTheme.buttonSecondary, "h-8 px-3")}>
                        치우기
                      </BareButton>
                    </div>
                    {overview.failed.map((e) => (
                      <label key={e.id} className="flex gap-2 rounded-md px-2 py-1.5 text-[12.5px] hover:bg-bg-weak">
                        <input
                          type="checkbox"
                          checked={selected.has(e.id)}
                          onChange={(ev) => {
                            const next = new Set(selected);
                            if (ev.target.checked) next.add(e.id);
                            else next.delete(e.id);
                            setSelected(next);
                          }}
                        />
                        <span className="min-w-0">
                          <button type="button" className={opsTheme.link} onClick={() => openDesk(e.desk)}>
                            {e.desk}
                          </button>{" "}
                          <span className="text-neutral-muted">
                            {when(e.due_at)} · {e.kind} · {e.from_label} · {e.wake_id}
                          </span>
                          <span className="block truncate">{e.body}</span>
                        </span>
                      </label>
                    ))}
                  </>
                ) : null}
                {tab === "held" || tab === "playbook" ? <div className="p-2 text-[12.5px] text-neutral-muted">→</div> : null}
              </div>
            </div>

            <div className="min-w-0 space-y-4">
              {tab === "held" ? (
                <Section title={`보류 ${overview.held.length}`}>
                  <div className="space-y-3">
                    {overview.held.map((m) => (
                      <HeldCard key={m.id} msg={m} onDone={() => void load()} onOpenDesk={openDesk} />
                    ))}
                  </div>
                </Section>
              ) : tab === "playbook" ? (
                <>
                  <Section title={`제안 ${proposals.length}`}>
                    <div className="space-y-3">
                      {proposals.map((f) => (
                        <ProposalCard key={f.path} file={f} onDone={() => void load()} />
                      ))}
                    </div>
                  </Section>
                  <Section title="정본">
                    {(overview.playbook ?? [])
                      .filter((f) => !String(f.path).startsWith("playbook/proposals/"))
                      .map((f) => (
                        <details key={f.path} className={cx(opsTheme.panelSoft, "mb-2 p-3")}>
                          <summary className="cursor-pointer text-[12.5px] font-medium">{f.path}</summary>
                          <Pre text={f.body} />
                        </details>
                      ))}
                  </Section>
                </>
              ) : desk ? (
                <DeskView desk={desk} onOpenDesk={openDesk} reload={() => void load()} />
              ) : (
                <NewSearch onOpened={openDesk} />
              )}
            </div>
          </div>
        )}
      </OpsShell>
    </>
  );
}

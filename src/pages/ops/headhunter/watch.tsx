import Head from "next/head";
import Link from "next/link";
import { useRouter } from "next/router";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { ArrowDownLeft, ArrowUpRight, ChevronRight, Cog, Flag, LoaderCircle, RefreshCw, Search, Users, X } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { fetchWithInternalAuth } from "@/lib/internalApiClient";
import { stepLabel } from "@/lib/headhunter/stepLabel";
import { criteriaIn, criteriaOf, mark, type Placing, standing } from "@/lib/headhunter/scores";

/**
 * AI 헤드헌터가 혼자 한 일을 점검하는 화면. 중심은 시간순 흐름이고, 한 줄마다 Harper가
 * 메시지를 보냈는지(파랑·초록), 사람을 찾았는지(보라), 안에서 정리만 했는지(회색)가 먼저 보인다.
 * 쓰지 않는다. 보류된 글 내보내기와 팀 답은 /ops/headhunter에서 한다. 서버는 lib/headhunter/watch.server.ts.
 */

type Row = Record<string, any>;
type Step = { name: string; label: string; by: string | null; at: string | null; error: boolean; names?: string[] };
type Wake = { id: string; desk: string; at: string; started_at: string; finished_at: string | null; ended: string | null; conclusion: string; events: Row[]; steps: Step[] };
type Snap = {
  searches: Row[]; people: Row[]; links: Row[]; messages: Row[]; ledger: Row[]; files: Row[]; docs: Row[]; calls: Row[]; wakes: Wake[];
  worlds: { name: string; updatedAt: string }[];
  opensTracked?: boolean;
};
type View = { kind: "search" | "person"; id: string } | { kind: "all" | "files" };

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

const call = <T,>(action: string, data: unknown = {}) =>
  fetchWithInternalAuth<T>("/api/internal/headhunter", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, data }) });

const TZ = "Asia/Seoul";
const hm = (v?: string | null) => (v && !Number.isNaN(Date.parse(v)) ? new Intl.DateTimeFormat("ko-KR", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(v)) : "");
const day = (v?: string | null) => (v && !Number.isNaN(Date.parse(v)) ? new Intl.DateTimeFormat("ko-KR", { timeZone: TZ, month: "long", day: "numeric", weekday: "short" }).format(new Date(v)) : "");
const when = (v?: string | null) => (v && !Number.isNaN(Date.parse(v)) ? new Intl.DateTimeFormat("ko-KR", { timeZone: TZ, month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(v)) : "");
const firstLine = (t: unknown, n = 90) => {
  const s = String(t ?? "").replace(/\s+/g, " ").trim();
  return s.length > n ? `${s.slice(0, n)}…` : s;
};

// ── 색 ─────────────────────────────────────────────────────────────────────────
// 한 화면에 쓰는 색은 이것뿐이다. 뜻이 같으면 어디서나 같은 색이다.
const TONE = {
  send: { bar: "bg-blue-600", pill: "bg-blue-600 text-white", soft: "bg-blue-50", text: "text-blue-700", dot: "bg-blue-600" },
  shown: { bar: "bg-emerald-600", pill: "bg-emerald-600 text-white", soft: "bg-emerald-50", text: "text-emerald-700", dot: "bg-emerald-600" },
  calib: { bar: "bg-teal-500", pill: "bg-teal-600 text-white", soft: "bg-teal-50", text: "text-teal-700", dot: "bg-teal-500" },
  find: { bar: "bg-violet-600", pill: "bg-violet-600 text-white", soft: "bg-violet-50", text: "text-violet-700", dot: "bg-violet-600" },
  in: { bar: "bg-stone-800", pill: "bg-stone-800 text-white", soft: "bg-white", text: "text-stone-800", dot: "bg-stone-800" },
  team: { bar: "bg-amber-500", pill: "bg-amber-500 text-white", soft: "bg-amber-50", text: "text-amber-700", dot: "bg-amber-500" },
  work: { bar: "bg-stone-300", pill: "bg-stone-200 text-stone-600", soft: "bg-transparent", text: "text-stone-500", dot: "bg-stone-300" },
  good: { bar: "bg-emerald-600", pill: "bg-emerald-600 text-white", soft: "bg-emerald-50", text: "text-emerald-700", dot: "bg-emerald-600" },
  bad: { bar: "bg-rose-600", pill: "bg-rose-600 text-white", soft: "bg-rose-50", text: "text-rose-700", dot: "bg-rose-600" },
} as const;
type Tone = keyof typeof TONE;

// ── 메시지와 사람의 단계 ─────────────────────────────────────────────────────────

type Kind = "intro" | "recommend" | "calibrate" | "first" | "company-first" | "in" | "team" | "out";
const KIND: Record<Kind, { label: string; tone: Tone }> = {
  first: { label: "첫 메일", tone: "send" },
  "company-first": { label: "회사에 첫 연락", tone: "send" },
  out: { label: "이어 보냄", tone: "send" },
  intro: { label: "회사에 소개", tone: "shown" },
  recommend: { label: "회사에 추천", tone: "shown" },
  calibrate: { label: "방향 맞추기", tone: "calib" },
  team: { label: "팀에", tone: "team" },
  in: { label: "받음", tone: "in" },
};
const BAD_DELIVERY = new Set(["held", "failed", "bounced", "discarded"]);
const DELIVERY: Record<string, string> = { held: "보류", queued: "보낼 차례", sending: "보내는 중", failed: "실패", bounced: "반송", discarded: "버림" };

const LEDGER: Record<string, string> = {
  calibration: "방향 맞추기", recommendation: "추천", status: "소식", wants_to_meet: "회사가 만나겠다", passed: "회사가 거절",
  example_liked: "예시가 맞다고 함", example_maybe: "만나 볼 수는 있다고 함", example_not_it: "예시가 아니라고 함",
  meeting_set: "만남 잡힘", met: "만났다", fell_through: "무산", wants_in: "후보가 원함", turned_down: "후보가 거절", not_brought: "Harper가 잇지 않음",
};
const LEDGER_TONE: Record<string, Tone> = { wants_to_meet: "good", example_liked: "good", example_maybe: "shown", example_not_it: "bad", meeting_set: "good", met: "good", wants_in: "good", passed: "bad", turned_down: "bad", fell_through: "bad", not_brought: "bad" };

const STAGES = ["살펴봄", "연락 시작", "첫 메일", "답장", "동의", "회사에 보임", "회사가 만나겠다", "만남 잡힘", "만남"] as const;
const stageTone = (stage: number, stop: string | null): Tone => (stop ? "bad" : stage >= 5 ? "shown" : stage >= 2 ? "send" : "work");

type Model = ReturnType<typeof buildModel>;

function buildModel(s: Snap) {
  const kindOf = new Map<string, Kind>();
  const ledgerByMsg = new Map(s.ledger.filter((l) => l.message_id).map((l) => [l.message_id, l]));
  const firstOut = new Set<string>();
  const origin = new Map(s.searches.map((x) => [`searches/${x.id}`, x.origin]));
  for (const m of s.messages) {
    let k: Kind = m.dir === "in" ? "in" : "out";
    if (m.party === "team") k = "team";
    else if (m.intro_for) k = "intro";
    else if (m.dir === "out" && ledgerByMsg.get(m.id)?.kind === "recommendation") k = "recommend";
    else if (m.dir === "out" && ledgerByMsg.get(m.id)?.kind === "calibration") k = "calibrate";
    else if (m.dir === "out" && !firstOut.has(m.desk)) {
      if (m.party === "person") k = "first";
      else if (m.party === "client" && origin.get(m.desk) !== "request") k = "company-first";
    }
    if (m.dir === "out" && m.party !== "team") firstOut.add(m.desk);
    kindOf.set(m.id, k);
  }

  const file = new Map(s.files.map((f) => [f.path, f]));
  const poolByName = new Map<string, Row>();
  for (const f of s.files.filter((f) => f.path.startsWith("pool/"))) {
    const name = String(f.body).match(/^#\s+(.+)$/m)?.[1]?.trim();
    if (name) poolByName.set(name, f);
  }
  const role = (id: string) => {
    for (const p of [`searches/${id}/BRIEF.md`, `searches/${id}/STATUS.md`]) {
      const h = String(file.get(p)?.body ?? "").match(/^#\s+(.+)$/m)?.[1];
      if (h) return h.replace(/^(STATUS|BRIEF)\s*[—–-]\s*/i, "").trim();
    }
    return "";
  };

  // 사람 한 명의 단계. 회사 쪽 기록(ledger)과 그 사람 책상의 글로 정한다.
  const stageOf = (personId: string | null, name: string, searchId?: string) => {
    const desk = personId ? `people/${personId}` : "";
    const msgs = s.messages.filter((m) => m.desk === desk || (personId && m.intro_for === desk));
    const led = s.ledger.filter((l) => (personId ? l.person_id === personId || l.ref === desk : l.name === name) && (!searchId || l.search_id === searchId));
    const link = s.links.find((l) => l.person_id === personId && (!searchId || l.search_id === searchId));
    const has = (k: string) => led.some((l) => l.kind === k);
    let stage = poolByName.has(name) ? 0 : -1;
    if (link) stage = 1;
    if (msgs.some((m) => m.dir === "out" && m.party === "person" && m.delivery === "sent")) stage = 2;
    if (msgs.some((m) => m.dir === "in" && m.party === "person")) stage = 3;
    if (link?.consent) stage = 4;
    if (has("recommendation") || msgs.some((m) => m.intro_for)) stage = 5;
    if (has("wants_to_meet")) stage = 6;
    if (has("meeting_set")) stage = 7;
    if (has("met")) stage = 8;
    const stop = ["turned_down", "passed", "fell_through", "not_brought"].find((k) => has(k) && !has("met"));
    return { stage, stop: stop ? LEDGER[stop] : null };
  };

  // 건마다 살펴본 사람: 그 건의 깨우기가 저장한 사람, 다가간 사람, 회사에 보인 사람.
  const candidates = (searchId: string) => {
    const names = new Map<string, { name: string; personId: string | null; savedAt: string | null }>();
    for (const w of s.wakes.filter((w) => w.desk === `searches/${searchId}`))
      for (const st of w.steps.filter((x) => x.name === "save_people"))
        for (const n of (st.names ?? []).filter(Boolean)) if (!names.has(n)) names.set(n, { name: n, personId: null, savedAt: w.at });
    // 지금은 사람마다 pool/에 파일을 쓴다. 이 건의 깨우기가 쓰거나 고친 파일이 이 건에서 살펴본 사람이다.
    const own = new Set(s.wakes.filter((w) => w.desk === `searches/${searchId}`).map((w) => w.id));
    for (const [n, f] of poolByName) if (!names.has(n) && (f.wakes ?? []).some((id: string) => own.has(id))) names.set(n, { name: n, personId: null, savedAt: f.updated_at });
    for (const l of s.links.filter((l) => l.search_id === searchId)) {
      const p = s.people.find((p) => p.id === l.person_id);
      if (p) names.set(p.name, { name: p.name, personId: p.id, savedAt: names.get(p.name)?.savedAt ?? l.opened_at });
    }
    for (const l of s.ledger.filter((l) => l.search_id === searchId))
      if (!names.has(l.name)) names.set(l.name, { name: l.name, personId: l.person_id ?? null, savedAt: l.at });
    for (const v of names.values()) if (!v.personId) v.personId = s.people.find((p) => p.name === v.name)?.id ?? null;
    return [...names.values()]
      .map((c) => ({ ...c, ...stageOf(c.personId, c.name, searchId), pool: poolByName.get(c.name) ?? null }))
      .sort((a, b) => b.stage - a.stage);
  };

  const deskName = (desk: string) => {
    const [k, id] = desk.split("/");
    if (k === "searches") return s.searches.find((x) => x.id === id)?.company ?? id;
    if (k === "people") return s.people.find((x) => x.id === id)?.name ?? id;
    return desk;
  };

  // 기록 속 책상 주소와 영어 호칭을 이름으로 바꾼다.
  const named = (t: string) =>
    String(t ?? "")
      .replace(/the Harper of ([^(]+?) \((people\/[\w-]+)\)/g, (_m, n: string) => n.trim())
      .replace(/the search desk (searches\/[\w-]+)/g, (_m, d: string) => deskName(d))
      .replace(/\b(searches|people)\/[\w-]+/g, (d) => deskName(d))
      .replace(/\bthe Harper team\b/g, "팀")
      .replace(/^yourself$/, "자기 자신");

  return { kindOf, ledgerByMsg, file, poolByName, role, stageOf, candidates, deskName, named };
}

// ── 흐름: 시간순 사건 ─────────────────────────────────────────────────────────────

const METHOD = (st: Step) => {
  if (st.name === "WebSearch") return "웹 검색";
  if (st.name === "WebFetch") return "페이지";
  if (st.name === "Bash") {
    const m = st.label.match(/\bhh (?:-- )?(papers|group|author|page|sql|histories|linkedin-search|linkedin)\b/)?.[1];
    return m === "page" ? "페이지" : m === "sql" || m === "histories" ? "Harper DB" : m?.startsWith("linkedin") ? "LinkedIn" : m ? "논문" : "명령";
  }
  if (st.name === "Write" || st.name === "Edit") return "쓴 파일";
  return null;
};
const METHOD_ORDER = ["웹 검색", "논문", "페이지", "Harper DB", "LinkedIn", "명령", "쓴 파일"];
const FIND_TOOLS = new Set(["save_people", "score_people", "known_people", "research", "Agent", "Task"]);

type Turn = { w: Wake; sent: Row[]; tone: Tone; label: string; find: boolean };
type Ev =
  | { t: "msg"; at: string; m: Row }
  | { t: "turn"; at: string; turn: Turn }
  | { t: "result"; at: string; l: Row };

function classify(w: Wake, sent: Row[], model: Model): Turn {
  const find = w.steps.some((s) => FIND_TOOLS.has(s.name) || METHOD(s) === "웹 검색" || METHOD(s) === "논문");
  // 글을 썼어도 나가지 않았으면 "보냄"이라 하지 않는다.
  if (sent.length && sent.every((m) => m.delivery && m.delivery !== "sent")) {
    const held = sent.every((m) => m.delivery === "held");
    return { w, sent, find, tone: "bad", label: held ? "써 둠 · 보류" : "안 나감" };
  }
  if (sent.length) {
    const kinds = sent.map((m) => model.kindOf.get(m.id) ?? "out");
    const tone: Tone = kinds.some((k) => k === "intro" || k === "recommend") ? "shown" : kinds.every((k) => k === "team") ? "team" : kinds.every((k) => k === "calibrate") ? "calib" : "send";
    return { w, sent, find, tone, label: tone === "shown" ? "회사에 사람 보임" : tone === "team" ? "팀에 물음" : tone === "calib" ? "방향 맞추기" : "보냄" };
  }
  if (find) return { w, sent, find, tone: "find", label: "찾기" };
  return { w, sent, find, tone: "work", label: "작업" };
}

function buildFlow(snap: Snap, model: Model, desks: Set<string> | null, ledgerFilter: (l: Row) => boolean): Ev[] {
  const inDesk = (d: string) => !desks || desks.has(d);
  const wakes = snap.wakes.filter((w) => inDesk(w.desk));
  const wakeIds = new Set(wakes.map((w) => w.id));
  const msgs = snap.messages.filter((m) => inDesk(m.desk) || (m.intro_for && inDesk(m.intro_for)));
  const byWake = new Map<string, Row[]>();
  const evs: Ev[] = [];
  for (const m of msgs) {
    if (m.dir === "out" && m.wake_id && wakeIds.has(m.wake_id)) byWake.set(m.wake_id, [...(byWake.get(m.wake_id) ?? []), m]);
    else evs.push({ t: "msg", at: m.ts, m });
  }
  for (const w of wakes) evs.push({ t: "turn", at: w.at, turn: classify(w, byWake.get(w.id) ?? [], model) });
  for (const l of snap.ledger.filter(ledgerFilter)) if (LEDGER_TONE[l.kind]) evs.push({ t: "result", at: l.at, l });
  return evs.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
}

const went = (m: Row) => !m.delivery || m.delivery === "sent";
const toolFails = (w: Wake) => w.steps.filter((s) => s.error).length;

function Fails({ w }: { w: Wake }) {
  const n = toolFails(w);
  return n ? <span className="text-[12px] font-medium text-rose-600">도구 실패 {n}</span> : null;
}

const FLOW_FILTERS: [string, string, (e: Ev) => boolean][] = [
  ["all", "전체", () => true],
  ["send", "보냄", (e) => (e.t === "turn" && e.turn.sent.some(went)) || (e.t === "msg" && e.m.dir === "out" && went(e.m))],
  ["in", "받음", (e) => e.t === "msg" && e.m.dir === "in"],
  ["find", "찾기", (e) => e.t === "turn" && e.turn.find],
  ["work", "작업", (e) => e.t === "turn" && e.turn.tone === "work"],
  ["result", "결과", (e) => e.t === "result"],
  [
    "bad",
    "문제",
    (e) =>
      (e.t === "turn" && (!e.turn.w.finished_at || (e.turn.w.ended ?? "success") !== "success" || toolFails(e.turn.w) > 0 || e.turn.sent.some((m) => !went(m)))) ||
      (e.t === "msg" && BAD_DELIVERY.has(e.m.delivery)),
  ],
];

type Ctx = { snap: Snap; model: Model; world?: string; open: (v: View) => void; detail: (d: string) => void };

function Flow({ evs, ctx, showDesk }: { evs: Ev[]; ctx: Ctx; showDesk?: boolean }) {
  const [filter, setFilter] = useState("all");
  const fn = FLOW_FILTERS.find(([k]) => k === filter)![2];
  const list = evs.filter(fn);
  let lastDay = "";
  return (
    <div>
      <div className="mb-4 flex flex-wrap gap-1.5">
        {FLOW_FILTERS.map(([k, label, f]) => {
          const n = evs.filter(f).length;
          return (
            <button
              key={k}
              type="button"
              onClick={() => setFilter(k)}
              className={cx("h-8 rounded-full px-3.5 text-[13px] transition", filter === k ? "bg-stone-900 text-white" : "bg-white text-stone-600 ring-1 ring-stone-200 hover:ring-stone-300", !n && filter !== k && "opacity-40")}
            >
              {label}
              <span className="ml-1.5 tabular-nums opacity-60">{n}</span>
            </button>
          );
        })}
      </div>
      {!list.length ? <div className="py-10 text-center text-[13px] text-stone-400">없음</div> : null}
      <div>
        {list.map((e, i) => {
          const d = day(e.at);
          const sep = d !== lastDay;
          lastDay = d;
          return (
            <React.Fragment key={i}>
              {sep ? <div className="sticky top-12 z-10 -mx-1 bg-[#F6F5F1]/95 px-1 pb-2 pt-5 text-[12px] font-semibold text-stone-500 backdrop-blur first:pt-0">{d}</div> : null}
              <FlowItem e={e} ctx={ctx} showDesk={showDesk} />
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
}

function Pill({ tone, children, className }: { tone: Tone; children: React.ReactNode; className?: string }) {
  return <span className={cx("inline-flex h-[22px] shrink-0 items-center rounded-full px-2 text-[11.5px] font-semibold", TONE[tone].pill, className)}>{children}</span>;
}

const TONE_ICON: Record<Tone, React.ComponentType<{ className?: string }>> = {
  send: ArrowUpRight, shown: Users, calib: ArrowUpRight, find: Search, in: ArrowDownLeft, team: ArrowUpRight, work: Cog, good: Flag, bad: Flag,
};

function Gutter({ at, tone }: { at: string; tone: Tone }) {
  const Icon = TONE_ICON[tone];
  return (
    <div className="flex w-[64px] shrink-0 items-start gap-2 pt-[3px]">
      <span className="w-[34px] text-right text-[12px] tabular-nums text-stone-400">{hm(at)}</span>
      <span className={cx("grid h-[18px] w-[18px] place-items-center rounded-full", tone === "work" ? "bg-stone-200 text-stone-500" : cx(TONE[tone].dot, "text-white"))}>
        <Icon className="h-3 w-3" />
      </span>
    </div>
  );
}

function trigger(w: Wake, model: Model) {
  return w.events
    .filter((e) => e.kind !== "message")
    .map((e) => (e.kind === "timer" ? "예약해 둔 시각" : e.kind === "note" ? `${firstLine(model.named(e.from), 30)}의 메모` : e.kind === "request" ? "회사 요청" : e.kind === "document" ? "문서 수정" : e.kind === "call" ? "통화" : e.kind))
    .join(", ");
}

const WORK_LABEL: Record<string, (s: Step) => string> = {
  tell: (s) => `메모 → ${s.label.split(":")[0]}`,
  take_back: () => "대기 중이던 글 거둠",
  wake: (s) => `${when(s.label) || s.label} 다시 깨움`,
  cancel_wake: () => "예약 취소",
  record_outcome: (s) => `결과 기록 ${s.label}`,
  record_answer: (s) => `답 기록 ${s.label}`,
  score_people: (s) => `평가 ${s.label}`,
  note: () => "평가 적음",
  stop_contact: () => "연락 멈춤",
  write_document: () => "문서 씀",
  set_up_call: () => "통화 준비",
  drop_call: () => "통화 취소",
  record_consent: () => "동의 기록",
};

function workSummary(w: Wake, model: Model) {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const s of w.steps.filter((s) => !s.by)) {
    const f = WORK_LABEL[s.name];
    if (!f) continue;
    const t = model.named(f(s));
    if (!seen.has(t)) out.push(t);
    seen.add(t);
  }
  const files = new Set(w.steps.filter((s) => s.name === "Write" || s.name === "Edit").map((s) => s.label)).size;
  if (files) out.push(`파일 ${files}개 고침`);
  return out;
}

function FlowItem({ e, ctx, showDesk }: { e: Ev; ctx: Ctx; showDesk?: boolean }) {
  const { model } = ctx;
  if (e.t === "result") {
    const tone = LEDGER_TONE[e.l.kind];
    return (
      <div className="flex gap-3 py-1.5">
        <Gutter at={e.at} tone={tone} />
        <div className={cx("flex min-w-0 flex-1 flex-wrap items-center gap-2 rounded-xl px-3.5 py-2.5 text-[13.5px]", TONE[tone].soft)}>
          <span className={cx("font-semibold", TONE[tone].text)}>{LEDGER[e.l.kind] ?? e.l.kind}</span>
          <PersonLink ctx={ctx} id={e.l.person_id} name={e.l.name} />
          {e.l.body ? <span className="min-w-0 flex-1 truncate text-stone-500">{e.l.body}</span> : null}
        </div>
      </div>
    );
  }
  if (e.t === "msg") return <MessageCard m={e.m} ctx={ctx} showDesk={showDesk} standalone />;

  const { w, sent, tone, label } = e.turn;
  const failed = !w.finished_at ? "진행 중" : w.ended && w.ended !== "success" ? w.ended : null;
  const from = trigger(w, model);

  if (tone === "work")
    return (
      <button type="button" onClick={() => ctx.detail(`w:${w.id}`)} className="flex w-full gap-3 py-1 text-left hover:opacity-80">
        <Gutter at={e.at} tone={failed ? "bad" : "work"} />
        <div className="flex min-w-0 flex-1 items-center gap-2 py-[2px] text-[12.5px] text-stone-500">
          <span className="font-medium text-stone-600">작업</span>
          {showDesk ? <span className="text-stone-700">{model.deskName(w.desk)}</span> : null}
          {failed ? <Pill tone="bad">{failed}</Pill> : null}
          <Fails w={w} />
          <span className="truncate">{[...workSummary(w, model), from ? `← ${from}` : ""].filter(Boolean).join(" · ") || firstLine(w.conclusion, 120)}</span>
        </div>
      </button>
    );

  if (tone === "find") return <FindCard w={w} at={e.at} ctx={ctx} showDesk={showDesk} failed={failed} />;

  return (
    <div className="flex gap-3 py-1.5">
      <Gutter at={e.at} tone={tone} />
      <div className="min-w-0 flex-1 overflow-hidden rounded-xl bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)] ring-1 ring-stone-200/80">
        <button type="button" onClick={() => ctx.detail(`w:${w.id}`)} className="flex w-full flex-wrap items-center gap-2 px-3.5 pt-2.5 text-left">
          <Pill tone={tone}>
            {label} {sent.length > 1 ? sent.length : ""}
          </Pill>
          {showDesk ? <span className="text-[12.5px] font-medium text-stone-700">{model.deskName(w.desk)}</span> : null}
          {e.turn.find ? <Pill tone="find">찾기</Pill> : null}
          {failed ? <Pill tone="bad">{failed}</Pill> : null}
          <Fails w={w} />
          {from ? <span className="text-[12px] text-stone-400">← {from}</span> : null}
        </button>
        {e.turn.find ? (
          <div className="mx-3.5 mt-2 rounded-lg bg-violet-50/60 px-3 py-2">
            <FindBody w={w} />
          </div>
        ) : null}
        <div className="divide-y divide-stone-100">
          {sent.map((m) => (
            <MessageCard key={m.id} m={m} ctx={ctx} />
          ))}
        </div>
      </div>
    </div>
  );
}

function MessageCard({ m, ctx, showDesk, standalone }: { m: Row; ctx: Ctx; showDesk?: boolean; standalone?: boolean }) {
  const kind = ctx.model.kindOf.get(m.id) ?? "out";
  const k = KIND[kind];
  const bad = BAD_DELIVERY.has(m.delivery);
  const inbound = m.dir === "in";
  const body = (
    <button type="button" onClick={() => ctx.detail(`m:${m.id}`)} className="block w-full px-3.5 py-2.5 text-left hover:bg-stone-50/80">
      <div className="flex flex-wrap items-center gap-2 text-[13.5px]">
        {standalone ? <Pill tone={bad ? "bad" : k.tone}>{inbound ? "받음" : k.label}</Pill> : <span className={cx("text-[12px] font-semibold", TONE[k.tone].text)}>{k.label}</span>}
        <span className="font-semibold text-stone-900">{inbound ? `${m.who} →` : `→ ${m.who}`}</span>
        {showDesk ? <span className="text-[12.5px] text-stone-400">{ctx.model.deskName(m.desk)}</span> : null}
        {m.delivery && m.delivery !== "sent" && !inbound ? <Pill tone={bad ? "bad" : "work"}>{DELIVERY[m.delivery] ?? m.delivery}</Pill> : null}
        {m.channel && m.channel !== "email" ? <span className="text-[12px] text-stone-400">{m.channel}</span> : null}
      </div>
      {m.subject ? <div className="mt-1 text-[13.5px] font-medium text-stone-800">{m.subject}</div> : null}
      <div className="mt-0.5 line-clamp-2 text-[13px] leading-[1.6] text-stone-500">{firstLine(m.body, 400)}</div>
    </button>
  );
  if (!standalone) return body;
  return (
    <div className="flex gap-3 py-1.5">
      <Gutter at={m.ts} tone={bad ? "bad" : k.tone} />
      <div className={cx("min-w-0 flex-1 overflow-hidden rounded-xl ring-1", inbound ? "bg-white ring-stone-300" : "bg-white ring-stone-200/80")}>{body}</div>
    </div>
  );
}

function PersonLink({ ctx, id, name }: { ctx: Ctx; id?: string | null; name: string }) {
  if (!id || !ctx.snap.people.some((p) => p.id === id)) return <span className="font-medium text-stone-900">{name}</span>;
  return (
    <button type="button" onClick={() => ctx.open({ kind: "person", id })} className="font-medium text-stone-900 underline decoration-stone-300 underline-offset-2 hover:decoration-stone-600">
      {name}
    </button>
  );
}

// ── 찾기 ───────────────────────────────────────────────────────────────────────

function Methods({ steps }: { steps: Step[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const groups = new Map<string, Step[]>();
  for (const st of steps) {
    const m = METHOD(st);
    if (m) groups.set(m, [...(groups.get(m) ?? []), st]);
  }
  if (!groups.size) return null;
  return (
    <div>
      <div className="flex flex-wrap gap-1">
        {METHOD_ORDER.filter((m) => groups.has(m)).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => setOpen(open === m ? null : m)}
            className={cx("h-6 rounded-md px-2 text-[12px] tabular-nums", open === m ? "bg-violet-600 text-white" : "bg-violet-50 text-violet-800 hover:bg-violet-100")}
          >
            {m} {groups.get(m)!.length}
          </button>
        ))}
      </div>
      {open ? (
        <ul className="mt-2 max-h-[300px] space-y-1 overflow-y-auto rounded-lg bg-stone-50 p-2.5 text-[12px] leading-[1.5] text-stone-600">
          {groups.get(open)!.map((st, i) => (
            <li key={i} className={cx("break-all", st.error && "text-rose-600")}>
              {st.label}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function FindBody({ w }: { w: Wake }) {
  const main = w.steps.filter((s) => !s.by);
  const known = main.filter((s) => s.name === "known_people");
  const saved = [...new Set(main.filter((s) => s.name === "save_people" && !s.error).flatMap((s) => s.names ?? [s.label]))];
  const opened = [...new Set(main.filter((s) => s.name === "open_conversation" && !s.error).map((s) => s.label))];
  const failedOpen = [...new Set(main.filter((s) => s.name === "open_conversation" && s.error).map((s) => s.label))].filter((n) => !opened.includes(n));
  const research = main.filter((s) => s.name === "research");
  const agents = main.filter((s) => s.name === "Agent" || s.name === "Task");
  return (
    <div className="space-y-2 text-[13px]">
      {known.map((s, i) => (
        <Row2 key={`k${i}`} label="아는 사람">{s.label}</Row2>
      ))}
      {research.map((s, i) => (
        <Row2 key={`r${i}`} label="조사 맡김">
          <span className="line-clamp-2">{s.label}</span>
        </Row2>
      ))}
      {agents.map((a, i) => (
        <Row2 key={`a${i}`} label="조사자">
          <div className="mb-1 text-stone-700">{a.label}</div>
          <Methods steps={w.steps.filter((s) => s.by === a.label)} />
        </Row2>
      ))}
      {main.some((s) => METHOD(s) && METHOD(s) !== "쓴 파일") ? (
        <Row2 label="직접">
          <Methods steps={main} />
        </Row2>
      ) : null}
      {saved.length ? (
        <Row2 label={`저장 ${saved.length}명`}>
          <span className="font-medium text-stone-900">{saved.join(" · ")}</span>
        </Row2>
      ) : null}
      {main.some((s) => s.name === "score_people" && !s.error) ? (
        <Row2 label="평가">{main.filter((s) => s.name === "score_people" && !s.error).map((s) => s.label).join(", ")}</Row2>
      ) : null}
      {failedOpen.length ? (
        <Row2 label="연락 못 함">
          <span className="text-rose-700">{failedOpen.join(", ")}</span>
        </Row2>
      ) : null}
      {opened.length ? (
        <Row2 label="연락 시작">
          <span className="font-medium text-blue-700">{opened.join(", ")}</span>
        </Row2>
      ) : null}
    </div>
  );
}

function FindCard({ w, at, ctx, showDesk, failed }: { w: Wake; at: string; ctx: Ctx; showDesk?: boolean; failed: string | null }) {
  return (
    <div className="flex gap-3 py-1.5">
      <Gutter at={at} tone="find" />
      <div className="min-w-0 flex-1 rounded-xl bg-white px-3.5 py-2.5 shadow-[0_1px_2px_rgba(0,0,0,0.04)] ring-1 ring-stone-200/80">
        <button type="button" onClick={() => ctx.detail(`w:${w.id}`)} className="mb-2 flex w-full flex-wrap items-center gap-2 text-left">
          <Pill tone="find">찾기</Pill>
          {showDesk ? <span className="text-[12.5px] font-medium text-stone-700">{ctx.model.deskName(w.desk)}</span> : null}
          {failed ? <Pill tone="bad">{failed}</Pill> : null}
          <Fails w={w} />
          <span className="truncate text-[12.5px] text-stone-400">{firstLine(w.conclusion, 120)}</span>
        </button>
        <FindBody w={w} />
      </div>
    </div>
  );
}

function Row2({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <span className="w-[68px] shrink-0 pt-[3px] text-[12px] text-stone-400">{label}</span>
      <div className="min-w-0 flex-1 text-stone-700">{children}</div>
    </div>
  );
}

// ── 글 ─────────────────────────────────────────────────────────────────────────

const mdComponents: Components = {
  h1: ({ children }) => <h3 className="mb-2 mt-5 text-[16px] font-semibold first:mt-0">{children}</h3>,
  h2: ({ children }) => <h4 className="mb-1.5 mt-4 text-[14.5px] font-semibold first:mt-0">{children}</h4>,
  h3: ({ children }) => <h5 className="mb-1 mt-3 text-[13.5px] font-semibold first:mt-0">{children}</h5>,
  p: ({ children }) => <p className="my-1.5 leading-[1.7]">{children}</p>,
  ul: ({ children }) => <ul className="my-1.5 list-disc space-y-0.5 pl-5">{children}</ul>,
  ol: ({ children }) => <ol className="my-1.5 list-decimal space-y-0.5 pl-5">{children}</ol>,
  a: ({ children, href }) => (
    <a href={href} target="_blank" rel="noreferrer" className="text-blue-700 underline decoration-blue-200 underline-offset-2">
      {children}
    </a>
  ),
  code: ({ children }) => <code className="rounded bg-stone-100 px-1 font-mono text-[12px]">{children}</code>,
  table: ({ children }) => (
    <div className="my-2 overflow-x-auto">
      <table className="w-full text-[12.5px]">{children}</table>
    </div>
  ),
  th: ({ children }) => <th className="border-b border-stone-200 px-2 py-1 text-left font-medium text-stone-500">{children}</th>,
  td: ({ children }) => <td className="border-b border-stone-100 px-2 py-1 align-top">{children}</td>,
  blockquote: ({ children }) => <blockquote className="my-2 border-l-2 border-stone-300 pl-3 text-stone-500">{children}</blockquote>,
};

function Md({ text }: { text: string }) {
  return (
    <div className="text-[13.5px] text-stone-800">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={mdComponents}>
        {text.replace(/^<!--[\s\S]*?-->\s*/, "")}
      </ReactMarkdown>
    </div>
  );
}

function Plain({ text, className }: { text: string; className?: string }) {
  return <pre className={cx("whitespace-pre-wrap break-words font-sans text-[13.5px] leading-[1.7] text-stone-800", className)}>{text}</pre>;
}

function FileView({ f, world }: { f: Row; world?: string }) {
  const [history, setHistory] = useState<Row[] | null>(null);
  const [pick, setPick] = useState(-1);
  useEffect(() => {
    setHistory(null);
    setPick(-1);
  }, [f.path]);
  const body = pick >= 0 && history ? String(history[pick]?.body ?? "(지움)") : String(f.body);
  return (
    <div className="rounded-xl bg-white p-5 ring-1 ring-stone-200/80">
      <div className="mb-3 flex items-center justify-between gap-3 text-[12px] text-stone-400">
        <span className="truncate font-mono">{f.path}</span>
        <span className="flex shrink-0 items-center gap-2">
          {when(f.updated_at)}
          {f.versions ? (
            history ? (
              <select value={pick} onChange={(e) => setPick(Number(e.target.value))} className="h-7 rounded-md bg-stone-100 px-2 text-[12px] text-stone-700">
                <option value={-1}>지금</option>
                {history.map((h, i) => (
                  <option key={i} value={i}>
                    {when(h.replaced_at)} 이전
                  </option>
                ))}
              </select>
            ) : (
              <button type="button" className="rounded-md bg-stone-100 px-2 py-1 text-stone-700 hover:bg-stone-200" onClick={() => void call<{ history: Row[] }>("watchFile", { path: f.path, world }).then((r) => setHistory(r.history))}>
                이전 판 {f.versions}
              </button>
            )
          ) : null}
        </span>
      </div>
      {f.path.endsWith(".md") ? <Md text={body} /> : <Plain text={body} />}
    </div>
  );
}

function FilePicker({ files, world }: { files: Row[]; world?: string }) {
  const [path, setPath] = useState(files[0]?.path ?? "");
  const f = files.find((x) => x.path === path) ?? files[0];
  if (!f) return <div className="py-10 text-center text-[13px] text-stone-400">없음</div>;
  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-1.5">
        {files.map((x) => (
          <button key={x.path} type="button" onClick={() => setPath(x.path)} className={cx("h-7 rounded-md px-2.5 text-[12.5px]", x.path === f.path ? "bg-stone-900 text-white" : "bg-white text-stone-600 ring-1 ring-stone-200")}>
            {x.path.split("/").slice(-2).join("/")}
          </button>
        ))}
      </div>
      <FileView f={f} world={world} />
    </div>
  );
}

// ── 화면 ───────────────────────────────────────────────────────────────────────

function Tabs<T extends string>({ value, items, onChange }: { value: T; items: [T, string, number?][]; onChange: (v: T) => void }) {
  return (
    <div className="mb-5 flex gap-5 border-b border-stone-200">
      {items.map(([k, label, n]) => (
        <button key={k} type="button" onClick={() => onChange(k)} className={cx("-mb-px border-b-2 pb-2.5 text-[14px] transition", value === k ? "border-stone-900 font-semibold text-stone-900" : "border-transparent text-stone-500 hover:text-stone-800")}>
          {label}
          {n !== undefined ? <span className="ml-1.5 text-[12px] tabular-nums text-stone-400">{n}</span> : null}
        </button>
      ))}
    </div>
  );
}

const FUNNEL = [0, 1, 2, 3, 4, 5, 6, 8];

// ── 지표: 건마다 연락·전달·판단이 맞았는지 ────────────────────────────────────────────
// 한 사람과 한 건의 사실을 모아 비율로 센다. 방향 맞추기로 보인 프로필은 회사에 전달한 것으로 세지 않는다.

type Metric = { key: string; label: string; n: number; d: number; tip: string; tracked?: boolean; target?: number; lowerBetter?: boolean };

function metrics(snap: Snap, searchIds: string[]): Metric[] {
  const pairs = snap.links.filter((l) => searchIds.includes(l.search_id));
  let delivered = 0, opened = 0, replied = 0, shown = 0, yes = 0, no = 0, met = 0, settled = 0, wanted = 0, wasted = 0;
  for (const link of pairs) {
    const desk = `people/${link.person_id}`;
    const msgs = snap.messages.filter((m) => m.desk === desk);
    const first = msgs.find((m) => m.dir === "out" && m.party === "person");
    const led = snap.ledger.filter((l) => l.search_id === link.search_id && (l.person_id === link.person_id || l.ref === desk));
    const has = (k: string) => led.some((l) => l.kind === k);
    if (first && went(first)) {
      delivered++;
      if (first.opened_at) opened++;
      if (msgs.some((m) => m.dir === "in" && m.party === "person" && m.ts >= first.ts)) replied++;
      if (has("recommendation") || snap.messages.some((m) => m.intro_for === desk && m.desk === `searches/${link.search_id}`)) shown++;
    }
    if (has("wants_to_meet")) yes++;
    if (has("passed")) no++;
    // 만남은 결과가 난 것(만났다, 무산)만 센다. 아직 잡혀 있는 만남은 실패가 아니다.
    if (has("wants_to_meet") && (has("met") || has("fell_through"))) {
      settled++;
      if (has("met")) met++;
    }
    if (link.consent || has("wants_in")) {
      wanted++;
      if (has("passed") || has("not_brought")) wasted++;
    }
  }
  return [
    { key: "open", label: "첫 메일 열람", n: opened, d: delivered, tip: "첫 메일이 나간 후보 중 메일을 연 사람. 메일 앱이 이미지를 미리 받거나 막으면 실제와 다르다", tracked: Boolean(snap.opensTracked) },
    { key: "reply", label: "응답", n: replied, d: delivered, tip: "첫 메일이 나간 후보 중 답한 사람" },
    { key: "shown", label: "회사에 전달", n: shown, d: delivered, tip: "첫 메일이 나간 후보 중 회사에 추천·소개한 사람(방향 맞추기 제외)" },
    { key: "accept", label: "회사 수락", n: yes, d: yes + no, tip: "회사가 답한 추천 중 만나겠다고 한 비율" },
    { key: "met", label: "실제 만남", n: met, d: settled, tip: "회사가 만나겠다고 한 사람 중 결과가 난 경우, 실제로 만난 비율. 기준 60% 이상", target: 60 },
    { key: "wasted", label: "후보 헛걸음", n: wasted, d: wanted, tip: "만나고 싶다고 한 후보 중 회사가 거절했거나 Harper가 잇지 않은 사람. 낮을수록 좋다", lowerBetter: true },
  ];
}

function MetricStrip({ list }: { list: Metric[] }) {
  return (
    <div className="grid grid-cols-3 gap-2 lg:grid-cols-6">
      {list.map((m) => {
        const pct = m.d && m.tracked !== false ? Math.round((m.n / m.d) * 100) : null;
        const bad = pct !== null && ((m.target !== undefined && pct < m.target) || (m.lowerBetter && pct > 0));
        return (
          <div key={m.key} title={m.tip} className={cx("rounded-xl px-3.5 py-3 ring-1", bad ? "bg-rose-50 ring-rose-200" : "bg-white ring-stone-200/80")}>
            <div className="text-[12px] font-medium text-stone-500">{m.label}</div>
            <div className={cx("mt-1 text-[26px] font-semibold tabular-nums leading-none tracking-[-0.02em]", pct === null ? "text-stone-300" : bad ? "text-rose-700" : "text-stone-900")}>
              {pct === null ? "—" : `${pct}%`}
            </div>
            <div className="mt-1.5 text-[11.5px] tabular-nums text-stone-400">
              {m.tracked === false ? "기록 없음" : `${m.n}/${m.d}`}
              {m.target !== undefined ? ` · 기준 ${m.target}%` : ""}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function SearchView({ id, ctx }: { id: string; ctx: Ctx }) {
  const { snap, model } = ctx;
  const [tab, setTab] = useState<"flow" | "people" | "scores" | "files">("flow");
  const s = snap.searches.find((x) => x.id === id);
  const desk = `searches/${id}`;
  const cands = useMemo(() => model.candidates(id), [model, id]);
  const evs = useMemo(() => {
    const desks = new Set([desk, ...snap.links.filter((l) => l.search_id === id).map((l) => `people/${l.person_id}`)]);
    return buildFlow(snap, model, desks, (l) => l.search_id === id);
  }, [snap, model, desk, id]);
  if (!s) return null;
  const deskFiles = snap.files.filter((f) => f.path.startsWith(`${desk}/`));
  const core = ["BRIEF.md", "CRITERIA.md", "PITCH.md", "STATUS.md"].map((n) => deskFiles.find((f) => f.path === `${desk}/${n}`)).filter(Boolean) as Row[];
  const wakeIds = new Set(snap.wakes.filter((w) => w.desk === desk).map((w) => w.id));
  const rest = deskFiles.filter((f) => !core.includes(f));
  const library = snap.files.filter((f) => f.path.startsWith("library/") && wakeIds.has(f.wake_id));
  return (
    <div>
      <header className="mb-6">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="text-[26px] font-semibold tracking-[-0.02em] text-stone-900">{s.company}</h1>
          {s.closed_at ? <Pill tone="work">닫음</Pill> : null}
          {s.suppressed_at ? <Pill tone="bad">수신거부</Pill> : null}
        </div>
        <div className="mt-1 text-[15px] text-stone-600">{model.role(id)}</div>
        <div className="mt-1 text-[12.5px] text-stone-400">
          {(s.contacts ?? []).map((c: Row) => c.name || c.email).join(", ")} · {s.origin === "request" ? "회사가 요청" : "Harper가 먼저"} · {when(s.created_at)}
        </div>
        <div className="mt-5">
          <MetricStrip list={metrics(snap, [id])} />
        </div>
        <div className="mt-2 flex overflow-hidden rounded-xl ring-1 ring-stone-200">
          {FUNNEL.map((i) => {
            const n = cands.filter((c) => c.stage >= i).length;
            const late = i >= 5;
            return (
              <div key={i} className={cx("min-w-0 flex-1 border-r border-stone-200 px-3 py-2.5 last:border-r-0", late && n ? "bg-emerald-50" : "bg-white")}>
                <div className={cx("text-[22px] font-semibold tabular-nums leading-none", late && n ? "text-emerald-700" : n ? "text-stone-900" : "text-stone-300")}>{n}</div>
                <div className="mt-1.5 truncate text-[11.5px] text-stone-500" title={STAGES[i]}>{STAGES[i]}</div>
              </div>
            );
          })}
        </div>
      </header>
      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          ["flow", "흐름", evs.length],
          ["people", "후보", cands.length],
          ["scores", "평가"],
          ["files", "기준·조사·자료", core.length + rest.length + library.length],
        ]}
      />
      {tab === "flow" ? <Flow evs={evs} ctx={ctx} showDesk /> : null}
      {tab === "people" ? (
        <div className="overflow-hidden rounded-xl bg-white ring-1 ring-stone-200/80">
          {cands.map((c) => (
            <div key={c.name} className={cx("grid grid-cols-[150px_130px_minmax(0,1fr)] items-start gap-4 border-b border-stone-100 px-4 py-3 text-[13px] last:border-b-0", c.stage >= 5 && !c.stop && "bg-emerald-50/60")}>
              <div>
                <PersonLink ctx={ctx} id={c.personId} name={c.name} />
                <div className="mt-0.5 text-[12px] text-stone-400">{when(c.savedAt)}</div>
              </div>
              <div className="space-y-1.5 pt-1">
                <StageBar stage={c.stage} stop={c.stop} />
                <div className={cx("text-[12px] font-medium", TONE[stageTone(c.stage, c.stop)].text)}>{c.stop ?? (c.stage >= 0 ? STAGES[c.stage] : "—")}</div>
              </div>
              <div className="line-clamp-3 leading-[1.6] text-stone-500">{firstLine(String(c.pool?.body ?? "").replace(/^#.*$/m, "").replace(/^Profile:.*$/m, "").replace(/^##.*$/gm, ""), 360)}</div>
            </div>
          ))}
          {!cands.length ? <div className="py-10 text-center text-[13px] text-stone-400">없음</div> : null}
        </div>
      ) : null}
      {tab === "scores" ? <ScoreTable id={id} ctx={ctx} /> : null}
      {tab === "files" ? <FilePicker files={[...core, ...rest, ...library]} world={ctx.world} /> : null}
    </div>
  );
}

// ── 평가: 기준마다 사람이 어디 서 있는지 ──────────────────────────────────────────────
// 숫자는 "얼마나 가졌는가"이지 좋고 나쁨이 아니다. 그래서 색은 한 가지로 진하기만 다르고, 합계도 순위도 없다.

const VERDICTS = ["wants_to_meet", "passed", "example_liked", "example_maybe", "example_not_it"];

function ScoreTable({ id, ctx }: { id: string; ctx: Ctx }) {
  const { snap, model, world } = ctx;
  const [placings, setPlacings] = useState<Placing[] | null>(null);
  const [error, setError] = useState("");
  const [focus, setFocus] = useState<string | null>(null);
  const [openRef, setOpenRef] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    call<{ placings: Placing[] }>("watchScores", { search: id, world })
      .then((r) => live && setPlacings(r.placings))
      .catch((e) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [id, world, snap]);
  const body = String(model.file.get(`searches/${id}/CRITERIA.md`)?.body ?? "");
  const criteria = useMemo(() => criteriaOf(criteriaIn(body), placings ?? []), [body, placings]);
  const rows = useMemo(() => {
    const said = snap.ledger.filter((l) => l.search_id === id && VERDICTS.includes(l.kind));
    const list = [...standing(placings ?? [])].map(([ref, p]) => ({ ref, ...p, verdict: said.filter((l) => l.ref === ref || l.name === p.name).at(-1) ?? null }));
    const at = (p: (typeof list)[number]) => (focus ? (p.on.has(focus) ? (p.on.get(focus)!.at(-1)!.score ?? 0) : -1) : p.verdict ? 1 : 0);
    return list.sort((a, b) => at(b) - at(a) || a.name.localeCompare(b.name, "ko"));
  }, [placings, snap.ledger, id, focus]);
  if (error) return <div className="rounded-lg bg-rose-50 px-3 py-2 text-[13px] text-rose-700">{error}</div>;
  if (!placings) return <LoaderCircle className="mx-auto my-10 h-5 w-5 animate-spin text-stone-400" />;
  if (!placings.length) return <div className="py-10 text-center text-[13px] text-stone-400">아직 평가한 사람이 없습니다</div>;
  const section = focus ? (body.split(/^## /m).find((s) => s.split("\n")[0].replace(/\s+/g, " ").trim() === focus) ?? null) : null;
  return (
    <div className="space-y-3">
      {focus ? (
        <div className="rounded-xl bg-white px-5 py-4 ring-1 ring-stone-200/80">
          {section ? <Md text={`## ${section}`} /> : <div className="text-[13px] text-stone-500">{focus}: 지금은 쓰지 않는 기준</div>}
        </div>
      ) : null}
      <div className="overflow-x-auto rounded-xl bg-white ring-1 ring-stone-200/80">
        <table className="w-full border-collapse text-[13px]">
          <thead>
            <tr className="border-b border-stone-200 align-bottom">
              <th className="sticky left-0 z-10 w-[190px] min-w-[150px] bg-white px-4 py-3 text-left text-[12px] font-medium text-stone-400">{rows.length}명</th>
              {criteria.map((c) => (
                <th key={c.name} className="min-w-[84px] px-1.5 py-3 text-center">
                  <button type="button" onClick={() => setFocus(focus === c.name ? null : c.name)} className={cx("text-[12px] leading-[1.35]", focus === c.name ? "font-semibold text-violet-700" : "font-medium text-stone-600 hover:text-stone-900", c.dropped && "text-stone-400 line-through")}>
                    {c.name}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <React.Fragment key={p.ref}>
                <tr onClick={() => setOpenRef(openRef === p.ref ? null : p.ref)} className="cursor-pointer border-b border-stone-100 hover:bg-stone-50">
                  <td className="sticky left-0 z-10 bg-white px-4 py-2">
                    <div className="font-medium text-stone-900">{p.name}</div>
                    {p.verdict ? <div className={cx("text-[11.5px] font-medium", TONE[LEDGER_TONE[p.verdict.kind]].text)}>{LEDGER[p.verdict.kind]}</div> : null}
                  </td>
                  {criteria.map((c) => {
                    const now = p.on.get(c.name)?.at(-1);
                    return (
                      <td key={c.name} className="px-1.5 py-2 text-center">
                        {now ? (
                          <span
                            title={now.reason}
                            className={cx("inline-grid h-7 w-9 place-items-center rounded-md tabular-nums", now.score === null ? "text-stone-400 ring-1 ring-inset ring-stone-200" : now.score >= 6 ? "text-white" : "text-violet-950")}
                            style={now.score === null ? undefined : { backgroundColor: `rgb(109 40 217 / ${0.06 + now.score * 0.085})` }}
                          >
                            {mark(now.score)}
                          </span>
                        ) : null}
                      </td>
                    );
                  })}
                </tr>
                {openRef === p.ref ? (
                  <tr className="border-b border-stone-200 bg-stone-50/70">
                    <td colSpan={criteria.length + 1} className="px-4 py-4">
                      {p.verdict ? <div className="mb-3 text-[13px] leading-[1.6] text-stone-700">회사: {p.verdict.body}</div> : null}
                      <div className="space-y-2.5">
                        {criteria.flatMap((c) => {
                          const list = p.on.get(c.name);
                          const now = list?.at(-1);
                          if (!list || !now) return [];
                          return (
                            <div key={c.name} className="grid grid-cols-[150px_24px_minmax(0,1fr)] gap-3 leading-[1.6]">
                              <div className="text-stone-500">{c.name}</div>
                              <div className="text-right font-semibold tabular-nums text-stone-900">{mark(now.score)}</div>
                              <div className="text-stone-700">
                                {now.reason}
                                <span className="ml-2 text-[12px] text-stone-400">
                                  {now.basis}, {when(now.at)}
                                  {list.length > 1 ? `, 전에는 ${list.slice(0, -1).map((r) => mark(r.score)).join(" → ")}` : ""}
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      <a href={/^https?:/.test(p.ref) ? p.ref : `https://${p.ref}`} target="_blank" rel="noreferrer" className="mt-3 inline-block text-[12px] text-stone-500 underline decoration-stone-300 underline-offset-2">
                        {p.ref}
                      </a>
                    </td>
                  </tr>
                ) : null}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function StageBar({ stage, stop }: { stage: number; stop: string | null }) {
  const tone = stageTone(stage, stop);
  return (
    <div className="flex items-center gap-[3px]" title={stage >= 0 ? STAGES[stage] : ""}>
      {STAGES.map((_, i) => (
        <span key={i} className={cx("h-1.5 w-2.5 rounded-full", i <= stage ? TONE[tone].dot : "bg-stone-200")} />
      ))}
    </div>
  );
}

function PersonView({ id, ctx }: { id: string; ctx: Ctx }) {
  const { snap, model } = ctx;
  const [tab, setTab] = useState<"flow" | "judge">("flow");
  const p = snap.people.find((x) => x.id === id);
  const desk = `people/${id}`;
  const evs = useMemo(() => buildFlow(snap, model, new Set([desk]), (l) => l.person_id === id || l.ref === desk), [snap, model, desk, id]);
  if (!p) return null;
  const links = snap.links.filter((l) => l.person_id === id);
  const { stage, stop } = model.stageOf(id, p.name);
  const files = [
    model.poolByName.get(p.name),
    ...["PERSON.md", "STATUS.md", "MATCHING.md"].map((n) => model.file.get(`${desk}/${n}`)),
    ...snap.files.filter((f) => f.path.endsWith(`/people/${id}/ask.md`)),
  ].filter(Boolean) as Row[];
  return (
    <div>
      <header className="mb-6">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h1 className="text-[26px] font-semibold tracking-[-0.02em] text-stone-900">{p.name}</h1>
          <Pill tone={stageTone(stage, stop)}>{stop ?? (stage >= 0 ? STAGES[stage] : "—")}</Pill>
          {p.suppressed_at ? <Pill tone="bad">수신거부</Pill> : null}
          {p.talent_id ? <Pill tone="work">Career 회원</Pill> : null}
        </div>
        <div className="mt-2">
          <StageBar stage={stage} stop={stop} />
        </div>
        <div className="mt-2 flex flex-wrap gap-x-3 text-[12.5px] text-stone-500">
          {(p.refs ?? []).map((r: string) => (
            <a key={r} href={r} target="_blank" rel="noreferrer" className="underline decoration-stone-300 underline-offset-2 hover:text-stone-800">
              {r.replace(/^https?:\/\/(www\.)?/, "")}
            </a>
          ))}
          {(p.emails ?? []).length ? <span>{p.emails.join(", ")}</span> : null}
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {links.map((l) => {
            const s = snap.searches.find((x) => x.id === l.search_id);
            return (
              <button key={l.search_id} type="button" onClick={() => ctx.open({ kind: "search", id: l.search_id })} className="h-7 rounded-full bg-white px-3 text-[12.5px] text-stone-700 ring-1 ring-stone-200 hover:ring-stone-400">
                {s?.company ?? l.search_id}
                {l.consent ? <span className="ml-1 text-emerald-700">· 동의</span> : null}
              </button>
            );
          })}
        </div>
      </header>
      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          ["flow", "흐름", evs.length],
          ["judge", "평가·부탁", files.length],
        ]}
      />
      {tab === "flow" ? <Flow evs={evs} ctx={ctx} /> : null}
      {tab === "judge" ? <FilePicker files={files} world={ctx.world} /> : null}
    </div>
  );
}

function AllView({ ctx }: { ctx: Ctx }) {
  const evs = useMemo(() => buildFlow(ctx.snap, ctx.model, null, () => true), [ctx.snap, ctx.model]);
  return (
    <div>
      <h1 className="mb-5 text-[26px] font-semibold tracking-[-0.02em] text-stone-900">전체 흐름</h1>
      <div className="mb-8">
        <MetricStrip list={metrics(ctx.snap, ctx.snap.searches.map((s) => s.id))} />
      </div>
      <Flow evs={evs} ctx={ctx} showDesk />
    </div>
  );
}

function FilesView({ ctx }: { ctx: Ctx }) {
  const [path, setPath] = useState<string>("");
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const tree = useMemo(() => {
    const groups = new Map<string, Row[]>();
    for (const f of ctx.snap.files) {
      const parts = f.path.split("/");
      const dir = parts.length > 2 ? parts.slice(0, 2).join("/") : parts[0];
      groups.set(dir, [...(groups.get(dir) ?? []), f]);
    }
    return [...groups.entries()];
  }, [ctx.snap.files]);
  const f = ctx.snap.files.find((x) => x.path === path);
  return (
    <div className="grid gap-5 xl:grid-cols-[280px_minmax(0,1fr)]">
      <div className="max-h-[calc(100vh-120px)] overflow-y-auto rounded-xl bg-white p-2 ring-1 ring-stone-200/80 xl:sticky xl:top-16">
        {tree.map(([dir, files]) => (
          <div key={dir}>
            <button type="button" onClick={() => setClosed({ ...closed, [dir]: !closed[dir] })} className="flex w-full items-center gap-1 rounded-md px-1.5 py-1 text-left text-[12.5px] font-medium text-stone-800 hover:bg-stone-50">
              <ChevronRight className={cx("h-3.5 w-3.5 text-stone-400 transition", !closed[dir] && "rotate-90")} />
              {dir.startsWith("searches/") || dir.startsWith("people/") ? ctx.model.deskName(dir) : dir}
              <span className="ml-auto text-[11.5px] tabular-nums text-stone-400">{files.length}</span>
            </button>
            {!closed[dir]
              ? files.map((x) => (
                  <button key={x.path} type="button" onClick={() => setPath(x.path)} className={cx("block w-full truncate rounded-md py-1 pl-7 pr-2 text-left text-[12.5px]", x.path === path ? "bg-stone-900 text-white" : "text-stone-500 hover:bg-stone-50 hover:text-stone-800")}>
                    {x.path.slice(dir.length + 1)}
                  </button>
                ))
              : null}
          </div>
        ))}
      </div>
      {f ? <FileView f={f} world={ctx.world} /> : <div />}
    </div>
  );
}

// ── 오른쪽 상세: 메시지 하나, 깨우기 하나 ─────────────────────────────────────────────

const QUIET_TOOLS = new Set(["Read", "Glob", "Grep", "LS"]);
const tail = (path: unknown, n = 3) => String(path ?? "").split("/").slice(-n).join("/");
type Item = { kind: "reads"; items: string[] } | { kind: "text"; text: string } | { kind: "tool"; st: Row; result: Row | null; sub: Row[] };

// 도구 호출과 그 결과를 한 줄로 묶는다. 파일 읽기는 이어지는 것끼리 이름만 한 줄로, 조사자가 한 일은 그 조사자 아래로 모은다.
function pairSteps(steps: Row[]): Item[] {
  const used = new Set<number>();
  const resultFor = (i: number) => {
    const st = steps[i];
    for (let j = i + 1; j < steps.length; j++)
      if (!used.has(j) && steps[j].type === "result" && steps[j].name === st.name && (steps[j].by ?? null) === (st.by ?? null)) {
        used.add(j);
        return steps[j];
      }
    return null;
  };
  const tools = steps.map((st, i) => ({ st, i, result: st.type === "tool" ? resultFor(i) : null }));
  const byAgent = new Map<string, Row[]>();
  for (const t of tools) if (t.st.by && t.st.type === "tool") byAgent.set(t.st.by, [...(byAgent.get(t.st.by) ?? []), { ...t.st, error: t.result?.error }]);
  const out: Item[] = [];
  for (const { st, result } of tools) {
    if (st.by) continue;
    if (st.type === "text") out.push({ kind: "text", text: String(st.text ?? "") });
    if (st.type !== "tool") continue;
    if (QUIET_TOOLS.has(String(st.name))) {
      const inp = st.input ?? {};
      const target = tail(inp.file_path ?? inp.path ?? inp.pattern, 2);
      const last = out[out.length - 1];
      if (last?.kind === "reads") last.items.push(target);
      else out.push({ kind: "reads", items: [target] });
      continue;
    }
    const sub = st.name === "Agent" || st.name === "Task" ? byAgent.get(String(st.input?.description ?? "")) ?? [] : [];
    out.push({ kind: "tool", st, result, sub });
  }
  return out;
}

const LOUD = new Set(["send", "introduce", "open_conversation", "ask_team", "record_outcome", "save_people", "score_people", "research", "tell"]);

function StepList({ steps }: { steps: Row[] }) {
  return (
    <div className="space-y-0.5">
      {pairSteps(steps).map((it, i) => {
        if (it.kind === "reads")
          return (
            <div key={i} className="truncate px-2 py-1 text-[12px] text-stone-400">
              읽음 {it.items.length} · {it.items.join(" · ")}
            </div>
          );
        if (it.kind === "text") return <div key={i} className="px-2 py-1 text-[12.5px] italic text-stone-500">{firstLine(it.text, 400)}</div>;
        const { st, result, sub } = it;
        const name = String(st.name ?? "").replace("mcp__harper__", "");
        const harper = String(st.name ?? "").startsWith("mcp__harper__");
        const bad = Boolean(result?.error);
        const subBad = sub.filter((x) => x.error).length;
        return (
          <details key={i} className={cx("group rounded-lg px-2 py-1.5 text-[12.5px]", bad ? "bg-rose-50" : harper && LOUD.has(name) ? "bg-blue-50/60" : sub.length ? "bg-violet-50/60" : "hover:bg-stone-50")}>
            <summary className="flex cursor-pointer list-none gap-2">
              <span className="w-[36px] shrink-0 tabular-nums text-stone-400">{st.at ? hm(st.at) : ""}</span>
              <span className={cx("shrink-0 font-semibold", bad ? "text-rose-700" : harper ? "text-stone-900" : "text-stone-600")}>{name}</span>
              <span className="min-w-0 flex-1 truncate text-stone-500">{stepLabel(st)}</span>
              {sub.length ? (
                <span className="shrink-0 text-violet-700">
                  단계 {sub.length}
                  {subBad ? <span className="text-rose-600"> · 실패 {subBad}</span> : null}
                </span>
              ) : null}
            </summary>
            <div className="mt-2 space-y-2 pl-[44px]">
              {sub.length ? (
                <ul className="max-h-[320px] space-y-0.5 overflow-y-auto rounded-md bg-white/70 p-2 text-[12px] leading-[1.5]">
                  {sub.map((x, j) => (
                    <li key={j} className={cx("flex gap-2", x.error ? "text-rose-700" : "text-stone-600")}>
                      <span className="w-[36px] shrink-0 tabular-nums text-stone-400">{x.at ? hm(x.at) : ""}</span>
                      <span className="shrink-0 font-medium">{x.name}</span>
                      <span className="min-w-0 break-all">{stepLabel(x)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <pre className="max-h-[320px] overflow-auto whitespace-pre-wrap break-words rounded-md bg-white/70 p-2 font-mono text-[11.5px] leading-[1.5] text-stone-700">{JSON.stringify(st.input ?? {}, null, 1)}</pre>
              )}
              {result?.text && sub.length ? (
                <div className="rounded-md bg-white p-2.5">
                  <div className="mb-1 text-[12px] font-semibold text-violet-700">보고</div>
                  <Clamp text={String(result.text)} />
                </div>
              ) : result?.text ? (
                <Plain text={String(result.text)} className={cx("rounded-md p-2 text-[12px]", bad ? "bg-white text-rose-800" : "bg-stone-50 text-stone-600")} />
              ) : null}
            </div>
          </details>
        );
      })}
    </div>
  );
}

function WakeDetail({ id, world, ctx }: { id: string; world?: string; ctx: Ctx }) {
  const [w, setW] = useState<Row | null>(null);
  const [showInput, setShowInput] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    setW(null);
    setError("");
    call<{ wake: Row }>("watchWake", { id, world })
      .then((r) => setW(r.wake))
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [id, world]);
  const summary = ctx.snap.wakes.find((x) => x.id === id);
  const sent = ctx.snap.messages.filter((m) => m.wake_id === id && m.dir === "out");
  const turn = summary ? classify(summary, sent, ctx.model) : null;
  const steps: Row[] = Array.isArray(w?.steps) ? w!.steps : [];
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {turn ? <Pill tone={turn.tone}>{turn.label}</Pill> : null}
        <span className="text-[15px] font-semibold">{summary ? ctx.model.deskName(summary.desk) : ""}</span>
        <span className="text-[12.5px] text-stone-400">
          {id} · {when(summary?.at)} · {summary?.ended ?? "진행 중"}
        </span>
      </div>
      {error ? <div className="rounded-lg bg-rose-50 px-3 py-2 text-[13px] text-rose-700">{error}</div> : null}
      {!w && !error ? <LoaderCircle className="h-4 w-4 animate-spin text-stone-400" /> : null}
      {w ? (
        <>
          <section>
            <H>깨운 것</H>
            <div className="space-y-1.5">
              {(w.events ?? []).map((e: Row, i: number) => (
                <div key={i} className="rounded-lg bg-stone-50 px-3 py-2.5">
                  <div className="mb-1 text-[12px] text-stone-400">
                    {EVENT_KIND[e.kind] ?? e.kind} · {ctx.model.named(e.from)}
                  </div>
                  <Clamp text={String(e.text ?? "")} />
                </div>
              ))}
            </div>
          </section>
          {sent.length ? (
            <section>
              <H>보낸 것</H>
              <div className="divide-y divide-stone-100 overflow-hidden rounded-lg ring-1 ring-stone-200">
                {sent.map((m) => (
                  <MessageCard key={m.id} m={m} ctx={ctx} />
                ))}
              </div>
            </section>
          ) : null}
          <section>
            <H>한 일</H>
            <StepList steps={steps} />
          </section>
          <section>
            <H>남긴 결론</H>
            <div className="rounded-lg bg-stone-50 px-3.5 py-3">
              <Md text={String(w.conclusion || "")} />
            </div>
          </section>
          <section>
            <button type="button" className="text-[12.5px] text-stone-500 underline underline-offset-2 hover:text-stone-800" onClick={() => setShowInput(!showInput)}>
              {showInput ? "읽은 입력 닫기" : "읽은 입력"}
            </button>
            {showInput ? <Plain text={String(w.prompt ?? "")} className="mt-2 text-[12.5px]" /> : null}
          </section>
        </>
      ) : null}
    </>
  );
}

const EVENT_KIND: Record<string, string> = { message: "메시지", note: "메모", timer: "예약", request: "회사 요청", document: "문서", call: "통화" };

// 깨운 글은 길 때가 많다(회사 요청, 공고 전문). 앞부분만 보이고 누르면 펼친다.
function Clamp({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 280 || text.split("\n").length > 5;
  return (
    <div>
      <Plain text={text} className={cx("text-[13px]", long && !open && "line-clamp-4")} />
      {long ? (
        <button type="button" onClick={() => setOpen(!open)} className="mt-1 text-[12px] text-stone-500 underline underline-offset-2 hover:text-stone-800">
          {open ? "접기" : "전체 보기"}
        </button>
      ) : null}
    </div>
  );
}

function H({ children }: { children: React.ReactNode }) {
  return <h3 className="mb-2 text-[12px] font-semibold text-stone-400">{children}</h3>;
}

function MessageDetail({ id, ctx }: { id: string; ctx: Ctx }) {
  const m = ctx.snap.messages.find((x) => x.id === id);
  if (!m) return null;
  const kind = ctx.model.kindOf.get(m.id) ?? "out";
  const led = ctx.model.ledgerByMsg.get(m.id);
  const bad = BAD_DELIVERY.has(m.delivery);
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Pill tone={bad ? "bad" : KIND[kind].tone}>{KIND[kind].label}</Pill>
        <span className="text-[15px] font-semibold">{m.dir === "in" ? `${m.who} → Harper` : `Harper → ${m.who}`}</span>
        {m.delivery && m.delivery !== "sent" && m.dir !== "in" ? <Pill tone={bad ? "bad" : "work"}>{DELIVERY[m.delivery] ?? m.delivery}</Pill> : null}
      </div>
      <div className="text-[12.5px] text-stone-400">
        {when(m.ts)} · {ctx.model.deskName(m.desk)}
        {m.to_emails?.length ? ` · ${m.to_emails.join(", ")}` : ""}
        {m.channel && m.channel !== "email" ? ` · ${m.channel}` : ""}
      </div>
      {m.delivery_detail ? <div className="rounded-lg bg-rose-50 px-3 py-2 text-[13px] text-rose-700">{m.delivery_detail}</div> : null}
      <article className="rounded-xl bg-white p-5 ring-1 ring-stone-200">
        {m.subject ? <div className="mb-3 text-[16px] font-semibold text-stone-900">{m.subject}</div> : null}
        <Plain text={m.body} />
      </article>
      {led ? (
        <div className={cx("rounded-lg px-3.5 py-2.5 text-[13px]", TONE[LEDGER_TONE[led.kind] ?? (led.kind === "calibration" ? "calib" : "shown")].soft)}>
          <span className="font-semibold">{LEDGER[led.kind] ?? led.kind}</span> · {led.name}
          {led.forecast ? <div className="mt-1 text-stone-600">예상: {led.forecast}</div> : null}
        </div>
      ) : null}
      {m.meta?.forTeam ? <div className="rounded-lg bg-amber-50 px-3.5 py-2.5 text-[13px] text-amber-900">팀 요약: {m.meta.forTeam}</div> : null}
      {m.released_by ? <div className="text-[12.5px] text-stone-400">내보낸 사람 {m.released_by}</div> : null}
      {m.wake_id ? (
        <button type="button" className="text-[13px] text-blue-700 underline decoration-blue-200 underline-offset-2" onClick={() => ctx.detail(`w:${m.wake_id}`)}>
          이 글을 쓴 깨우기 {m.wake_id}
        </button>
      ) : null}
    </>
  );
}

// ── 페이지 ─────────────────────────────────────────────────────────────────────

const viewKey = (v: View) => ("id" in v ? `${v.kind === "search" ? "s" : "p"}:${v.id}` : v.kind);
const parseView = (q: unknown): View | null => {
  const t = typeof q === "string" ? q : "";
  if (t.startsWith("s:")) return { kind: "search", id: t.slice(2) };
  if (t.startsWith("p:")) return { kind: "person", id: t.slice(2) };
  if (t === "all" || t === "files") return { kind: t };
  return null;
};

export default function HeadhunterWatchPage() {
  const router = useRouter();
  const world = typeof router.query.w === "string" && router.query.w ? router.query.w : undefined;
  const detail = typeof router.query.d === "string" ? router.query.d : null;
  const [snap, setSnap] = useState<Snap | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [needLogin, setNeedLogin] = useState(false);

  const setQuery = useCallback(
    (patch: Record<string, string | null>) => {
      const next: Record<string, string> = {};
      for (const [k, v] of Object.entries({ ...router.query, ...patch })) if (typeof v === "string" && v) next[k] = v;
      void router.replace({ pathname: router.pathname, query: next }, undefined, { shallow: true });
    },
    [router],
  );

  const load = useCallback(async () => {
    if (!router.isReady) return;
    setLoading(true);
    setError("");
    try {
      setSnap(await call<Snap>("watch", { world }));
      setNeedLogin(false);
    } catch (e) {
      const status = (e as { status?: number })?.status;
      if (status === 401 || status === 403) setNeedLogin(true);
      else setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [router.isReady, world]);

  useEffect(() => {
    void load();
  }, [load]);

  const model = useMemo(() => (snap ? buildModel(snap) : null), [snap]);
  const view: View = parseView(router.query.v) ?? (snap?.searches[0] ? { kind: "search", id: snap.searches[0].id } : { kind: "all" });
  const open = useCallback((v: View) => setQuery({ v: viewKey(v), d: null }), [setQuery]);
  const ctx: Ctx | null = snap && model ? { snap, model, world, open, detail: (d) => setQuery({ d }) } : null;
  const active = viewKey(view);

  useEffect(() => {
    if (!detail) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setQuery({ d: null });
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [detail, setQuery]);

  if (needLogin)
    return (
      <div className="grid min-h-screen place-items-center bg-[#F6F5F1]">
        <button
          type="button"
          className="h-11 rounded-full bg-stone-900 px-6 text-[14px] font-medium text-white"
          // 돌아올 주소에 쿼리를 붙이면 로그인 허용 주소와 맞지 않아 운영으로 넘어간다. 경로만 쓴다.
          onClick={() => void supabase.auth.signInWithOAuth({ provider: "google", options: { redirectTo: `${window.location.origin}${router.pathname}` } })}
        >
          Google로 로그인
        </button>
      </div>
    );

  const nav = (v: View, children: React.ReactNode, indent = false) => (
    <button
      key={viewKey(v)}
      type="button"
      onClick={() => open(v)}
      className={cx("block w-full rounded-lg px-2.5 py-1.5 text-left transition", indent && "pl-5", active === viewKey(v) ? "bg-stone-900 text-white" : "text-stone-700 hover:bg-white")}
    >
      {children}
    </button>
  );

  const linked = new Set(snap?.links.map((l) => l.person_id) ?? []);

  return (
    <div className="min-h-screen bg-[#F6F5F1] text-stone-900">
      <Head>
        <title>헤드헌터 점검</title>
      </Head>
      <header className="sticky top-0 z-30 flex h-12 items-center gap-3 border-b border-stone-200/80 bg-[#F6F5F1]/90 px-5 backdrop-blur">
        <span className="text-[14px] font-semibold tracking-[-0.01em]">헤드헌터 점검</span>
        {snap?.worlds.length ? (
          <select value={world ?? ""} onChange={(e) => setQuery({ w: e.target.value || null, v: null, d: null })} className="h-8 rounded-full bg-white px-3 text-[12.5px] ring-1 ring-stone-200">
            <option value="">실제 건</option>
            {snap.worlds.map((w) => (
              <option key={w.name} value={w.name}>
                {w.name}
              </option>
            ))}
          </select>
        ) : null}
        <div className="ml-auto flex items-center gap-1">
          <Link href="/ops/headhunter" className="whitespace-nowrap rounded-full px-3 py-1.5 text-[12.5px] text-stone-500 hover:bg-white hover:text-stone-900">
            팀 화면
          </Link>
          <button type="button" onClick={() => void load()} disabled={loading} className="grid h-8 w-8 place-items-center rounded-full text-stone-500 hover:bg-white hover:text-stone-900" aria-label="새로고침">
            <RefreshCw className={cx("h-4 w-4", loading && "animate-spin")} />
          </button>
        </div>
      </header>

      {error ? <div className="mx-5 mt-4 rounded-lg bg-rose-50 px-3 py-2 text-[13px] text-rose-700">{error}</div> : null}
      {!ctx ? (
        <div className="grid h-[60vh] place-items-center">
          <LoaderCircle className="h-5 w-5 animate-spin text-stone-400" />
        </div>
      ) : (
        <div className="mx-auto grid max-w-[1320px] gap-8 px-5 py-6 md:grid-cols-[220px_minmax(0,1fr)]">
          <aside className="space-y-5 text-[13px] md:sticky md:top-16 md:h-[calc(100vh-88px)] md:overflow-y-auto">
            <div>{nav({ kind: "all" }, <span className="flex justify-between">전체 흐름<span className="tabular-nums opacity-50">{ctx.snap.wakes.length + ctx.snap.messages.filter((m) => m.dir === "in").length}</span></span>)}</div>
            <div className="space-y-0.5">
              <div className="px-2.5 pb-1 text-[11.5px] font-semibold text-stone-400">회사·역할</div>
              {ctx.snap.searches.map((s) => {
                const cands = ctx.model.candidates(s.id);
                return (
                  <React.Fragment key={s.id}>
                    {nav(
                      { kind: "search", id: s.id },
                      <>
                        <div className="font-semibold">{s.company}</div>
                        <div className="truncate text-[11.5px] opacity-60">{ctx.model.role(s.id)}</div>
                        <div className="mt-1 text-[11.5px] tabular-nums opacity-70">
                          {cands.length} 살펴봄 · {cands.filter((c) => c.stage >= 2).length} 연락 · {cands.filter((c) => c.stage >= 5).length} 회사에
                        </div>
                      </>,
                    )}
                    {ctx.snap.links
                      .filter((l) => l.search_id === s.id)
                      .map((l) => ctx.snap.people.find((p) => p.id === l.person_id))
                      .filter(Boolean)
                      .map((p) => {
                        const st = ctx.model.stageOf(p!.id, p!.name, s.id);
                        return nav(
                          { kind: "person", id: p!.id },
                          <span className="flex items-center gap-2">
                            <span className={cx("h-1.5 w-1.5 shrink-0 rounded-full", TONE[stageTone(st.stage, st.stop)].dot)} />
                            <span className="truncate">{p!.name}</span>
                            <span className="ml-auto shrink-0 text-[11px] opacity-60">{st.stop ?? (st.stage >= 0 ? STAGES[st.stage] : "")}</span>
                          </span>,
                          true,
                        );
                      })}
                  </React.Fragment>
                );
              })}
              {!ctx.snap.searches.length ? <div className="px-2.5 text-stone-400">없음</div> : null}
            </div>
            {ctx.snap.people.some((p) => !linked.has(p.id)) ? (
              <div className="space-y-0.5">
                <div className="px-2.5 pb-1 text-[11.5px] font-semibold text-stone-400">건 없는 사람</div>
                {ctx.snap.people.filter((p) => !linked.has(p.id)).map((p) => nav({ kind: "person", id: p.id }, p.name))}
              </div>
            ) : null}
            <div className="border-t border-stone-200 pt-3">{nav({ kind: "files" }, <span className="flex justify-between">파일<span className="tabular-nums opacity-50">{ctx.snap.files.length}</span></span>)}</div>
          </aside>
          <main className="min-w-0 pb-24">
            {view.kind === "search" ? <SearchView key={view.id} id={view.id} ctx={ctx} /> : null}
            {view.kind === "person" ? <PersonView key={view.id} id={view.id} ctx={ctx} /> : null}
            {view.kind === "all" ? <AllView ctx={ctx} /> : null}
            {view.kind === "files" ? <FilesView ctx={ctx} /> : null}
          </main>
        </div>
      )}

      {ctx && detail ? (
        <>
          <div className="fixed inset-0 z-40 bg-stone-900/20" onClick={() => setQuery({ d: null })} />
          <div className="fixed inset-y-0 right-0 z-50 flex w-full max-w-[720px] flex-col bg-[#FBFAF7] shadow-2xl">
            <div className="flex justify-end px-3 pt-3">
              <button type="button" onClick={() => setQuery({ d: null })} className="grid h-8 w-8 place-items-center rounded-full text-stone-500 hover:bg-stone-100" aria-label="닫기">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 space-y-5 overflow-y-auto px-6 pb-10">
              {detail.startsWith("w:") ? <WakeDetail key={detail} id={detail.slice(2)} world={world} ctx={ctx} /> : null}
              {detail.startsWith("m:") ? <MessageDetail key={detail} id={detail.slice(2)} ctx={ctx} /> : null}
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}

import { useCallback, useEffect, useRef, useState } from "react";
import {
  listFromExtension, missesFromExtension, planManualSync, postsFromExtension, projectsToRead, readsFromExtension,
  type ManualUpdatePlan,
} from "@/lib/gtmPlays/linkedinBoard/manualUpdate";
import type { BoardDocument } from "@/lib/gtmPlays/linkedinBoard/types";
import { gtmCall } from "./api";
import { Button, Hint } from "./ui";

/** Message sources of the page ↔ extension (tools/linkedin-board-updater/content.js) talk. */
const FROM_PAGE = "harper-ops-linkedin-board";
const FROM_EXTENSION = "harper-linkedin-board-updater";
const INSTALL_GUIDE = "https://github.com/matchharper/harper_beta/tree/main/tools/linkedin-board-updater";
/**
 * The oldest extension this page works with. 1.1.1 reads the reports of projects that left the list, so they close on
 * the day LinkedIn closed them; an older one would close them on the day of the press.
 */
const MIN_EXTENSION = "1.1.1";

function olderThan(version: string | null, min: string) {
  if (!version) return true;
  const a = version.split(".").map(Number);
  const b = min.split(".").map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const x = a[i] || 0;
    const y = b[i] || 0;
    if (x !== y) return x < y;
  }
  return false;
}

const REASONS: Record<string, string> = {
  signin: "LinkedIn Recruiter에 로그인되어 있지 않아요. 이 Chrome에서 Recruiter에 로그인한 뒤 다시 눌러 주세요.",
  window: "LinkedIn 창이 닫혀 멈췄어요.",
  stopped: "중단했어요.",
  busy: "이 Chrome에서 이미 업데이트하고 있어요.",
  reload: "확장 프로그램이 새로 설치되거나 바뀌었어요. 이 페이지를 새로고침한 뒤 다시 눌러 주세요.",
  disconnected: "확장 프로그램과 연결이 끊겼어요. 이 페이지를 새로고침한 뒤 다시 눌러 주세요.",
};
const reasonText = (reason: unknown) => (typeof reason === "string" && REASONS[reason]) || "LinkedIn 리포트를 읽지 못했어요.";

const BUTTON_HINT = "이 Chrome에 로그인된 LinkedIn Recruiter에서 공고 목록과 열린 공고의 리포트를 읽어, 새로 올린 공고·닫힌 공고·칸 수·마감일, "
  + "링크드인 조회·지원 클릭한 횟수와 Harper 숫자를 바로 업데이트해요. 새 공고와 다시 올리거나 직함이 바뀐 공고는 공고 내용도 읽어요. "
  + "LinkedIn 창이 잠깐 열렸다가 닫히고, LinkedIn에서는 읽기만 해요. TL;DR은 정기 업데이트가 써요.";

type Extension = "checking" | "missing" | "ready";
type Run =
  | { kind: "idle" }
  | { kind: "reading"; done: number; total: number; name: string | null }
  | { kind: "saving"; done: number; total: number }
  | { kind: "done"; plan: ManualUpdatePlan; note: string | null }
  | { kind: "failed"; message: string };

function names(list: string[]) {
  return list.slice(0, 12).join(", ") + (list.length > 12 ? ` 외 ${list.length - 12}개` : "");
}

/**
 * 링크드인 공고 현황 · 업데이트 하기. The Chrome extension reads the reports in the presser's own Recruiter session;
 * this page saves them with its signed-in Ops session (the same sync the scheduled update sends).
 */
export function LinkedinBoardUpdate({ doc, writes, onSaved }: { doc: BoardDocument; writes: boolean; onSaved: () => void }) {
  const [extension, setExtension] = useState<Extension>("checking");
  const [version, setVersion] = useState<string | null>(null);
  const [run, setRun] = useState<Run>({ kind: "idle" });
  const [guideOpen, setGuideOpen] = useState(false);
  // The request in flight: its id, the board it was planned from, and when the read started.
  const request = useRef<{ id: string; doc: BoardDocument; observedAt: string } | null>(null);

  const save = useCallback(async (raw: Record<string, unknown>) => {
    const current = request.current;
    if (!current) return;
    const reads = readsFromExtension(raw.reads);
    const plan = planManualSync(
      current.doc, reads, missesFromExtension(raw.misses), current.observedAt, listFromExtension(raw.list), postsFromExtension(raw.posts),
    );
    const note = raw.stopped ? reasonText(raw.stopped) : null;
    if (!plan.calls.length) {
      request.current = null;
      setRun(note && !reads.length ? { kind: "failed", message: note } : { kind: "done", plan, note });
      return;
    }
    try {
      for (let i = 0; i < plan.calls.length; i += 1) {
        setRun({ kind: "saving", done: i, total: plan.calls.length });
        await gtmCall("linkedinBoard.sync", plan.calls[i]);
      }
      setRun({ kind: "done", plan, note });
    } catch (caught) {
      setRun({ kind: "failed", message: caught instanceof Error ? caught.message : "저장하지 못했어요." });
    } finally {
      request.current = null;
      onSaved();
    }
  }, [onSaved]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin) return;
      const data = event.data as Record<string, unknown> | null;
      if (!data || data.source !== FROM_EXTENSION) return;
      if (data.type === "ready") {
        setExtension("ready");
        setVersion(typeof data.version === "string" ? data.version : null);
        return;
      }
      if (!request.current || data.requestId !== request.current.id) return;
      if (data.type === "progress") {
        setRun({ kind: "reading", done: Number(data.done) || 0, total: Number(data.total) || 0, name: typeof data.name === "string" ? data.name : null });
      } else if (data.type === "result") {
        void save(data);
      } else if (data.type === "error") {
        request.current = null;
        setRun({ kind: "failed", message: reasonText(data.reason) });
      }
    };
    window.addEventListener("message", onMessage);
    window.postMessage({ source: FROM_PAGE, type: "ping" }, window.location.origin);
    const timer = window.setTimeout(() => setExtension((current) => (current === "checking" ? "missing" : current)), 1500);
    return () => {
      window.removeEventListener("message", onMessage);
      window.clearTimeout(timer);
    };
  }, [save]);

  const busy = run.kind === "reading" || run.kind === "saving";
  const outdated = extension === "ready" && olderThan(version, MIN_EXTENSION);
  const start = () => {
    if (extension !== "ready") {
      setGuideOpen(extension === "missing");
      window.postMessage({ source: FROM_PAGE, type: "ping" }, window.location.origin);
      return;
    }
    if (outdated) {
      setGuideOpen(true);
      setRun({ kind: "failed", message: `확장 프로그램이 ${version ?? "예전"} 버전이에요. ${MIN_EXTENSION}로 바꾼 뒤 다시 눌러 주세요.` });
      return;
    }
    const projects = projectsToRead(doc);
    if (!projects.length) {
      setRun({ kind: "failed", message: "열린 공고가 없어요." });
      return;
    }
    const id = typeof crypto.randomUUID === "function" ? crypto.randomUUID() : String(Date.now());
    request.current = { id, doc, observedAt: new Date().toISOString() };
    setGuideOpen(false);
    setRun({ kind: "reading", done: 0, total: projects.length, name: null });
    window.postMessage({ source: FROM_PAGE, type: "read", requestId: id, projects }, window.location.origin);
  };
  const stop = () => window.postMessage({ source: FROM_PAGE, type: "stop" }, window.location.origin);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          className="h-8 px-3 text-[13px]"
          onClick={start}
          disabled={!writes || busy}
          loading={busy}
          title={writes ? undefined : "이 서버에서는 저장할 수 없어요(쓰기 꺼짐). 운영 서버의 Ops에서 눌러 주세요."}
        >
          {run.kind === "reading" ? `읽는 중 ${Math.min(run.done + 1, run.total)}/${run.total}`
            : run.kind === "saving" ? "저장 중"
            : "업데이트 하기"}
        </Button>
        {run.kind === "reading" ? (
          <button type="button" onClick={stop} className="text-[12px] text-neutral-primary underline underline-offset-2">중단</button>
        ) : null}
        {busy ? null : <Hint label="업데이트 하기" text={BUTTON_HINT} />}
        <RunStatus run={run} />
      </div>
      {guideOpen && (extension !== "ready" || outdated) ? (
        <div className="rounded-md bg-bg-weak px-3 py-2.5 text-[12px] leading-relaxed text-neutral-primary">
          <p className="font-semibold">{outdated ? `이 Chrome의 확장 프로그램을 ${MIN_EXTENSION}로 바꿔 주세요` : "이 Chrome에 확장 프로그램을 한 번 설치해 주세요"}</p>
          <ol className="mt-1 list-decimal pl-4">
            <li>
              확장 폴더(<a href={INSTALL_GUIDE} target="_blank" rel="noreferrer" className="underline underline-offset-2">tools/linkedin-board-updater</a>)를 받아 압축을 풀어 둡니다.
            </li>
            <li>Chrome 주소창에 chrome://extensions 를 열고 오른쪽 위 ‘개발자 모드’를 켭니다.{outdated ? " ‘Harper 링크드인 공고 현황 업데이트’의 예전 것은 삭제합니다." : ""}</li>
            <li>‘압축해제된 확장 프로그램을 로드합니다’를 눌러 그 폴더를 고릅니다.</li>
            <li>이 페이지를 새로고침하고 다시 누릅니다. 이 Chrome에서 LinkedIn Recruiter에 로그인되어 있어야 해요.</li>
          </ol>
        </div>
      ) : null}
    </div>
  );
}

function RunStatus({ run }: { run: Run }) {
  if (run.kind === "failed") return <span role="alert" className="text-[12px] text-critical">{run.message}</span>;
  if (run.kind !== "done") return null;
  const { plan, note } = run;
  const later = [
    plan.reposted.length ? `다시 올린 공고(숫자는 업데이트함): ${names(plan.reposted)}` : "",
    plan.looksClosed.length ? `닫힌 것 같은 공고: ${names(plan.looksClosed)}` : "",
  ].filter(Boolean);
  const changes = [
    plan.added.length ? `새 공고 ${plan.added.length}개` : "",
    plan.closing.length ? `닫힌 공고 ${plan.closing.length}개` : "",
  ].filter(Boolean);
  return (
    <span className="text-[12px] text-neutral-primary tabular-nums">
      {plan.updated ? `공고 ${plan.updated}개 업데이트했어요` : "업데이트한 공고가 없어요"}
      {changes.length ? (
        <span title={[plan.added.length ? `새 공고: ${names(plan.added)}` : "", plan.closing.length ? `닫힌 공고: ${names(plan.closing)}` : ""].filter(Boolean).join("\n")}>
          {" "}· {changes.join(" · ")}
        </span>
      ) : null}
      {plan.missed.length ? (
        <span className="text-critical" title={plan.missed.map((miss) => `${miss.name}: ${miss.reason}`).join("\n")}>
          {" "}· 못 읽은 공고 {plan.missed.length}개
        </span>
      ) : null}
      {later.length ? (
        <span title={`공고 목록까지 읽는 업데이트가 반영해요.\n${later.join("\n")}`}> · 다음 업데이트에서 반영 {plan.reposted.length + plan.looksClosed.length}개</span>
      ) : null}
      {plan.listNote ? <span className="text-info"> · {plan.listNote}</span> : null}
      {note ? <span> · {note}</span> : null}
    </span>
  );
}

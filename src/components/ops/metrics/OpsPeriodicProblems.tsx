import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { LoaderCircle, RefreshCw } from "lucide-react";
import { cx } from "@/components/ops/theme";
import { MuteButton } from "@/components/ui/button";
import OpsMetricSnapshotStamp from "@/components/ops/metrics/OpsMetricSnapshotStamp";
import {
  CountryFilter,
  InfoHint,
  PeriodField,
  ToolbarField,
  type Period,
} from "@/components/ops/metrics/OpsPeriodicMailMetrics";
import { useOpsMetricSnapshotQuery } from "@/hooks/ops/useOpsMetricSnapshotQuery";
import { isInternalEmail } from "@/lib/internalAccess";
import {
  PERIODIC_PROBLEM_ACTIVE_DAYS,
  PERIODIC_PROBLEM_CASE_LIMIT,
  PERIODIC_PROBLEM_EARLY_DAYS,
  PERIODIC_PROBLEM_FIRST_WEEK_DAYS,
  PERIODIC_PROBLEM_LIKE_DAYS,
  PERIODIC_PROBLEM_STRONG_COUNT,
  PERIODIC_PROBLEM_STRONG_FIT,
  type PeriodicProblem,
  type PeriodicProblemCase,
  type PeriodicProblemKey,
  type PeriodicProblemsResponse,
} from "@/lib/ops/periodicProblems";
import { useAuthStore } from "@/store/useAuthStore";
import { useOpsInternalDataExclusionStore } from "@/store/useOpsInternalDataExclusionStore";

const DAY_MS = 24 * 60 * 60 * 1_000;
const KST_OFFSET_MS = 9 * 60 * 60 * 1_000;

/** 문제마다 이름과 무엇을 세는지 한 줄. 순서가 화면 순서다. */
const PROBLEMS: Array<{ detail: string; key: PeriodicProblemKey; label: string }> = [
  {
    detail: `가입 ${PERIODIC_PROBLEM_EARLY_DAYS}일 안 정기 실행이 fit ${PERIODIC_PROBLEM_STRONG_FIT} 이상 후보를 ${PERIODIC_PROBLEM_STRONG_COUNT}개 이상 받고도 메일 없이 끝남`,
    key: "strong_unsent",
    label: "좋은 후보를 두고 안 보냄",
  },
  {
    detail: `가입 ${PERIODIC_PROBLEM_FIRST_WEEK_DAYS}일 안(보통 3·6일째) 정기 실행이 메일 없이 끝남`,
    key: "first_week_unsent",
    label: "첫 주에 안 보냄",
  },
  {
    detail: `가입 ${PERIODIC_PROBLEM_EARLY_DAYS}일 안, 바로 앞 정기 실행도 메일 없이 끝났는데 이번에도 안 보냄`,
    key: "twice_unsent",
    label: "두 번 연속 안 보냄",
  },
  {
    detail: `실행 전 ${PERIODIC_PROBLEM_LIKE_DAYS}일 안에 추천에 좋아요를 누른 사람의 정기 실행이 메일 없이 끝남`,
    key: "unsent_after_like",
    label: "좋아요 뒤에 안 보냄",
  },
  {
    detail: "메일 없이 끝났는데 Harper가 남긴 마지막 글이 비어 있음",
    key: "no_reason",
    label: "이유를 남기지 않고 안 보냄",
  },
  {
    detail: "마지막 글에 메일 제목(Subject:)이나 메일 도구 호출을 글로 써 두고 끝났거나, 메일 보내기 도구가 실패함",
    key: "unsent_mail",
    label: "쓴 메일이 안 나감",
  },
  {
    detail: `Harper가 사람 요청 없이 정기 실행 간격을 늘렸는데, 그 사람이 ${PERIODIC_PROBLEM_ACTIVE_DAYS / 7}주 안에 가입했거나 채팅·답장·추천 반응·방문을 함`,
    key: "lengthened_active",
    label: "활동 중인데 주기를 늘림",
  },
];

const SECTION_DETAIL = `보통 문제로 보는 경우를 미리 정해 두고, 고른 기간에 몇 명에게 몇 번 있었는지 셉니다. 한 사람이 여러 번 해당하면 사람은 한 명, 횟수는 여러 번입니다. 기본 정기 실행(career_check_in)만 보고, 메일 수신을 끈 사람에게 안 보낸 실행은 세지 않습니다. 가입 고정 메일도 보낸 메일로 셉니다. 좋은 후보는 실행이 시작할 때 받은 '아직 추천하지 않은 후보' 목록을 평가·추천 기록에서 다시 만들어 보며, 마감 여부와 차단 회사는 지금 값으로 봐서 오래된 실행일수록 적게 잡힙니다. 국가 선택을 따르고, 팀·테스트 계정과 제외어에 걸린 이메일은 뺍니다. 카드를 누르면 최근 사례를 봅니다.`;

function formatCount(value: number) {
  return value.toLocaleString("ko-KR");
}

function kstLabel(iso: string) {
  const date = new Date(Date.parse(iso) + KST_OFFSET_MS);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getUTCMonth() + 1}/${date.getUTCDate()} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
}

function periodDays(from: string, to: string) {
  const days: string[] = [];
  for (let at = Date.parse(`${from}T00:00:00Z`); at <= Date.parse(`${to}T00:00:00Z`); at += DAY_MS)
    days.push(new Date(at).toISOString().slice(0, 10));
  return days;
}

type Totals = { count: number; daily: number[]; people: number };

function totalsOf(problem: PeriodicProblem | undefined, days: string[], excluded: ReadonlySet<string>): Totals {
  const index = new Map(days.map((day, i) => [day, i]));
  const daily = days.map(() => 0);
  let count = 0;
  let people = 0;
  for (const row of problem?.countries ?? [])
    if (!excluded.has(row.country)) {
      count += row.count;
      people += row.people;
    }
  for (const row of problem?.days ?? []) {
    const i = index.get(row.day);
    if (i !== undefined && !excluded.has(row.country)) daily[i] += row.count;
  }
  return { count, daily, people };
}

function DailyBars({ daily }: { daily: number[] }) {
  const max = Math.max(1, ...daily);
  return (
    <div aria-hidden className="mt-3 flex h-6 items-end gap-px">
      {daily.map((value, i) => (
        <div
          className={cx("min-w-px flex-1 rounded-[1px]", value ? "bg-critical/60" : "bg-neutral-1000-a05")}
          key={i}
          style={{ height: value ? `${Math.max(12, (value / max) * 100)}%` : "2px" }}
        />
      ))}
    </div>
  );
}

function CaseRow({ item, problemKey }: { item: PeriodicProblemCase; problemKey: PeriodicProblemKey }) {
  const [open, setOpen] = useState(false);
  const facts = [
    kstLabel(item.at),
    `가입 ${item.day}일째`,
    item.country,
    item.strongFits?.length ? `fit ${item.strongFits.map((fit) => Math.round(fit)).join(" · ")}` : "",
    problemKey === "lengthened_active" && item.fromDays !== undefined && item.toDays !== undefined
      ? `${item.fromDays}일 → ${item.toDays}일`
      : "",
  ].filter(Boolean);
  return (
    <li className="border-b border-neutral-1000-a05 py-2.5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        <span className="font-medium text-neutral-primary">{item.name || "이름 없음"}</span>
        <span className="tabular-nums text-neutral-soft">{facts.join(" · ")}</span>
        <Link
          className="ml-auto text-neutral-muted underline hover:text-neutral-primary"
          href={{ pathname: "/ops/career", query: { userId: item.userId } }}
        >
          사람 보기
        </Link>
      </div>
      {item.note ? (
        <button
          className={cx(
            "mt-1 block w-full whitespace-pre-wrap text-left text-[13px] leading-5 text-neutral-primary",
            !open && "line-clamp-3"
          )}
          onClick={() => setOpen((value) => !value)}
          type="button"
        >
          {item.note}
        </button>
      ) : (
        <p className="mt-1 text-[13px] text-neutral-muted">남긴 글 없음</p>
      )}
    </li>
  );
}

export default function OpsPeriodicProblems() {
  const [period, setPeriod] = useState<Period>({ days: 7 });
  const [excludedCountries, setExcludedCountries] = useState<ReadonlySet<string>>(() => new Set());
  const authLoading = useAuthStore((state) => state.loading);
  const userEmail = useAuthStore((state) => state.user?.email);
  const exclusionTerms = useOpsInternalDataExclusionStore((state) => state.emailExclusionTerms);
  const params = new URLSearchParams(
    "days" in period ? { days: String(period.days) } : { from: period.from, to: period.to }
  );
  for (const value of exclusionTerms) params.append("excludedEmail", value);
  const query = useOpsMetricSnapshotQuery<PeriodicProblemsResponse>({
    enabled: !authLoading && isInternalEmail(userEmail),
    params,
    path: "/api/internal/ops/metrics/periodic-problems",
    queryKey: ["ops-periodic-problems", "days" in period ? period.days : `${period.from}_${period.to}`, ...exclusionTerms],
  });
  const data = query.data;
  const [selected, setSelected] = useState<PeriodicProblemKey | null>(null);

  // 후보 목록을 한 번에 다 다시 만들지 못했으면, 저장된 몫을 보여 준 채 저장된 집계 하나에 한 번씩 이어서 만들게 한다.
  const pending = data?.rebuildPending ?? 0;
  const busy = query.isFetching || Boolean(data?.snapshot.refreshing);
  const computedAt = data?.snapshot.computedAt;
  const failed = Boolean(data?.snapshot.refreshError);
  const refreshRef = useRef(query.refresh);
  useEffect(() => {
    refreshRef.current = query.refresh;
  });
  const continuedFor = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (pending === 0 || busy || failed || continuedFor.current === computedAt) return;
    continuedFor.current = computedAt;
    void refreshRef.current();
  }, [pending, busy, failed, computedAt]);

  const days = useMemo(() => (data ? periodDays(data.filters.from, data.filters.to) : []), [data]);
  const cards = useMemo(
    () =>
      PROBLEMS.map((problem) => {
        const found = data?.problems.find((item) => item.key === problem.key);
        return { ...problem, found, totals: totalsOf(found, days, excludedCountries) };
      }),
    [data, days, excludedCountries]
  );
  const countries = useMemo(() => {
    const counts = new Map<string, number>();
    for (const problem of data?.problems ?? [])
      for (const row of problem.countries) counts.set(row.country, (counts.get(row.country) ?? 0) + row.count);
    return Array.from(counts, ([country, count]) => ({ count, country, label: `${formatCount(count)}번` }))
      .sort((a, b) => b.count - a.count);
  }, [data]);
  const open = cards.find((card) => card.key === selected);
  const openCases = (open?.found?.cases ?? []).filter((item) => !excludedCountries.has(item.country));

  return (
    <section aria-label="문제 상황" className="pb-6 pt-2">
      <div className="flex flex-col gap-4 pb-4 xl:flex-row xl:items-end xl:justify-between">
        <h2 className="flex items-center gap-1 font-hedvig text-[1.5rem] leading-none tracking-[-0.04em] text-neutral-primary">
          문제 상황
          <InfoHint label="문제 상황" text={SECTION_DETAIL} />
        </h2>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <ToolbarField label="국가">
            <CountryFilter countries={countries} excluded={excludedCountries} onChange={setExcludedCountries} />
          </ToolbarField>
          <PeriodField onChange={setPeriod} period={period} />
          <div className="flex items-center gap-1">
            <OpsMetricSnapshotStamp snapshots={[data?.snapshot]} />
            <MuteButton
              aria-label="문제 상황 다시 집계"
              disabled={busy}
              onClick={() => void query.refresh()}
              variant="transparent"
            >
              <RefreshCw className={cx("h-4 w-4", busy && "animate-spin")} />
            </MuteButton>
          </div>
        </div>
      </div>
      {!data ? (
        <div className="flex min-h-32 items-center justify-center gap-2 border-t border-neutral-1000-a05 text-sm text-neutral-muted">
          {query.error instanceof Error ? (
            <span className="text-critical">{query.error.message}</span>
          ) : (
            <>
              <LoaderCircle className="h-4 w-4 animate-spin" />
              문제 상황을 세는 중입니다. 처음에는 몇 분 걸립니다.
            </>
          )}
        </div>
      ) : (
        <>
          <div className="grid gap-2 border-t border-neutral-1000-a05 pt-4 sm:grid-cols-2 xl:grid-cols-4">
            {cards.map((card) => (
              <button
                aria-pressed={selected === card.key}
                className={cx(
                  "flex flex-col rounded-lg border p-3 text-left transition-colors",
                  selected === card.key
                    ? "border-neutral-1000-a20 bg-neutral-1000-a05"
                    : "border-neutral-1000-a10 hover:bg-neutral-1000-a03"
                )}
                key={card.key}
                onClick={() => setSelected((value) => (value === card.key ? null : card.key))}
                type="button"
              >
                <span className="text-sm font-medium text-neutral-primary">{card.label}</span>
                <span className="mt-1 text-[11px] leading-4 text-neutral-muted">{card.detail}</span>
                <span className="mt-auto flex items-baseline gap-1.5 pt-3 tabular-nums">
                  <span className="text-xl font-medium text-neutral-primary">{formatCount(card.totals.people)}명</span>
                  <span className="text-xs text-neutral-soft">{formatCount(card.totals.count)}번</span>
                </span>
                {card.key === "strong_unsent" && pending > 0 ? (
                  <span className="mt-1 flex items-center gap-1 text-[11px] text-neutral-muted">
                    <LoaderCircle className="h-3 w-3 animate-spin" />
                    {formatCount(pending)}번은 후보를 다시 만드는 중
                  </span>
                ) : null}
                <DailyBars daily={card.totals.daily} />
              </button>
            ))}
          </div>
          {open ? (
            <div className="mt-4">
              <div className="flex items-baseline gap-2">
                <span className="text-sm font-medium text-neutral-primary">{open.label}</span>
                <span className="text-xs text-neutral-muted">
                  {open.totals.count > openCases.length
                    ? `최근 ${Math.min(PERIODIC_PROBLEM_CASE_LIMIT, openCases.length)}번`
                    : `${formatCount(openCases.length)}번`}
                </span>
              </div>
              {openCases.length ? (
                <ul className="mt-1">
                  {openCases.map((item) => (
                    <CaseRow item={item} key={`${item.runId ?? ""}:${item.at}`} problemKey={open.key} />
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-sm text-neutral-muted">이 기간에는 없습니다.</p>
              )}
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}

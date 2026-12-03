import Head from "next/head";
import { useEffect, useRef, useState } from "react";
import OpsShell from "@/components/ops/OpsShell";
import { cx, opsTheme } from "@/components/ops/theme";
import { useCanFetchInternal } from "@/components/ops/debugging/shared";
import { MuteButton } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { fetchWithInternalAuth } from "@/lib/internalApiClient";
import type {
  FitOption,
  FitSearchResult,
} from "@/lib/ops/externalFitPlayground";
import type { SearchOpportunitiesDebugResponse } from "@/lib/ops/searchOpportunitiesDebug";

const endpoint = "/api/internal/debug/external-search";
const lines = (value: string) => [
  ...new Set(
    value
      .split(/\r?\n/)
      .map((v) => v.trim())
      .filter(Boolean)
  ),
];
const score = (value: number | null) =>
  value === null ? "—" : value.toFixed(1);

// search_opportunities의 인자 (harper/tools/opportunities.ts). goal은 없음: 이 페이지는 검색을 저장하지 않는다.
const listFields = [
  { key: "titles", label: "titles · 공고 제목", rows: 3, placeholder: "Backend Engineer" },
  { key: "keywords", label: "keywords · 줄마다 하나, 같은 뜻은 |로", rows: 3, placeholder: "kubernetes|k8s" },
  { key: "countries", label: "countries · ISO 코드", rows: 2, placeholder: "KR" },
  { key: "at", label: "at · 이 회사들의 공고만", rows: 2, placeholder: "" },
  { key: "like", label: "like · 비슷한 회사", rows: 3, placeholder: "" },
  { key: "named", label: "named · 이름·홈페이지·LinkedIn", rows: 3, placeholder: "" },
] as const;
type ListKey = (typeof listFields)[number]["key"];

export default function ExternalSearchPage() {
  const canFetch = useCanFetchInternal();
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<FitOption[]>([]);
  const [selected, setSelected] = useState<FitOption | null>(null);
  const [loading, setLoading] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [values, setValues] = useState<Record<ListKey, string>>({
    titles: "", keywords: "", countries: "", at: "", like: "", named: "",
  });
  const [about, setAbout] = useState("");
  const [limit, setLimit] = useState("");
  const [result, setResult] = useState<SearchOpportunitiesDebugResponse | null>(null);
  const [error, setError] = useState("");
  const [running, setRunning] = useState(false);
  const inFlight = useRef<AbortController | null>(null);

  useEffect(() => () => inFlight.current?.abort(), []);
  useEffect(() => {
    if (!canFetch) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setLoading(true);
      setSearchError("");
      void fetchWithInternalAuth<FitSearchResult>(
        `${endpoint}?${new URLSearchParams({ q: query })}`,
        { signal: controller.signal }
      )
        .then((data) => {
          if (!controller.signal.aborted) setOptions(data.items);
        })
        .catch((cause) => {
          if (!controller.signal.aborted) {
            setOptions([]);
            setSearchError(
              cause instanceof Error ? cause.message : "사용자를 찾지 못했습니다."
            );
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [canFetch, query]);

  const args = {
    ...Object.fromEntries(
      listFields.flatMap(({ key }) =>
        lines(values[key]).length ? [[key, lines(values[key])]] : []
      )
    ),
    ...(about.trim() ? { about: about.trim() } : {}),
    ...(limit && Number.isInteger(Number(limit)) ? { limit: Number(limit) } : {}),
  };
  const hasTarget = Boolean(
    values.titles.trim() || about.trim() || values.like.trim() || values.named.trim()
  );

  async function run() {
    if (!canFetch || !selected || !hasTarget || inFlight.current) return;
    const controller = new AbortController();
    inFlight.current = controller;
    setRunning(true);
    setError("");
    try {
      const data = await fetchWithInternalAuth<SearchOpportunitiesDebugResponse>(
        endpoint,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ talentId: selected.id, ...args }),
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(300_000),
          ]),
        }
      );
      if (!controller.signal.aborted) setResult(data);
    } catch (cause) {
      if (!controller.signal.aborted)
        setError(cause instanceof Error ? cause.message : "검색하지 못했습니다.");
    } finally {
      if (!controller.signal.aborted) setRunning(false);
      inFlight.current = null;
    }
  }

  const phaseMs = (result?.metrics?.phaseMs ?? null) as Record<string, number> | null;
  const recommended = result?.rows.filter((row) => row.recommended).length ?? 0;

  return (
    <OpsShell title="사용자별 외부 검색">
      <Head>
        <title>사용자별 외부 검색 · Harper Ops</title>
      </Head>
      <div className="mx-auto max-w-7xl space-y-5 px-4 py-6 text-neutral-primary">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold">사용자별 외부 검색</h1>
          <p className="text-sm text-neutral-muted">
            Career agent의 search_opportunities를 선택한 사용자로 실행합니다.
            검색·평가·agent가 받는 글이 실제와 같고, 검색은 사용자 계정에
            저장하지 않습니다. 평가는 실제로 저장되고 같은 입력이면 재사용됩니다.
          </p>
        </div>
        <div className="w-full max-w-lg space-y-2">
          <label htmlFor="search-talent" className="text-sm font-medium">
            사용자
          </label>
          <Combobox<FitOption>
            items={options}
            value={selected}
            filter={null}
            itemToStringLabel={(item) => item.title}
            itemToStringValue={(item) => item.id}
            isItemEqualToValue={(a, b) => a.id === b.id}
            onInputValueChange={(value, details) => {
              if (
                details.reason === "input-change" ||
                details.reason === "input-clear"
              ) {
                setQuery(value);
                setOptions([]);
                setLoading(true);
              }
            }}
            onValueChange={(value) => {
              setSelected(value);
              setResult(null);
              setError("");
            }}
            disabled={running || !canFetch}
          >
            <ComboboxInput
              id="search-talent"
              maxLength={120}
              placeholder="이름 · 이메일 검색"
              showClear={Boolean(selected)}
              disabled={running || !canFetch}
            />
            <ComboboxContent>
              <ComboboxEmpty>{loading ? "검색 중" : "0명"}</ComboboxEmpty>
              <ComboboxList>
                {(item: FitOption) => (
                  <ComboboxItem key={item.id} value={item}>
                    <span className="block">{item.title}</span>
                    <span className="block truncate text-xs text-neutral-muted">
                      {item.subtitle}
                    </span>
                  </ComboboxItem>
                )}
              </ComboboxList>
            </ComboboxContent>
          </Combobox>
          {searchError && (
            <p role="alert" className="text-sm text-critical">
              {searchError}
            </p>
          )}
        </div>
        <form
          className="grid gap-3 md:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            void run();
          }}
        >
          {listFields.map((field) => (
            <label key={field.key} className="grid gap-2 text-sm">
              {field.label}
              <Textarea
                rows={field.rows}
                value={values[field.key]}
                placeholder={field.placeholder}
                disabled={running}
                onChange={(e) =>
                  setValues((previous) => ({
                    ...previous,
                    [field.key]: e.target.value,
                  }))
                }
              />
            </label>
          ))}
          <label className="grid gap-2 text-sm">
            about · 하는 일이나 팀
            <Input
              value={about}
              disabled={running}
              onChange={(e) => setAbout(e.target.value)}
            />
          </label>
          <div className="flex items-end gap-3">
            <label className="grid w-32 gap-2 text-sm">
              limit
              <Input
                type="number"
                min={1}
                max={1200}
                value={limit}
                placeholder="300 / 150"
                disabled={running}
                onChange={(e) => setLimit(e.target.value)}
              />
            </label>
            <MuteButton
              type="submit"
              variant="primary"
              disabled={!canFetch || !selected || !hasTarget || running}
            >
              {running ? "검색 중" : "search_opportunities 실행"}
            </MuteButton>
          </div>
        </form>
        {error && (
          <p role="alert" className="text-sm text-critical">
            {error}
          </p>
        )}
        {result && (
          <>
            <section className={cx(opsTheme.panel, "overflow-hidden")}>
              <div role="status" className="flex flex-wrap gap-3 px-4 py-3 text-sm">
                <strong>{result.rows.length}개</strong>
                {recommended ? <span>이미 추천 {recommended}</span> : null}
                <span>status {result.status}</span>
                <span className="tabular-nums">
                  {(result.durationMs / 1000).toFixed(1)}초
                </span>
                {phaseMs &&
                  Object.entries(phaseMs).map(([phase, ms]) => (
                    <span key={phase} className="tabular-nums text-neutral-muted">
                      {phase} {(ms / 1000).toFixed(1)}초
                    </span>
                  ))}
                {typeof result.metrics?.reused === "number" && (
                  <span className="text-neutral-muted">
                    재사용 평가 {result.metrics.reused}
                  </span>
                )}
                <span className="font-mono text-xs">run {result.runId ?? "—"}</span>
              </div>
              <Table aria-label="평가한 기회">
                <TableHeader>
                  <TableRow>
                    <TableHead>#</TableHead>
                    <TableHead>종류</TableHead>
                    <TableHead>회사</TableHead>
                    <TableHead>역할</TableHead>
                    <TableHead>최종 점수</TableHead>
                    <TableHead>mutualFit</TableHead>
                    <TableHead>candidateInterest</TableHead>
                    <TableHead>companyInterest</TableHead>
                    <TableHead>constraintPass</TableHead>
                    <TableHead>ID</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {result.rows.map((row, index) => (
                    <TableRow key={`${row.kind}:${row.id}`}>
                      <TableCell className="tabular-nums">{index + 1}</TableCell>
                      <TableCell>{row.kind === "role" ? "공고" : "회사"}</TableCell>
                      <TableCell className="min-w-32 font-medium">
                        {row.homepage && /^https?:\/\//i.test(row.homepage) ? (
                          <a
                            href={row.homepage}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-link hover:underline"
                          >
                            {row.company}
                          </a>
                        ) : (
                          row.company
                        )}
                        {row.recommended ? (
                          <span className="ml-1.5 text-xs font-normal text-neutral-muted">
                            이미 추천
                          </span>
                        ) : null}
                      </TableCell>
                      <TableCell className="min-w-40">{row.title ?? "—"}</TableCell>
                      <TableCell className="font-semibold tabular-nums">
                        {score(row.rankScore)}
                      </TableCell>
                      <TableCell className="tabular-nums">{score(row.mutualFit)}</TableCell>
                      <TableCell className="tabular-nums">{score(row.candidateInterest)}</TableCell>
                      <TableCell className="tabular-nums">{score(row.companyInterest)}</TableCell>
                      <TableCell className="tabular-nums">{score(row.constraintPass)}</TableCell>
                      <TableCell className="font-mono text-xs">{row.id}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </section>
            <section className={cx(opsTheme.panel, "p-4")}>
              <h2 className="text-sm font-semibold">LLM 전달 원문</h2>
              <pre className="mt-3 max-h-[480px] overflow-auto whitespace-pre-wrap break-words font-mono text-xs leading-5">
                {result.modelOutput}
              </pre>
            </section>
          </>
        )}
      </div>
    </OpsShell>
  );
}

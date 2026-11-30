import { useRef, useState } from "react";
import { LoaderCircle, Play, Search } from "lucide-react";
import {
  DebuggingPageShell,
  useCanFetchInternal,
} from "@/components/ops/debugging/shared";
import { opsTheme } from "@/components/ops/theme";
import { MuteButton } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { CompanyFitResults } from "@/components/ops/debugging/CompanyFitResults";
import { fetchWithInternalAuth } from "@/lib/internalApiClient";
import type { FitOption, FitSearchResult } from "@/lib/ops/externalFitPlayground";
import type { CompanyFitDebugResponse } from "@/lib/ops/companyFitDebug";

export default function OpsCompanyFitPage() {
  const canFetch = useCanFetchInternal();
  const [talentQuery, setTalentQuery] = useState("");
  const [talents, setTalents] = useState<FitOption[]>([]);
  const [talent, setTalent] = useState<FitOption | null>(null);
  const [namesText, setNamesText] = useState("");
  const names = namesText.split(/\r?\n/).map((v) => v.trim()).filter(Boolean);
  const [result, setResult] = useState<CompanyFitDebugResponse | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const running = useRef(false);

  async function findTalents() {
    if (!canFetch) return;
    setError("");
    const query = talentQuery.trim();
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(query)) {
      const direct = { id: query, title: query, subtitle: "" };
      setTalents([direct]);
      setTalent(direct);
      return;
    }
    try {
      const found = await fetchWithInternalAuth<FitSearchResult>(
        `/api/internal/debug/external-fit?${new URLSearchParams({ kind: "talents", q: query, offset: "0" })}`
      );
      setTalents(found.items);
      if (!found.items.length) setError("일치하는 후보자가 없습니다.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "후보자 검색에 실패했습니다.");
    }
  }

  async function run() {
    if (!canFetch || !talent || !names.length || running.current) return;
    running.current = true;
    setLoading(true);
    setError("");
    try {
      setResult(
        await fetchWithInternalAuth<CompanyFitDebugResponse>("/api/internal/debug/company-fit", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ talentId: talent.id, named: names, limit: names.length }),
        })
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "회사 평가에 실패했습니다.");
    } finally {
      running.current = false;
      setLoading(false);
    }
  }

  return (
    <DebuggingPageShell
      tab="companyFit"
      showContextLabel={false}
      showDescription={false}
      filters={
        <div className="mt-4 grid gap-3">
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              void findTalents();
            }}
          >
            <label className="grid min-w-60 flex-1 gap-1.5 text-sm">
              후보자 (이름 · 이메일 · ID)
              <Input value={talentQuery} onChange={(e) => setTalentQuery(e.target.value)} />
            </label>
            <MuteButton type="submit" disabled={!canFetch}>
              <Search aria-hidden className="h-4 w-4" />
              찾기
            </MuteButton>
          </form>
          {talents.length ? (
            <div className="flex flex-wrap gap-2">
              {talents.map((item) => (
                <MuteButton
                  key={item.id}
                  size="sm"
                  variant={talent?.id === item.id ? "dark" : "transparent"}
                  onClick={() => setTalent(item)}
                >
                  {item.title}
                  <span className="text-neutral-muted">{item.subtitle}</span>
                </MuteButton>
              ))}
            </div>
          ) : null}
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              void run();
            }}
          >
            <label className="grid min-w-60 flex-1 gap-1.5 text-sm">
              회사 이름 (한 줄에 하나, search_opportunities의 named)
              <Textarea value={namesText} onChange={(e) => setNamesText(e.target.value)} rows={4} />
            </label>
            <MuteButton type="submit" variant="dark" disabled={!canFetch || loading || !talent || !names.length}>
              {loading ? <LoaderCircle aria-hidden className="h-4 w-4 animate-spin" /> : <Play aria-hidden className="h-4 w-4" />}
              {loading ? "평가 중…" : talent ? `${talent.title}로 평가` : "후보자를 고르세요"}
            </MuteButton>
          </form>
          {error ? <div role="alert" className={opsTheme.errorNotice}>{error}</div> : null}
        </div>
      }
    >
      {result ? <CompanyFitResults result={result} /> : null}
    </DebuggingPageShell>
  );
}

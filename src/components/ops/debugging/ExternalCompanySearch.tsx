import { useEffect, useRef, useState } from "react";
import { CompanyFitResults } from "@/components/ops/debugging/CompanyFitResults";
import { MuteButton } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TabBoxes } from "@/components/ui/tab-boxes";
import { Textarea } from "@/components/ui/textarea";
import { fetchWithInternalAuth } from "@/lib/internalApiClient";
import type { CompanyFitDebugResponse } from "@/lib/ops/companyFitDebug";

const lines = (value: string) => [
  ...new Set(
    value
      .split(/\r?\n/)
      .map((v) => v.trim())
      .filter(Boolean)
  ),
];
// search_opportunities companies.size
const companySizes = ["1-50", "51-1000", "1001+"] as const;
type Size = (typeof companySizes)[number] | "any";

/** search_opportunities with `companies` and `named`, run as the selected user. */
export function ExternalCompanySearch({
  talentId,
  canFetch,
}: {
  talentId: string | null;
  canFetch: boolean;
}) {
  const [about, setAbout] = useState("");
  const [like, setLike] = useState("");
  const [places, setPlaces] = useState("");
  const [named, setNamed] = useState("");
  const [size, setSize] = useState<Size>("any");
  const [evaluationLimit, setEvaluationLimit] = useState("");
  const [result, setResult] = useState<CompanyFitDebugResponse | null>(null);
  const [error, setError] = useState("");
  const [running, setRunning] = useState(false);
  const inFlight = useRef<AbortController | null>(null);
  useEffect(() => () => inFlight.current?.abort(), []);

  const companies = {
    ...(about.trim() ? { about: about.trim() } : {}),
    ...(lines(like).length ? { like: lines(like) } : {}),
    ...(size !== "any" ? { size } : {}),
    ...(lines(places).length ? { places: lines(places) } : {}),
  };
  const hasTarget = Boolean(
    companies.about || companies.like || lines(named).length
  );

  async function run() {
    if (!canFetch || !talentId || !hasTarget || inFlight.current) return;
    const controller = new AbortController();
    inFlight.current = controller;
    setRunning(true);
    setError("");
    try {
      const limit = Number(evaluationLimit);
      const data = await fetchWithInternalAuth<CompanyFitDebugResponse>(
        "/api/internal/debug/company-fit",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            talentId,
            ...(Object.keys(companies).length ? { companies } : {}),
            ...(lines(named).length ? { named: lines(named) } : {}),
            ...(evaluationLimit && Number.isInteger(limit)
              ? { evaluationLimit: limit }
              : {}),
          }),
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(300_000),
          ]),
        }
      );
      if (!controller.signal.aborted) setResult(data);
    } catch (cause) {
      if (!controller.signal.aborted)
        setError(
          cause instanceof Error ? cause.message : "회사를 검색하지 못했습니다."
        );
    } finally {
      if (!controller.signal.aborted) setRunning(false);
      inFlight.current = null;
    }
  }

  return (
    <div className="space-y-5">
      <form
        className="grid gap-3 md:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault();
          void run();
        }}
      >
        <label className="grid gap-2 text-sm md:col-span-2">
          about · 하는 일이나 팀
          <Input
            value={about}
            disabled={running}
            onChange={(e) => setAbout(e.target.value)}
          />
        </label>
        <label className="grid gap-2 text-sm">
          like · 비슷한 회사 (줄마다 하나)
          <Textarea
            rows={3}
            value={like}
            disabled={running}
            onChange={(e) => setLike(e.target.value)}
          />
        </label>
        <label className="grid gap-2 text-sm">
          named · 이름·홈페이지·LinkedIn (줄마다 하나)
          <Textarea
            rows={3}
            value={named}
            disabled={running}
            onChange={(e) => setNamed(e.target.value)}
          />
        </label>
        <label className="grid gap-2 text-sm">
          places · LinkedIn 지역 (줄마다 하나)
          <Textarea
            rows={2}
            value={places}
            disabled={running}
            placeholder="Seoul, South Korea"
            onChange={(e) => setPlaces(e.target.value)}
          />
        </label>
        <div className="grid content-start gap-3">
          <div className="grid gap-2 text-sm">
            size
            <TabBoxes<Size>
              size="sm"
              aria-label="회사 규모"
              activeValue={size}
              onValueChange={setSize}
              items={(["any", ...companySizes] as Size[]).map((value) => ({
                value,
                label: value === "any" ? "전체" : value,
                disabled: running,
              }))}
            />
          </div>
          <div className="flex items-end gap-3">
            <label className="grid w-32 gap-2 text-sm">
              evaluationLimit
              <Input
                type="number"
                min={1}
                max={1200}
                value={evaluationLimit}
                disabled={running}
                onChange={(e) => setEvaluationLimit(e.target.value)}
              />
            </label>
            <MuteButton
              type="submit"
              variant="primary"
              disabled={!canFetch || !talentId || !hasTarget || running}
            >
              {running ? "검색 중" : "회사 검색"}
            </MuteButton>
          </div>
        </div>
      </form>
      {error ? (
        <p role="alert" className="text-sm text-critical">
          {error}
        </p>
      ) : null}
      {result ? <CompanyFitResults result={result} /> : null}
    </div>
  );
}

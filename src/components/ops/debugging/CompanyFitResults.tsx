import { cx, opsTheme } from "@/components/ops/theme";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { CompanyFitDebugResponse } from "@/lib/ops/companyFitDebug";

const score = (value: number | null) =>
  value === null ? "—" : value.toFixed(1);

/** Companies one search_opportunities run evaluated, and the text the agent received. */
export function CompanyFitResults({
  result,
}: {
  result: CompanyFitDebugResponse;
}) {
  const recommended = result.rows.filter((row) => row.recommended).length;
  return (
    <>
      <section className={cx(opsTheme.panel, "overflow-hidden")}>
        <div role="status" className="flex flex-wrap gap-3 px-4 py-3 text-sm">
          <strong>{result.rows.length}곳</strong>
          {recommended ? <span>이미 추천 {recommended}</span> : null}
          <span>status {result.status}</span>
          <span className="tabular-nums">
            {(result.durationMs / 1000).toFixed(1)}초
          </span>
          <span className="font-mono text-xs">run {result.runId ?? "—"}</span>
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>#</TableHead>
              <TableHead>회사</TableHead>
              <TableHead>최종 점수</TableHead>
              <TableHead>mutualFit</TableHead>
              <TableHead>candidateInterest</TableHead>
              <TableHead>companyInterest</TableHead>
              <TableHead>constraintPass</TableHead>
              <TableHead>열린 공고</TableHead>
              <TableHead>Workspace ID</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {result.rows.map((row, index) => (
              <TableRow key={row.companyWorkspaceId}>
                <TableCell className="tabular-nums">{index + 1}</TableCell>
                <TableCell className="min-w-36 font-medium">
                  {row.homepage && /^https?:\/\//i.test(row.homepage) ? (
                    <a
                      href={row.homepage}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-link hover:underline"
                    >
                      {row.name}
                    </a>
                  ) : (
                    row.name
                  )}
                  {row.recommended ? (
                    <span className="ml-1.5 text-xs font-normal text-neutral-muted">
                      이미 추천
                    </span>
                  ) : null}
                </TableCell>
                <TableCell className="font-semibold tabular-nums">
                  {score(row.rankScore)}
                </TableCell>
                <TableCell className="tabular-nums">
                  {score(row.mutualFit)}
                </TableCell>
                <TableCell className="tabular-nums">
                  {score(row.candidateInterest)}
                </TableCell>
                <TableCell className="tabular-nums">
                  {score(row.companyInterest)}
                </TableCell>
                <TableCell className="tabular-nums">
                  {score(row.constraintPass)}
                </TableCell>
                <TableCell className="tabular-nums">
                  {row.openRoleCount ?? ""}
                </TableCell>
                <TableCell className="font-mono text-xs">
                  {row.companyWorkspaceId}
                </TableCell>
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
  );
}

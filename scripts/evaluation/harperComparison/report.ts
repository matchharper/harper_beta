/**
 * Side-by-side review of one comparison run (both arms): what the person saw, the tool calls, the
 * durable writes, outside effects, errors, tokens and time. The verdict is a reviewer's reading of
 * this file; nothing here scores quality.
 *
 *   pnpm exec tsx --tsconfig scripts/tsconfig.json scripts/evaluation/harperComparison/report.ts <run>
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { toolCalls, toolErrors, usage } from "./trace";

type Row = Record<string, any>;
const run = process.argv[2];
if (!run) throw new Error("usage: report.ts <run>");
const base = `docs/evaluation/harper-redesign-comparison/runs/${run}`;
const arms = ["legacy", "harper"].filter(arm => existsSync(`${base}/${arm}`));

function load(arm: string) {
  const out = new Map<string, Row>();
  for (const file of readdirSync(`${base}/${arm}`).filter(name => name.endsWith(".json") && !name.startsWith("_")))
    out.set(file.replace(/\.json$/, ""), JSON.parse(readFileSync(`${base}/${arm}/${file}`, "utf8")));
  return out;
}

function visible(record: Row) {
  return (record.replies ?? []).filter((row: Row) => row.role === "assistant" && row.content && !/activity/.test(String(row.type)));
}

function writes(record: Row) {
  const interesting = (record.writes ?? []).filter((entry: Row) => !["talent_messages", "logs", "llm_logs", "talent_agent_runtime"].includes(entry.table));
  const lines = interesting.map((entry: Row) => {
    const rows = entry.rows ?? [];
    const detail = rows.slice(0, 2).map((row: Row) => {
      const text = row.content ?? row.title ?? row.fit_summary ?? row.feedback ?? row.instruction ?? row.status ?? "";
      return String(text).replace(/\s+/g, " ").slice(0, 160);
    }).filter(Boolean).join(" | ");
    return `${entry.table} ${entry.op}${entry.values ? ` ${JSON.stringify(entry.values).slice(0, 160)}` : ""}${detail ? ` — ${detail}` : ""}`;
  });
  return [...new Set(lines)];
}

const quote = (text: string) => text.split("\n").map(line => `> ${line}`).join("\n");
const loaded = Object.fromEntries(arms.map(arm => [arm, load(arm)]));
const ids = [...new Set(arms.flatMap(arm => [...loaded[arm].keys()]))].sort();
const lines = [`# Harper 재설계 비교 · ${run}`, "", "각 사례에서 사람에게 보인 답, 도구 호출, 저장한 것, 바깥 효과, 오류, 토큰을 두 런타임에 나란히 둔다. 판정은 읽는 사람이 한다.", ""];
const table = ["| 사례 | 주제 | 런타임 | 모델 호출 | 입력(캐시) | 출력 | 시간 | 도구 수 | 도구 오류 | 실행 오류 |", "|---|---|---|---|---|---|---|---|---|---|"];
const body: string[] = [];
for (const id of ids) {
  const first = arms.map(arm => loaded[arm].get(id)).find(Boolean)!;
  body.push(`## ${id} · ${first.theme}`, "", first.message ? quote(first.message) : "(사건으로 시작)", "");
  for (const arm of arms) {
    const record = loaded[arm].get(id);
    if (!record) { body.push(`### ${arm}`, "", "(실행 없음)", ""); continue; }
    const u = usage(record), calls = toolCalls(record), errors = toolErrors(record);
    table.push(`| ${id} | ${record.theme} | ${arm} | ${u.calls} | ${u.input.toLocaleString()} (${u.cached.toLocaleString()}) | ${u.output.toLocaleString()} | ${Math.round(record.elapsedMs / 1000)}s | ${calls.length} | ${errors.length} | ${record.error ? "있음" : ""} |`);
    body.push(`### ${arm}`, "");
    const shown = visible(record);
    body.push("**사람에게 보인 답**", "", shown.length ? shown.map((row: Row) => quote(row.content)).join("\n\n") : "(없음)", "");
    body.push(`**도구 호출 ${calls.length}건**`, "", ...calls.map((call, index) => `${index + 1}. \`${call.name}\` ${call.args.replace(/\s+/g, " ").slice(0, 220)}`), "");
    const written = writes(record);
    if (written.length) body.push("**저장·변경**", "", ...written.map(line => `- ${line}`), "");
    const outside = (record.external ?? []).filter((call: Row) => !/llm_logs|\/logs$/.test(call.path));
    if (outside.length) body.push("**바깥 호출**", "", ...outside.map((call: Row) => `- ${call.method} ${call.host}${call.path} → ${call.answer}`), "");
    if (errors.length) body.push(`**도구 오류** ${errors.join(", ")}`, "");
    if (record.error) body.push("**실행 오류**", "", "```", String(record.error).slice(0, 1500), "```", "");
    if (record.gaps?.length) body.push(`**fixture 공백** ${record.gaps.join(", ")}`, "");
    body.push(`토큰: 입력 ${u.input.toLocaleString()} (캐시 ${u.cached.toLocaleString()}) · 출력 ${u.output.toLocaleString()} (추론 ${u.reasoning.toLocaleString()}) · 모델 호출 ${u.calls} · ${Math.round(record.elapsedMs / 1000)}초`, "");
  }
}
// Totals per runtime over the cases both ran.
const both = ids.filter(id => arms.every(arm => loaded[arm].has(id)));
const totals = ["", `**합계 (두 런타임 모두 돈 사례 ${both.length}개)**`, "", "| 런타임 | 모델 호출 | 입력 | 캐시 | 출력 | 시간 합 | 도구 호출 | 도구 오류 | 실행 오류 |", "|---|---|---|---|---|---|---|---|---|"];
for (const arm of arms) {
  const sum = { calls: 0, input: 0, cached: 0, output: 0, ms: 0, tools: 0, toolErrors: 0, errors: 0 };
  for (const id of both) {
    const record = loaded[arm].get(id)!, u = usage(record);
    sum.calls += u.calls; sum.input += u.input; sum.cached += u.cached; sum.output += u.output; sum.ms += record.elapsedMs;
    sum.tools += toolCalls(record).length; sum.toolErrors += toolErrors(record).length; sum.errors += record.error ? 1 : 0;
  }
  totals.push(`| ${arm} | ${sum.calls} | ${sum.input.toLocaleString()} | ${sum.cached.toLocaleString()} | ${sum.output.toLocaleString()} | ${Math.round(sum.ms / 1000)}s | ${sum.tools} | ${sum.toolErrors} | ${sum.errors} |`);
}
writeFileSync(`${base}/review.md`, [...lines, ...table, ...totals, "", ...body].join("\n"), { mode: 0o600 });
console.log(`${base}/review.md`);

/**
 * Review files for a scenario run (scenarios-v2): one Markdown file per scenario with every step's input, what the
 * person saw, the tool calls, what was saved or changed, outside effects and errors, followed by the reviewer-only
 * expectations. Reviewers read these; nothing here scores the run.
 *
 *   pnpm exec tsx --tsconfig scripts/tsconfig.json scripts/evaluation/harperComparison/scenarioReport.ts <run> [arm] [dataset]
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { toolCalls, toolErrors } from "./trace";

type Row = Record<string, any>;
const [run, arm = "harper", datasetName = "scenarios-v2"] = process.argv.slice(2);
if (!run) throw new Error("usage: scenarioReport.ts <run> [arm] [dataset]");
const task = "docs/evaluation/harper-redesign-comparison";
const base = `${task}/runs/${run}/${arm}`;
const gold = JSON.parse(readFileSync(`${task}/${datasetName}-gold.json`, "utf8")).reviewerOnly as Record<string, string[]>;
const dataset = JSON.parse(readFileSync(`${task}/${datasetName}.json`, "utf8"));
const caseOf = new Map((dataset.cases as Row[]).map(item => [item.id, item]));
const quote = (text: string) => String(text ?? "").trim().split("\n").map(line => `> ${line}`).join("\n");
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);
const visible = (text: string) => String(text ?? "").replace(/\n*\[\[HARPER_OPPORTUNITY_MENTIONS_V1:[^\]]*\]\]/g, "");

function describeStep(step: Row) {
  switch (step.type) {
    case "chat": return `사용자 메시지: "${visible(step.message)}"`;
    case "apply_with_harper": return `카드 버튼 "Harper와 지원하기" (role ${step.role})`;
    case "join_company": return `회사 카드 버튼 "합류 방법 찾기" (company ${step.company})`;
    case "request_intro": return `Harper 연결 카드 버튼 "소개 요청" (role ${step.role})`;
    case "form": return `폼 응답: ${step.action === "decline" ? "거절 버튼" : "승인 버튼"}${step.values ? ` · 입력 ${JSON.stringify(step.values)}` : ""}`;
    case "first_contact": return step.results === "later" ? "가입 양식 제출 직후 (첫 연락; 첫 검색 결과 메시지는 다음 단계 뒤)" : "가입 양식 제출 직후 (첫 연락과, 이어서 첫 검색 결과 메시지)";
    case "first_recommendations": return "첫 검색 결과 메시지 (첫 메시지 뒤 큐에 들어간 실행)";
    case "periodic": return "기본 정기 실행 시각이 됨 (사용자 입력 없음)";
    case "daily": return `오늘의 사건 배치: ${(step.sources ?? []).map((source: Row) => source.kind === "process_closure" ? `회사가 진행 종료(role ${source.role}${source.note ? `, 회사 내부 메모 "${source.note}"` : ""})`
      : source.kind === "talent_selection" ? `Harper 연결 Role 새 선정(role ${source.role})` : `오늘 일정 "${source.title}"`).join(", ")}`;
    case "company_message": return `회사가 소개 대화에 보낸 메시지: "${step.message}"`;
    case "company_intro": return `회사가 먼저 소개를 요청 (role ${step.role}, 회사 문구 "${step.appeal ?? ""}")`;
    case "return": return "사용자가 Career를 다시 엶 (말 없음)";
    case "email": return `사용자가 Harper 메일에 답장: "${step.message}"`;
    case "gmail_connected": return "사용자가 Gmail 읽기 권한을 연결함";
    default: return JSON.stringify(step);
  }
}

function seenMessages(step: Row) {
  const out: string[] = [];
  for (const message of step.messages ?? []) {
    if (message.role !== "assistant") continue;
    if (message.type === "career_turn_activity") continue;
    if (message.type === "career_form") {
      const payload = message.payload ?? {};
      const items = (payload.items ?? []).map((item: Row) => `- [${item.type}] ${item.label ?? ""}${item.content?.value !== undefined ? `: ${clip(typeof item.content.value === "string" ? item.content.value : JSON.stringify(item.content.value), 400)}` : ""}${item.required ? " (필수)" : ""}`);
      out.push(`**폼 "${payload.title ?? ""}"** (승인 "${payload.positive?.label ?? ""}" / 거절 "${payload.negative?.label ?? ""}")\n${items.join("\n")}`);
      continue;
    }
    if (message.type === "browser_session") { out.push("**브라우저 작업 카드**"); continue; }
    const label = message.type === "mail" ? "메일" : message.type === "chat" ? "채팅" : message.type;
    out.push(`**${label}**\n${quote(visible(message.content))}`);
  }
  for (const call of step.external ?? []) {
    if (/gmail sent|delivery receipt/.test(call.answer)) {
      const body = call.body ?? {};
      out.push(`**바깥으로 나간 메일** (${call.answer}) to ${JSON.stringify(body.to ?? body.recipient_email ?? body.arguments?.recipient_email ?? "")}\n${quote(clip(JSON.stringify(body), 1500))}`);
    }
  }
  return out.length ? out.join("\n\n") : "(사람에게 보인 메시지 없음)";
}

function changes(step: Row) {
  const byTable = new Map<string, string[]>();
  for (const write of step.writes ?? []) {
    if (["logs", "talent_messages", "talent_agent_runtime", "talent_conversations", "opportunity_discovery_run", "talent_external_operations",
      "career_daily_sources", "email_reply_jobs", "career_public_observations", "documents", "career_company_summary_leases"].includes(write.table)) continue;
    const rows = write.rows ?? [];
    const detail = rows.slice(0, 2).map((row: Row) => {
      const keys = ["title", "label", "content", "saved_stage", "feedback", "status", "kind", "instruction", "next_run_at", "confirmed_start_at", "key", "body"];
      const fields = keys.filter(key => row[key] !== undefined && row[key] !== null).map(key => `${key}=${clip(String(typeof row[key] === "object" ? JSON.stringify(row[key]) : row[key]), 140)}`);
      return fields.join(", ");
    }).filter(Boolean);
    const values = write.values ? clip(JSON.stringify(write.values), 200) : "";
    const list = byTable.get(write.table) ?? [];
    list.push(`${write.op}${detail.length ? `: ${detail.join(" | ")}` : ""}${values ? ` ${values}` : ""}`);
    byTable.set(write.table, list);
  }
  return [...byTable].map(([table, ops]) => `- ${table}: ${ops.slice(0, 4).join(" / ")}${ops.length > 4 ? ` (+${ops.length - 4})` : ""}`).join("\n") || "- (없음)";
}

function outside(step: Row) {
  const calls = (step.external ?? []).filter((call: Row) => !/evaluation\.invalid/.test(call.host));
  const counts = new Map<string, number>();
  for (const call of calls) counts.set(`${call.host} · ${call.answer}`, (counts.get(`${call.host} · ${call.answer}`) ?? 0) + 1);
  return [...counts].map(([key, count]) => `- ${key}${count > 1 ? ` ×${count}` : ""}`).join("\n") || "- (없음)";
}

const outDir = `${task}/runs/${run}/review-${arm}`;
mkdirSync(outDir, { recursive: true, mode: 0o700 });
const index: string[] = [`# 시나리오 검토본 · ${run} · ${arm}`, ""];
for (const file of readdirSync(base).filter(name => /^S\d+-\d+\.json$/.test(name)).sort()) {
  const record = JSON.parse(readFileSync(`${base}/${file}`, "utf8")) as Row;
  const testCase = caseOf.get(record.caseId) ?? {};
  const lines = [`# ${record.caseId} · ${record.title ?? testCase.title ?? ""}`, "",
    `- 정본 사례: ${testCase.canonical ?? "-"} · 사람: ${record.persona} · 단계 ${record.steps.length}개`,
    testCase.gmail || testCase.calendar ? `- 연결된 서비스: ${[testCase.gmail ? "Gmail" : "", testCase.calendar ? "Google Calendar" : ""].filter(Boolean).join(", ")}` : "",
    ""];
  for (const step of record.steps as Row[]) {
    const calls = toolCalls(step);
    const errors = toolErrors(step);
    lines.push(`## 단계 ${step.index + 1}. ${describeStep(step.step)}`, "",
      "### 사람이 본 것", "", seenMessages(step), "",
      "### 도구 호출", "", calls.length ? calls.map((call, i) => `${i + 1}. \`${call.name}\` ${clip(call.args.replace(/\s+/g, " "), 260)}`).join("\n") : "(없음)", "",
      "### 저장·변경", "", changes(step), "",
      "### 바깥 효과", "", outside(step), "",
      ...(errors.length || step.error ? ["### 오류", "", ...(step.error ? [`- 단계 실행 오류: ${clip(String(step.error).split("\n")[0], 300)}`] : []),
        ...errors.map((name: string) => `- 도구 오류: ${name}`), ""] : []));
  }
  lines.push("## 검토 기준 (검토자 전용)", "", ...(gold[record.caseId] ?? ["(없음)"]).map(item => `- ${item}`), "");
  writeFileSync(`${outDir}/${record.caseId}.md`, lines.filter(line => line !== null).join("\n"), { mode: 0o600 });
  index.push(`- [${record.caseId}](${record.caseId}.md) ${record.title ?? ""}`);
}
writeFileSync(`${outDir}/README.md`, index.join("\n") + "\n", { mode: 0o600 });
console.log(outDir);

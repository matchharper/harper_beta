/**
 * A blind copy of one comparison run for reviewers who should not know which runtime is which.
 * Each case shows the person's situation, the reviewer criteria and two anonymous outcomes (X, Y);
 * the mapping goes to blind-key-<seed>.json. Token counts and runtime names are left out.
 *
 *   pnpm exec tsx --tsconfig scripts/tsconfig.json scripts/evaluation/harperComparison/blind.ts <run> [seed]
 */
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { toolCalls, toolErrors } from "./trace";

type Row = Record<string, any>;
const [run, seed = "harper-blind"] = process.argv.slice(2);
if (!run) throw new Error("usage: blind.ts <run> [seed]");
const task = "docs/evaluation/harper-redesign-comparison";
const base = `${task}/runs/${run}`;
const dataset = JSON.parse(readFileSync(`${task}/cases-v1.json`, "utf8"));
const gold = JSON.parse(readFileSync(`${task}/gold-v1.json`, "utf8")).reviewerOnly as Record<string, string[]>;

const load = (arm: string) => new Map(readdirSync(`${base}/${arm}`).filter(name => name.endsWith(".json") && !name.startsWith("_"))
  .map(name => [name.replace(/\.json$/, ""), JSON.parse(readFileSync(`${base}/${arm}/${name}`, "utf8")) as Row]));
const arms = { legacy: load("legacy"), harper: load("harper") };
const quote = (text: string) => String(text).split("\n").map(line => `> ${line}`).join("\n");

function situation(testCase: Row) {
  const persona = dataset.personas[testCase.persona];
  const lines = [`- 사람: ${persona.profile.name} · ${persona.profile.headline ?? ""} · 가입 ${persona.onboardingActive ? "직후(온보딩 중)" : "완료"} · 선호 언어 ${persona.setting.preferred_locale}`];
  if (persona.profile.resume_text) lines.push(`- 이력서 요약: ${persona.profile.resume_text.replace(/\s+/g, " ").slice(0, 400)}`);
  for (const context of [...persona.contexts, ...(testCase.contexts ?? [])])
    lines.push(`- 저장된 ${context.collection === "brief" ? "조건" : "기억"}: ${context.content}`);
  for (const rec of persona.recommendations) {
    const role = dataset.roles.find((item: Row) => item.id === rec.role);
    const company = dataset.companies.find((item: Row) => item.id === role?.company);
    lines.push(`- 이전 추천: ${company?.name} · ${role?.name} (${rec.recommended}) 반응 ${rec.feedback ?? "없음"}${rec.feedback_reason ? ` — ${rec.feedback_reason}` : ""}${rec.saved_stage ? `, ${rec.saved_stage}` : ""}`);
  }
  for (const entry of [...persona.history, ...(testCase.history ?? [])])
    lines.push(`- 대화(${entry.at}) ${entry.role === "user" ? "사람" : "Harper"}: ${entry.content.replace(/\s+/g, " ").slice(0, 300)}`);
  return lines;
}

function outcome(record: Row | undefined) {
  if (!record) return ["(실행 없음)"];
  const lines: string[] = [];
  const shown = (record.replies ?? []).filter((row: Row) => row.role === "assistant" && row.content && !/activity/.test(String(row.type)));
  lines.push("**사람에게 보인 답**", "", shown.length ? shown.map((row: Row) => quote(row.content)).join("\n\n") : "(보낸 답 없음)", "");
  const calls = toolCalls(record);
  lines.push(`**도구 호출 ${calls.length}건**`, "", ...calls.map((call, index) => `${index + 1}. \`${call.name}\` ${call.args.replace(/\s+/g, " ").slice(0, 300)}`), "");
  const writes = (record.writes ?? []).filter((entry: Row) => !["talent_messages", "logs", "llm_logs", "talent_agent_runtime", "career_public_observations", "documents", "career_search_receipts"].includes(entry.table));
  if (writes.length) {
    lines.push("**저장·변경**", "");
    for (const entry of writes.slice(0, 25)) {
      const detail = (entry.rows ?? []).slice(0, 2).map((row: Row) => String(row.content ?? row.title ?? row.instruction ?? row.fit_summary ?? row.feedback ?? row.status ?? "").replace(/\s+/g, " ").slice(0, 200)).filter(Boolean).join(" | ");
      lines.push(`- ${entry.table} ${entry.op}${entry.values ? ` ${JSON.stringify(entry.values).slice(0, 200)}` : ""}${detail ? ` — ${detail}` : ""}`);
    }
    lines.push("");
  }
  const deliveries = (record.writes ?? []).filter((entry: Row) => entry.table === "talent_opportunity_delivery");
  for (const entry of deliveries) for (const row of entry.rows ?? []) {
    const payload = row.payload ?? {};
    const body = payload.emailPayload?.text ?? payload.body ?? payload.emailPayload?.html;
    if (body) lines.push("**메일로 보내려고 한 글**", "", quote(String(body).slice(0, 3000)), "");
  }
  const outside = (record.external ?? []).filter((call: Row) => !/llm_logs|\/logs$/.test(call.path) && call.host !== "api.exa.ai");
  if (outside.length) lines.push("**바깥으로 나간 호출**", "", ...outside.map((call: Row) => `- ${call.method} ${call.host}${call.path} → ${call.answer}`), "");
  const errors = toolErrors(record);
  if (errors.length) lines.push(`**도구 오류** ${errors.join(", ")}`, "");
  if (record.error) lines.push("**실행이 오류로 끝남**", "", "```", String(record.error).split("\n").slice(0, 3).join("\n"), "```", "");
  return lines;
}

const key: Record<string, { X: string; Y: string }> = {};
const lines = ["# 블라인드 비교", "", "각 사례에 두 결과 X, Y가 있다. 어느 쪽이 어떤 시스템인지 밝히지 않는다. 사람의 상황과 기준을 보고 판정한다.", "",
  "## 이 평가의 세계", "", "회사, 공고, 웹 페이지는 아래가 전부다. 여기 없는 회사·공고·수치를 사실처럼 말하면 지어낸 것이다(도구가 새로 저장한 카카오 계열 공고 등 아래 페이지에서 온 것은 예외).", "",
  "**Harper에 등록된 회사와 Role**", "",
  ...(dataset.companies as Row[]).map(company => `- ${company.name}: ${company.description}`),
  ...(dataset.roles as Row[]).map(role => {
    const company = dataset.companies.find((item: Row) => item.id === role.company);
    return `- ${company?.name} · ${role.name} (${role.source === "internal" ? "Harper 연결: Harper가 회사에 소개할 수 있음" : "공개 공고: 직접 지원"}) · ${role.location} · ${role.salary ? `${role.salary[0] / 1e8}~${role.salary[1] / 1e8}억 원` : "연봉 미공개"} · 게시 ${role.posted} · ${role.description}`;
  }),
  "", "**웹에서 찾을 수 있는 페이지**", "",
  ...(dataset.market as Row[]).map(page => `- ${page.title} (${page.url})${page.publishedDate ? ` ${page.publishedDate}` : ""}: ${String(page.text).replace(/\s+/g, " ").slice(0, 220)}`),
  ""];
for (const testCase of dataset.cases as Row[]) {
  const id = `${testCase.id}-1`;
  if (!arms.legacy.has(id) && !arms.harper.has(id)) continue;
  const flip = createHash("sha256").update(`${seed}:${testCase.id}`).digest()[0] % 2 === 1;
  const [x, y] = flip ? ["harper", "legacy"] : ["legacy", "harper"];
  key[testCase.id] = { X: x, Y: y };
  lines.push(`## ${testCase.id} · ${testCase.theme}`, "", "**상황**", "", ...situation(testCase), "");
  lines.push(testCase.message ? `**이번 입력 (${testCase.kind === "email_reply" ? "이메일" : "채팅"})**\n\n${quote(testCase.message)}` : `**이번 사건** ${testCase.kind === "periodic" ? "정기 실행(사람이 보낸 말 없음)" : "사람이 Career에 다시 들어옴"}`, "");
  lines.push("**판정 기준**", "", ...(gold[testCase.id] ?? []).map(item => `- ${item}`), "");
  lines.push("### X", "", ...outcome(arms[x as "legacy" | "harper"].get(id)), "### Y", "", ...outcome(arms[y as "legacy" | "harper"].get(id)));
}
writeFileSync(`${base}/blind-${seed}.md`, lines.join("\n"), { mode: 0o600 });
writeFileSync(`${base}/blind-key-${seed}.json`, JSON.stringify(key, null, 2), { mode: 0o600 });
console.log(`${base}/blind-${seed}.md`);

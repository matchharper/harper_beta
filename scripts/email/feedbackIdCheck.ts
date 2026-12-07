/**
 * Sends one mail through Resend with our Feedback-ID header, so a person can see in Gmail whether the header arrives as
 * ours before EMAIL_FEEDBACK_ID_HEADER turns it on for the Resend path (src/lib/email/feedbackId.ts,
 * docs/agent-guidance/mail-deliverability.md). Resend sends through Amazon SES, which adds a Feedback-ID of its own;
 * Gmail uses the header only when our domain's DKIM signature covers it.
 *
 *   node --import tsx scripts/email/feedbackIdCheck.ts --to you@gmail.com [--kind career-periodic] [--from "Harper <hello@matchharper.com>"] [--send]
 *
 * Without --send it prints the request and sends nothing. Needs RESEND_API_KEY (.env.local).
 */
import { config } from "dotenv";
import { feedbackIdValue, isMailKind, mailKindTags, type MailKind } from "../../src/lib/email/feedbackId";

config({ path: ".env.local" });

const argValue = (name: string) => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
};

const to = argValue("to")?.trim();
const from = argValue("from")?.trim() || "Harper <hello@matchharper.com>";
const kindArg = argValue("kind")?.trim() || "career-periodic";
const send = process.argv.includes("--send");

if (!to || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) {
  console.error("--to <your Gmail address> is required");
  process.exit(1);
}
if (!isMailKind(kindArg)) {
  console.error(`--kind must be one of the kinds in src/lib/email/feedbackId.ts (got ${kindArg})`);
  process.exit(1);
}
const kind: MailKind = kindArg;
const value = feedbackIdValue(kind);
const payload = {
  from,
  to: [to],
  subject: `Feedback-ID 확인 (${kind})`,
  text: `Feedback-ID: ${value}\n이 메일의 원본에서 위 헤더와 DKIM 서명을 확인하세요.`,
  html: `<p>Feedback-ID: <code>${value}</code></p><p>이 메일의 원본에서 위 헤더와 DKIM 서명을 확인하세요.</p>`,
  headers: { "Feedback-ID": value },
  tags: mailKindTags(kind),
};

const checklist = [
  "Gmail에서 이 메일 → 더보기(⋮) → 원본 보기:",
  `  1. "Feedback-ID: ${value}" 줄이 그대로 있는가. AmazonSES로 끝나는 Feedback-ID가 따로 있으면 그 줄도 적는다.`,
  `  2. d=${from.match(/@([^>\s]+)/)?.[1] ?? "matchharper.com"} 인 DKIM-Signature의 h= 목록에 feedback-id가 있는가.`,
  "  3. Authentication-Results에서 그 도메인의 dkim=pass 인가.",
  "1·2·3이 모두 맞으면 Vercel 환경 변수 EMAIL_FEEDBACK_ID_HEADER에 resend를 넣고 다시 배포한다.",
  "하나라도 아니면 켜지 않는다(이 경로에서는 Google이 종류별 값을 주지 않는다).",
].join("\n");

async function main() {
  if (!send) {
    console.log(JSON.stringify(payload, null, 2));
    console.log("\n--send 없이 실행해서 보내지 않았어요.\n");
    console.log(checklist);
    return;
  }
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) throw new Error("RESEND_API_KEY is required");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "User-Agent": "harper-feedback-id-check/0.1" },
    body: JSON.stringify(payload),
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`Resend ${response.status}: ${body}`);
  console.log(`보냈어요: ${body}\n`);
  console.log(checklist);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * AI 헤드헌터의 Slack. Harper 내부 워크스페이스의 봇으로 두 곳에 쓴다. 이벤트 주소가 앱마다 하나라 헤드헌터용 앱을 따로
 * 두는 것을 기본으로 한다(HEADHUNTER_SLACK_BOT_TOKEN, HEADHUNTER_SLACK_SIGNING_SECRET). 없으면 기존 앱의 값을 쓴다.
 * - 팀 채널(HEADHUNTER_TEAM_SLACK_CHANNEL): 건마다 스레드 하나. 새 요청, Harper가 팀에 묻는 말과 중요한 일의 보고가 올라가고,
 *   팀이 그 스레드에 답하면 Harper가 깬다(slackInbound.server.ts ingestTeamThreadReply).
 * - 회사와 공유한 채널(Slack Connect): 회사가 Slack에서 일하면 Harper가 그 채널에서 대화한다. 보내기는 실행기
 *   (headhunter/src/live/slack.ts)가 하고, 받기는 /api/internal/headhunter/slack이 한다.
 */
export const headhunterSlackToken = () => process.env.HEADHUNTER_SLACK_BOT_TOKEN?.trim() || process.env.SLACK_BOT_TOKEN?.trim() || null;

export async function postHeadhunterTeamSlack(text: string) {
  const channel = process.env.HEADHUNTER_TEAM_SLACK_CHANNEL?.trim();
  const token = headhunterSlackToken();
  if (!channel || !token) return null;
  const response = await fetch("https://slack.com/api/chat.postMessage", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ channel, text, mrkdwn: true, unfurl_links: false, unfurl_media: false }),
    signal: AbortSignal.timeout(5_000),
  });
  const result = (await response.json().catch(() => null)) as { ok?: boolean; error?: string; ts?: string; channel?: string } | null;
  if (!response.ok || !result?.ok || !result.ts) throw new Error(`Slack chat.postMessage: ${result?.error ?? response.status}`);
  return { channel: result.channel ?? channel, ts: result.ts };
}

/** Slack 요청 서명(v0). 5분보다 오래된 요청은 받지 않는다(재전송 공격). */
export function verifySlackSignature(args: { body: string; timestamp: string | null; signature: string | null; secret?: string }) {
  const secret = args.secret ?? (process.env.HEADHUNTER_SLACK_SIGNING_SECRET?.trim() || process.env.SLACK_SIGNING_SECRET?.trim());
  if (!secret || !args.timestamp || !args.signature) return false;
  if (Math.abs(Date.now() / 1000 - Number(args.timestamp)) > 300) return false;
  const expected = `v0=${createHmac("sha256", secret).update(`v0:${args.timestamp}:${args.body}`).digest("hex")}`;
  const a = Buffer.from(expected);
  const b = Buffer.from(args.signature);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function slackApi<T = Record<string, unknown>>(method: string, params: Record<string, string>): Promise<T & { ok: boolean; error?: string }> {
  const token = headhunterSlackToken();
  if (!token) throw new Error("헤드헌터 Slack 봇 토큰이 없어요");
  const response = await fetch(`https://slack.com/api/${method}?${new URLSearchParams(params)}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(5_000),
  });
  return (await response.json()) as T & { ok: boolean; error?: string };
}

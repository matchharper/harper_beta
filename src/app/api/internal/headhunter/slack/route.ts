import { after, NextRequest, NextResponse } from "next/server";
import { verifySlackSignature } from "@/lib/headhunter/slack.server";
import { bindJoinedChannel, ingestSlackMessage } from "@/lib/headhunter/slackInbound.server";

export const runtime = "nodejs";
export const maxDuration = 60;

type SlackEvent = {
  type?: string; subtype?: string; channel?: string; user?: string; bot_id?: string; text?: string; ts?: string;
  files?: { name?: string }[]; channel_type?: string;
};

/**
 * AI 헤드헌터 Slack 이벤트(Harper 내부 워크스페이스 앱의 Event Subscriptions 요청 주소). 받는 이벤트:
 * member_joined_channel(봇이 회사와 공유한 채널에 들어옴), message.channels·message.groups(그 채널의 메시지).
 * Slack은 3초 안에 답을 받아야 하므로 처리는 응답 뒤에 한다.
 */
export async function POST(req: NextRequest) {
  const body = await req.text();
  if (!verifySlackSignature({ body, timestamp: req.headers.get("x-slack-request-timestamp"), signature: req.headers.get("x-slack-signature") }))
    return NextResponse.json({ error: "invalid_signature" }, { status: 401 });
  const payload = JSON.parse(body) as { type?: string; challenge?: string; event_id?: string; team_id?: string; authorizations?: { user_id?: string }[]; event?: SlackEvent };
  if (payload.type === "url_verification") return NextResponse.json({ challenge: payload.challenge });
  if (payload.type !== "event_callback" || !payload.event) return NextResponse.json({ ok: true });
  // Slack이 다시 보낸 요청(시간 초과로 재시도)은 같은 event_id라 아래에서 한 번만 들어간다.
  const event = payload.event;
  const botUser = payload.authorizations?.[0]?.user_id;
  after(async () => {
    try {
      if (event.type === "member_joined_channel" && event.channel && event.user && event.user === botUser) {
        await bindJoinedChannel(event.channel, payload.team_id ?? null);
      } else if (event.type === "message" && !event.subtype && !event.bot_id && event.channel && event.user && event.ts && payload.event_id) {
        await ingestSlackMessage({ eventId: payload.event_id, channel: event.channel, user: event.user, text: event.text ?? "", ts: event.ts, files: event.files });
      } else if (event.type === "message" && event.subtype === "file_share" && event.channel && event.user && event.ts && payload.event_id) {
        await ingestSlackMessage({ eventId: payload.event_id, channel: event.channel, user: event.user, text: event.text ?? "", ts: event.ts, files: event.files });
      }
    } catch (error) {
      console.error("[headhunter/slack] event failed", error);
    }
  });
  return NextResponse.json({ ok: true });
}

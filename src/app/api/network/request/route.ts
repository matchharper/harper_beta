import { createHash } from "node:crypto";
import { after, NextRequest, NextResponse } from "next/server";
import { networkRequestDraft } from "@/lib/network/drafts";
import { postNetworkSlackMessage, slackPlain, slackQuote } from "@/lib/network/outreach/slack.server";
import { countRecentForms } from "@/lib/network/outreach/store.server";
import { answerFormRequest, recordFormRequest } from "@/lib/network/outreach/turn.server";
import { networkRequestKind } from "@/lib/network/requests";
import { supabaseServer } from "@/lib/supabaseServer";

export const runtime = "nodejs";
/** 응답 뒤에 Harper가 답장을 쓰고 보낸다(after()). 그 시간까지 함수가 살아 있어야 한다. */
export const maxDuration = 120;

const FEEDBACK_SOURCE = "network-request";

/**
 * 제출 하나마다 Harper가 적힌 주소로 메일을 보낸다. 주소는 확인되지 않은 값이라, 남의 주소를 적어 Harper의 메일을
 * 쏟아붓지 못하게 주소마다, 접속지마다 한도를 둔다(공고 페이지 요청의 한도와 같은 크기: gtmPlays/agent/request.ts).
 */
const LIMITS = { emailPerDay: 5, ipPerHour: 20 } as const;

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/** 접속지를 그대로 적지 않고 해시로 둔다: 같은 곳에서 온 제출을 세는 데만 쓴다. */
function clientIpHash(req: NextRequest): string | null {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip")?.trim() || "";
  return ip ? createHash("sha256").update(`network-request:${ip}`).digest("hex").slice(0, 32) : null;
}

/**
 * /network의 요청 제출. 요청은 그 사람과의 대화(network_threads)에 적히고, 응답을 돌려준 뒤 /network의 Harper가
 * 이전 대화까지 읽고 메일로 답한다(network/outreach/turn.server.ts). 모든 기록은 Slack #C0CR3R23F8V에 남는다.
 * 원문은 전처럼 feedback에도 남긴다: 대화에 적지 못해도 요청은 사라지지 않는다.
 */
export async function POST(req: NextRequest) {
  let input: Record<string, unknown>;
  try {
    input = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const kind = networkRequestKind(input.kind);
  const email = text(input.email).toLowerCase();
  const subject = text(input.subject);
  const body = text(input.body);
  const draftCode = text(input.draft) || null;
  const draft = networkRequestDraft(draftCode);
  const pagePath = text(input.pagePath) || "/network";
  // landing_logs.local_id와 같은 값. 이 요청이 어디서 들어와 무엇을 눌렀는지 이어 볼 때 쓴다.
  const visitorId = text(input.visitorId).slice(0, 120) || null;

  if (!kind) return NextResponse.json({ error: "invalid_kind" }, { status: 400 });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return NextResponse.json({ error: "invalid_email" }, { status: 400 });
  if (!body) return NextResponse.json({ error: "empty_body" }, { status: 400 });
  // The page is public: one request is a message, not a document, and a script can't flood the channel or the model.
  if (body.length > 5000 || subject.length > 300 || pagePath.length > 500 || (draftCode?.length ?? 0) > 80)
    return NextResponse.json({ error: "too_long" }, { status: 413 });
  const { count: recent } = await supabaseServer
    .from("feedback")
    .select("id", { count: "exact", head: true })
    .eq("from", FEEDBACK_SOURCE)
    .gte("created_at", new Date(Date.now() - 10 * 60_000).toISOString());
  if ((recent ?? 0) >= 20) return NextResponse.json({ error: "too_many_requests" }, { status: 429 });
  const ip = clientIpHash(req);
  // 세지 못하면(테이블 장애) 막지 않는다: 그때는 아래에서 대화에도 적지 못해 Harper의 메일이 나가지 않는다.
  const counts = await countRecentForms({
    email, emailSince: new Date(Date.now() - 24 * 3_600_000).toISOString(), ip, ipSince: new Date(Date.now() - 3_600_000).toISOString(),
  }).catch(() => ({ email: 0, ip: 0 }));
  if (counts.email >= LIMITS.emailPerDay || counts.ip >= LIMITS.ipPerHour) return NextResponse.json({ error: "too_many_requests" }, { status: 429 });

  const record = [
    "[Network Request]",
    `Kind: ${kind.label}`,
    `From: ${email}`,
    `Subject: ${subject || "(제목 없음)"}`,
    ...(draftCode ? [`Draft: ${draftCode}${draft ? ` (${draft.company}) ${draft.postUrl}` : ""}`] : []),
    `Page: ${pagePath}`,
    ...(visitorId ? [`Visitor: ${visitorId}`] : []),
    "",
    body,
  ].join("\n");

  const [saved, recorded] = await Promise.all([
    supabaseServer.from("feedback").insert({ user_id: null, content: record, from: FEEDBACK_SOURCE }).select("id").single()
      .then(({ data, error }) => {
        if (error) console.error("[network/request] save failed", error.message);
        return Boolean(data?.id);
      }),
    recordFormRequest({
      email, kind: kind.id, subject, body, code: draftCode, pagePath, visitorId, ip,
      company: draft?.company ?? null, postUrl: draft?.postUrl ?? null,
    }).catch((error: unknown) => {
      console.error("[network/request] thread record failed", error instanceof Error ? error.message : (error as { message?: unknown })?.message ?? error);
      return null;
    }),
  ]);

  if (recorded) {
    // Slack 기록과 Harper의 답장은 응답을 기다리게 하지 않는다.
    after(() => answerFormRequest(recorded.threadId, recorded.eventId).catch((error) => console.error("[network/request] answer failed", error)));
    return NextResponse.json({ ok: true });
  }

  // 대화에 적지 못했다: Harper가 답하지 못하니 팀이 볼 수 있게 채널에 요청을 그대로 남긴다.
  let notified = false;
  try {
    await postNetworkSlackMessage([
      `:warning: */network 새 요청* (대화에 적지 못해 Harper가 답하지 않음) · ${kind.label}`,
      `*보낸 사람* ${slackPlain(email)}`,
      `*제목* ${slackPlain(subject || "(제목 없음)")}`,
      ...(draft ? [`*들어온 경로* ${slackPlain(draft.company)}에 보낸 메일 · <${draft.postUrl}|LinkedIn 글>`] : []),
      "",
      slackQuote(body),
    ].join("\n"));
    notified = true;
  } catch (error) {
    console.error("[network/request] slack failed", error);
  }
  // 저장과 알림이 모두 실패했을 때만 다시 보내 달라고 한다. 하나라도 되면 요청은 남아 있다.
  if (!saved && !notified) return NextResponse.json({ error: "delivery_failed" }, { status: 502 });
  return NextResponse.json({ ok: true });
}

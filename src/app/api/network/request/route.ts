import { NextRequest, NextResponse } from "next/server";
import { networkRequestDraft } from "@/lib/network/drafts";
import { networkRequestKind } from "@/lib/network/requests";
import { supabaseServer } from "@/lib/supabaseServer";
import { postHarperBotSlackMessage } from "@/lib/userFeedbackSlack";

/** /network 요청은 호진에게 Slack DM으로 간다(2026-12-09 요청). */
const NETWORK_REQUEST_SLACK_USER_ID = "U09B4FF7TV0";
const FEEDBACK_SOURCE = "network-request";

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const slackText = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const quote = (value: string) =>
  slackText(value)
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");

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

  if (!kind) return NextResponse.json({ error: "invalid_kind" }, { status: 400 });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return NextResponse.json({ error: "invalid_email" }, { status: 400 });
  if (!body) return NextResponse.json({ error: "empty_body" }, { status: 400 });
  // The page is public: one request is a message, not a document, and a script can't flood the DM.
  if (body.length > 5000 || subject.length > 300 || pagePath.length > 500)
    return NextResponse.json({ error: "too_long" }, { status: 413 });
  const { count: recent } = await supabaseServer
    .from("feedback")
    .select("id", { count: "exact", head: true })
    .eq("from", FEEDBACK_SOURCE)
    .gte("created_at", new Date(Date.now() - 10 * 60_000).toISOString());
  if ((recent ?? 0) >= 20) return NextResponse.json({ error: "too_many_requests" }, { status: 429 });

  const record = [
    "[Network Request]",
    `Kind: ${kind.label}`,
    `From: ${email}`,
    `Subject: ${subject || "(제목 없음)"}`,
    ...(draft ? [`Draft: ${draftCode} (${draft.company}) ${draft.postUrl}`] : []),
    `Page: ${pagePath}`,
    "",
    body,
  ].join("\n");

  const { data: saved, error: saveError } = await supabaseServer
    .from("feedback")
    .insert({ user_id: null, content: record, from: FEEDBACK_SOURCE })
    .select("id")
    .single();
  if (saveError) console.error("[network/request] save failed", saveError.message);

  const slackLines = [
    `*/network 새 요청* · ${kind.label}`,
    `*보낸 사람* ${slackText(email)}`,
    `*제목* ${slackText(subject || "(제목 없음)")}`,
    ...(draft
      ? [
          `*들어온 경로* ${slackText(draft.company)}에 보낸 메일 · <${draft.postUrl}|LinkedIn 글>`,
        ]
      : []),
    "",
    quote(body),
  ];
  let notified = false;
  try {
    await postHarperBotSlackMessage(NETWORK_REQUEST_SLACK_USER_ID, {
      text: slackLines.join("\n"),
      mrkdwn: true,
    });
    notified = true;
  } catch (error) {
    console.error("[network/request] slack DM failed", error);
  }

  // 저장과 알림이 모두 실패했을 때만 다시 보내 달라고 한다. 하나라도 되면 요청은 남아 있다.
  if (!saved?.id && !notified)
    return NextResponse.json({ error: "delivery_failed" }, { status: 502 });
  return NextResponse.json({ ok: true });
}

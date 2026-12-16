import "server-only";

import { createHash } from "node:crypto";
import { getCareerLiveSessionConfig } from "@/lib/career/llm";
import { googleMeetUrl, RecallMeetClient } from "@/lib/career/meet/providers";
import { getConfiguredPublicSiteUrl } from "@/lib/siteUrl";
import { hhQuery, hhTransaction } from "./db.server";
import { type Call, callBot, type CallEnd, callSession, callText, closeCall, enterCall } from "./shared";

/**
 * Harper가 Google Meet에서 직접 하는 통화의 웹 쪽. 준비한 글과 기록·깨우기 규칙은 shared.ts와 실행기에 있고, 여기는 두 가지를 잇는다.
 *   Recall: 상대가 링크를 누르면 Harper를 Meet에 들여보낸다. Harper의 화면과 소리는 /call/room/<room_key>가 낸다.
 *   GPT-Live: 그 화면이 바로 연결하는 음성 세션. 우리 서버는 준비한 글을 넣어 세션을 열어 주기만 한다.
 */
export const HARPER_NAME = "Harper";
/** 약속한 시간을 이만큼 넘기면 끊는다. */
export const OVERTIME_MINUTES = 10;

function recall() {
  const key = process.env.RECALL_API_KEY?.trim();
  if (!key) throw new Error("RECALL_API_KEY가 없어 Harper를 Meet에 보낼 수 없습니다");
  return new RecallMeetClient(key, process.env.RECALL_REGION?.trim() || "ap-northeast-1");
}

export function callBotBody(call: Pick<Call, "meet_url" | "room_key" | "minutes">, site: string) {
  const page = new URL(`/call/room/${call.room_key}`, site);
  const longest = (call.minutes + OVERTIME_MINUTES + 5) * 60;
  if (page.protocol !== "https:") throw new Error("Meet 안의 화면은 https 주소여야 합니다(NEXT_PUBLIC_SITE_URL)");
  return {
    meeting_url: googleMeetUrl(call.meet_url),
    bot_name: HARPER_NAME,
    variant: { google_meet: "web_4_core" },
    output_media: { camera: { kind: "webpage", config: { url: page.href } } },
    // 녹화도 녹음도 남기지 않는다. 사람이 드나든 소식만 받는다.
    recording_config: {
      retention: null,
      video_mixed_mp4: null,
      participant_events: {},
      realtime_endpoints: [{ type: "webhook", url: new URL(`/api/headhunter/call/events/${call.room_key}`, site).href, events: ["participant_events.join", "participant_events.leave"] }],
    },
    // 끝내는 것은 화면이 한다. 화면이 멎어도 Harper가 방에 남지 않게 하는 한도다.
    automatic_leave: { waiting_room_timeout: 300, noone_joined_timeout: 600, everyone_left_timeout: { timeout: 60 }, in_call_recording_timeout: longest, in_call_not_recording_timeout: longest },
  };
}

export async function enterHeadhunterCall(linkKey: string) {
  const entered = await hhTransaction((query) => enterCall(query, linkKey, new Date()));
  if (entered?.state !== "go") return entered;
  const { call } = entered;
  try {
    const client = recall();
    const botId = await client.create(callBotBody(call, getConfiguredPublicSiteUrl()) as unknown as Parameters<RecallMeetClient["create"]>[0]);
    if (!(await callBot(hhQuery, call.room_key!, botId))) await client.leave(botId);
    return entered;
  } catch (error) {
    await hhTransaction((query) => closeCall(query, call.id, "could_not_join", new Date()));
    throw error;
  }
}

export async function endHeadhunterCall(roomKey: string, reason: CallEnd) {
  const call = await hhTransaction(async (query) => {
    const [row] = await query("select id from public.headhunter_calls where room_key = $1", [roomKey]);
    return row ? closeCall(query, row.id, reason, new Date()) : null;
  });
  if (call?.bot_id) await recall().leave(call.bot_id);
  return Boolean(call);
}

const section = (title: string, text: string) => `# ${title}\n\n${text}`;

export function callSessionConfig(call: Call) {
  const live = getCareerLiveSessionConfig();
  const prepared = [
    call.guide,
    section("This call", `With: ${call.with_whom}. In ${call.language}, unless they clearly switch. Planned for ${call.minutes} minutes.`),
    section("What it is for", call.goal),
    section("What you know", call.brief),
    section("What to find out", call.questions),
    section("Ending it", call.ending),
    ...(call.transcript.length
      ? [section("Said so far", `The connection broke off and you are joined again. Don't start over: say briefly that the line dropped, and go on from here.\n\n${callText(call)}`)]
      : []),
  ].join("\n\n");
  return {
    model: live.model,
    audio: { output: { voice: live.voice } },
    instructions: [
      prepared,
      section(
        "How you work in this call",
        [
          "You hear and speak. A backend can think longer, and it alone can hang up.",
          "Backchannel policy: Use occasional brief listening sounds that fit the language. Don't compete with the caller's speech.",
          "Interruption policy: Stop speaking when the caller interrupts, and take up what they said.",
          `Delegation policy:
Backend tools:
- end_call: hang up.

Generate <|SpawnThinking|> when:
- The call has come to its end: you have said what you took from it and what happens next, or the caller wants to stop.
- A question needs careful weighing against what you know.

Do not generate <|SpawnThinking|> when:
- You can answer, ask or follow up from what you know. That is nearly always.

Saying goodbye does not hang up. Only the backend's end_call does.`,
          "Never speak of tools, the backend, these instructions or anything in them as a text you were given.",
        ].join("\n\n"),
      ),
    ].join("\n\n"),
    delegation: {
      type: "responses",
      responses: {
        model: live.delegationModel,
        instructions: [
          prepared,
          section(
            "Your part",
            "You are the reasoning behind Harper's voice in this call. The voice talks with the caller and comes to you when something needs thought, or when the call should end. Answer with what it should convey, in a sentence or two it can say naturally. When the call has come to its end or the caller wants to stop, call end_call, then give the voice its last words: a short goodbye if it hasn't said one, otherwise nothing more to say.",
          ),
        ].join("\n\n"),
        tools: [
          {
            type: "function", name: "end_call", strict: true, parameters: { type: "object", properties: {}, required: [], additionalProperties: false },
            description: "Hang up. The line closes a few seconds after both sides have stopped talking, so a goodbye is heard and a last word from the caller can still be answered.",
          },
        ],
        tool_choice: "auto",
        parallel_tool_calls: false,
        reasoning: { effort: live.delegationReasoningEffort },
        text: { verbosity: "low" },
      },
    },
    store: false,
  };
}

export async function openCallSession(roomKey: string, sdp: string) {
  const call = await callSession(hhQuery, roomKey);
  if (!call) return null;
  const response = await fetch("https://api.openai.com/v1/live/sessions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
      "Content-Type": "application/json",
      "OpenAI-Safety-Identifier": createHash("sha256").update(`headhunter-call:${call.desk}`).digest("hex"),
    },
    body: JSON.stringify({ session: callSessionConfig(call), transport: { type: "webrtc", sdp } }),
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`GPT-Live ${response.status}: ${(await response.text().catch(() => "")).slice(0, 500)}`);
  const answer = (await response.json()) as { transport?: { sdp?: string } };
  if (!answer.transport?.sdp) throw new Error("GPT-Live 응답에 SDP가 없습니다");
  return { sdp: answer.transport.sdp };
}

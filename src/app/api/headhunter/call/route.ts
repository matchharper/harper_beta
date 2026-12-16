import { NextRequest, NextResponse } from "next/server";
import { getCareerLiveSessionConfig } from "@/lib/career/llm";
import { parseLiveSdpOffer } from "@/lib/career/liveSdp";
import { endHeadhunterCall, enterHeadhunterCall, openCallSession, OVERTIME_MINUTES } from "@/lib/headhunter/call.server";
import { hhQuery, hhTransaction } from "@/lib/headhunter/db.server";
import { CALL_ENDS, type CallEnd, callReport, type CallTurn } from "@/lib/headhunter/shared";
import { insertLiveLlmUsageLog } from "@/lib/llm/usageLogging";

export const runtime = "nodejs";
export const maxDuration = 60;

const KEY = /^[a-f0-9]{32}$/;
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * 통화의 두 화면이 부른다.
 *   key(상대가 받은 링크): look 통화가 어떤 상태인지, enter Harper를 Meet에 보내고 방 주소를 받는다
 *   room(Meet 안에서 도는 화면): report 나눈 말과 살아 있다는 소식, session 음성 세션, usage 쓴 양, end 끝
 */
export async function POST(req: NextRequest) {
  const input = (await req.json().catch(() => null)) as Record<string, any> | null;
  try {
    if (KEY.test(input?.key ?? "")) {
      if (input!.action === "enter") {
        const entered = await enterHeadhunterCall(input!.key);
        if (!entered) return json({ error: "not_found" }, 404);
        const open = entered.state === "go" || entered.state === "there";
        return json({ state: open ? "open" : entered.state, ...(open ? { meetUrl: entered.call.meet_url } : {}) });
      }
      const [call] = await hhQuery("select status, end_reason, minutes, planned_at, language from public.headhunter_calls where link_key = $1", [input!.key]);
      if (!call) return json({ error: "not_found" }, 404);
      const over = call.status === "ended" && ["finished", "time_limit"].includes(call.end_reason);
      return json({ state: call.status === "cancelled" ? "cancelled" : over ? "over" : "open", minutes: call.minutes, plannedAt: call.planned_at, korean: /^ko|한국/i.test(call.language) });
    }
    if (!KEY.test(input?.room ?? "")) return json({ error: "not_found" }, 404);
    const room = input!.room as string;
    if (input!.action === "report") {
      const turns = (Array.isArray(input!.turns) ? input!.turns : []).slice(0, 500).map((t: any): CallTurn => ({ who: t?.who === "harper" ? "harper" : "them", text: String(t?.text ?? "").slice(0, 20_000), at: String(t?.at ?? "").slice(0, 30) }));
      const call = await hhTransaction((query) => callReport(query, room, { from: Math.max(0, Number(input!.from) || 0), turns, live: input!.live === true }, new Date()));
      if (!call) return json({ over: true });
      return json({ said: call.transcript.length, here: Object.values(call.present), minutes: call.minutes, limit: call.minutes + OVERTIME_MINUTES, startedAt: call.started_at });
    }
    if (input!.action === "session") {
      const sdp = parseLiveSdpOffer(input!.sdp);
      if (!sdp) return json({ error: "invalid" }, 400);
      const session = await openCallSession(room, sdp);
      return session ? json(session) : json({ error: "closed" }, 409);
    }
    if (input!.action === "usage") {
      const [call] = await hhQuery("select id, desk from public.headhunter_calls where room_key = $1", [room]);
      if (!call) return json({ error: "not_found" }, 404);
      const live = getCareerLiveSessionConfig();
      const audio = typeof input!.seconds === "number";
      await insertLiveLlmUsageLog({
        usageKind: audio ? "audio" : "delegation", model: audio ? live.model : live.delegationModel, audioSeconds: audio ? input!.seconds : null,
        response: audio ? undefined : { usage: input!.usage }, meta: { label: `headhunter/call:${audio ? "audio" : "delegation"}`, headhunterCall: call.id, headhunterDesk: call.desk },
      });
      return json({ ok: true });
    }
    if (input!.action === "end" && Object.hasOwn(CALL_ENDS, input!.reason)) return json({ ok: await endHeadhunterCall(room, input!.reason as CallEnd) });
    return json({ error: "invalid" }, 400);
  } catch (error) {
    console.error(`[headhunter/call] ${input?.action ?? ""} failed`, error);
    return json({ error: "failed" }, 502);
  }
}

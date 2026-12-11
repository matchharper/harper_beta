import { after, NextRequest, NextResponse } from "next/server";
import { isThreadCode } from "@/lib/network/outreach/address";
import { recordPageEvent } from "@/lib/network/outreach/track.server";

export const runtime = "nodejs";

/** 링크를 미리 열어 보는 프로그램(메일 보안 검사, 미리 보기 봇). 사람의 방문으로 세지 않는다. */
const NOT_A_PERSON = /bot|crawl|spider|preview|scanner|headless|monitor/i;

/**
 * Harper가 보낸 메일 속 링크(/network?d=<코드>)로 들어온 사람의 방문·요청 버튼 기록. 페이지의 스크립트가 부른다
 * (src/lib/network/analytics.ts trackNetworkLink). 공개 주소라 코드가 가리키는 대화가 있을 때만 적고, 같은 대화의
 * 같은 일은 30분에 한 줄만 남는다. 기록은 응답 뒤에 한다.
 */
export async function POST(req: NextRequest) {
  const input = (await req.json().catch(() => null)) as { code?: unknown; event?: unknown } | null;
  const event = input?.event === "visit" || input?.event === "cta" ? input.event : null;
  const code = input?.code;
  if (event && isThreadCode(code) && !NOT_A_PERSON.test(req.headers.get("user-agent") ?? "")) {
    after(() => recordPageEvent(code, event).catch((error) => console.error("[network/track] failed", error)));
  }
  return new NextResponse(null, { status: 204 });
}

import { NextRequest, NextResponse } from "next/server";
import { HARPER_NAME } from "@/lib/headhunter/call.server";
import { hhQuery } from "@/lib/headhunter/db.server";
import { callPresence } from "@/lib/headhunter/shared";

export const runtime = "nodejs";

/** Recall이 알리는 Meet의 드나듦. 주소의 값(room_key)은 통화에 들어갈 때마다 새로 만들어 Recall에만 준다. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ room: string }> }) {
  const { room } = await params;
  if (!/^[a-f0-9]{32}$/.test(room)) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const event = (await req.json().catch(() => null)) as any;
  const participant = event?.data?.data?.participant;
  const here = event?.event === "participant_events.join";
  if ((here || event?.event === "participant_events.leave") && participant?.id !== undefined && participant.name !== HARPER_NAME)
    await callPresence(hhQuery, room, { id: String(participant.id), name: String(participant.name ?? "").slice(0, 100) }, here);
  return NextResponse.json({ ok: true });
}

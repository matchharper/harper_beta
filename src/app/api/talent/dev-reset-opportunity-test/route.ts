import { NextRequest, NextResponse } from "next/server";
import { getRequestUser } from "@/lib/supabaseServer";
import { getCareerDevSqlClient } from "@/lib/career/devSql";
import { CareerRoleResetConflict } from "@/lib/career/devWonderfulRoleReset";
import { resetOpportunityTest } from "@/lib/career/devOpportunityTestReset";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Local dev servers only, and only for test accounts (checked in the transaction).
export async function POST(req: NextRequest) {
  if (process.env.NODE_ENV === "production")
    return NextResponse.json({ error: "Unavailable" }, { status: 404 });
  try {
    const user = await getRequestUser(req);
    if (!user)
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const { conversationId } = (await req.json().catch(() => ({}))) as {
      conversationId?: string;
    };
    if (!conversationId)
      return NextResponse.json({ error: "conversationId is required" }, { status: 400 });
    const result = await getCareerDevSqlClient().begin(async (tx) => {
      await tx`set local statement_timeout = '15s'`;
      await tx`set local lock_timeout = '5s'`;
      return resetOpportunityTest(
        (sql, parameters = []) => tx.unsafe(sql, parameters),
        user.id,
        conversationId
      );
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    if (error instanceof CareerRoleResetConflict)
      return NextResponse.json({ error: error.message }, { status: 409 });
    console.error("[CareerDevOpportunityTestReset] failed", error);
    return NextResponse.json(
      { error: "추천 기록을 지우지 못했어요. 다시 시도해 주세요." },
      { status: 500 }
    );
  }
}

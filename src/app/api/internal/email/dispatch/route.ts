import { NextResponse } from "next/server";
import { dispatchEmailRuntimeJobs } from "@/lib/email/runtime/queue";
import { dispatchCareerAgentReplies } from "@/lib/career/agentReplyRecovery";
import { dispatchCareerAppPushes } from "@/lib/career/appPush.server";

export const runtime = "nodejs";
export const maxDuration = 60;
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const [email, career, appPush] = await Promise.allSettled([
    dispatchEmailRuntimeJobs(),
    dispatchCareerAgentReplies(),
    dispatchCareerAppPushes(),
  ]);
  if (email.status === "rejected") console.error("[email-runtime/dispatch]", email.reason);
  if (career.status === "rejected") console.error("[career-agent/dispatch]", career.reason);
  if (appPush.status === "rejected") console.error("[career-app-push/dispatch]", appPush.reason);
  const ok = email.status === "fulfilled" && career.status === "fulfilled" && appPush.status === "fulfilled";
  return NextResponse.json({
    ok,
    ...(email.status === "fulfilled" ? email.value : { error: "Email dispatch failed" }),
    careerReplies: career.status === "fulfilled" ? career.value : { error: "Career reply dispatch failed" },
    careerAppPushes: appPush.status === "fulfilled" ? appPush.value : { error: "Career app push dispatch failed" },
  }, { status: ok ? 200 : 500 });
}

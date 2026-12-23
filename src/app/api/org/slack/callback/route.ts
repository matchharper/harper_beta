import { NextRequest, NextResponse } from "next/server";
import { CONNECTIONS_AVAILABLE } from "@/lib/connections/types";
import {
  buildHarperSlackCallbackPath,
  completeHarperSlackOAuth,
  readHarperSlackRoomState,
  readHarperSlackStateReturnTo,
} from "@/lib/org/slackHarper";

/**
 * The install was started from a Career room (src/lib/connections/roomSlack.ts): it goes back to that room's page
 * with ?slack=connected | cancelled | error. The room's code is loaded here, so a workspace's install does not carry it.
 */
async function roomCallback(req: NextRequest, returnTo: string, code: string, state: string, slackError: string | null) {
  const [{ completeRoomSlackOAuth, roomSlackReturnPath }, { getTalentSupabaseAdmin }] = await Promise.all([
    import("@/lib/connections/roomSlack"), import("@/lib/talentOnboarding/admin"),
  ]);
  const back = (result: "connected" | "cancelled" | "error") => NextResponse.redirect(new URL(roomSlackReturnPath(returnTo, result), req.nextUrl.origin));
  if (slackError) return back(slackError === "access_denied" ? "cancelled" : "error");
  try {
    await completeRoomSlackOAuth(getTalentSupabaseAdmin(), { code, origin: req.nextUrl.origin, state });
    return back("connected");
  } catch (error) {
    console.error("[org/slack/callback:room]", error);
    return back("error");
  }
}

export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("code") ?? "";
  const state = req.nextUrl.searchParams.get("state") ?? "";
  const slackError = req.nextUrl.searchParams.get("error");
  let returnTo = "/org";

  const roomState = CONNECTIONS_AVAILABLE ? readHarperSlackRoomState(state) : null;
  if (roomState) return roomCallback(req, roomState.returnTo, code, state, slackError);

  try {
    returnTo = readHarperSlackStateReturnTo(state);
    if (slackError) {
      return NextResponse.redirect(
        new URL(
          buildHarperSlackCallbackPath({
            error:
              slackError === "access_denied"
                ? "Slack 연결이 취소되었습니다."
                : "Slack 연결을 완료하지 못했습니다.",
            result: "error",
            returnTo,
          }),
          req.nextUrl.origin
        )
      );
    }

    const completedReturnTo = await completeHarperSlackOAuth({
      code,
      origin: req.nextUrl.origin,
      state,
    });
    return NextResponse.redirect(
      new URL(
        buildHarperSlackCallbackPath({
          result: "connected",
          returnTo: completedReturnTo,
        }),
        req.nextUrl.origin
      )
    );
  } catch (error) {
    console.error("[org/slack/callback]", error);
    return NextResponse.redirect(
      new URL(
        buildHarperSlackCallbackPath({
          error: "Slack 연결에 실패했습니다. 다시 시도해 주세요.",
          result: "error",
          returnTo,
        }),
        req.nextUrl.origin
      )
    );
  }
}

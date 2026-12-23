import { careerMessageExcerpt } from "@/lib/career/messageExcerpt";
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/server";

/**
 * While open, the app's page reports every minute (useHarperAppDevice). A phone
 * whose last report is older than this counts as closed even without a close report.
 */
export const CAREER_APP_OPEN_SECONDS = 150;

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
/** Expo accepts at most 100 notifications per request. */
const EXPO_PUSH_BATCH = 100;

type ClaimedPush = {
  push_token: string;
  platform: string | null;
  user_id: string;
  message_id: number;
  content: string;
};

type ExpoTicket = {
  status: "ok" | "error";
  message?: string;
  details?: { error?: string };
};

/**
 * Sends each closed app the latest Harper chat message that came after it was
 * last open. Runs every minute from /api/internal/email/dispatch.
 */
export async function dispatchCareerAppPushes() {
  const admin = getTalentSupabaseAdmin() as any;
  const { data, error } = await admin.rpc("claim_career_app_pushes_v1", {
    p_open_seconds: CAREER_APP_OPEN_SECONDS,
  });
  if (error) throw error;
  const claimed = ((data ?? []) as ClaimedPush[])
    .map((row) => ({
      row,
      body: careerMessageExcerpt({ role: "assistant", content: row.content }),
    }))
    // A message that is only a card has nothing to read on the lock screen.
    .filter(({ body }) => body.length > 0);

  let sent = 0;
  let failed = 0;
  const unregistered: string[] = [];
  for (let start = 0; start < claimed.length; start += EXPO_PUSH_BATCH) {
    const batch = claimed.slice(start, start + EXPO_PUSH_BATCH);
    const response = await fetch(EXPO_PUSH_URL, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        ...(process.env.EXPO_ACCESS_TOKEN
          ? { Authorization: `Bearer ${process.env.EXPO_ACCESS_TOKEN}` }
          : {}),
      },
      body: JSON.stringify(
        batch.map(({ row, body }) => ({
          to: row.push_token,
          title: "Harper",
          body,
          sound: "default",
          data: { url: "/career", messageId: row.message_id },
        }))
      ),
    });
    const payload = (await response.json().catch(() => null)) as {
      data?: ExpoTicket[];
    } | null;
    if (!response.ok || !Array.isArray(payload?.data)) {
      failed += batch.length;
      console.error("[career-app-push] send failed", {
        status: response.status,
        count: batch.length,
      });
      continue;
    }
    payload.data.forEach((ticket, index) => {
      if (ticket.status === "ok") {
        sent += 1;
        return;
      }
      failed += 1;
      if (ticket.details?.error === "DeviceNotRegistered") {
        unregistered.push(batch[index].row.push_token);
      } else {
        console.error("[career-app-push] ticket error", {
          error: ticket.details?.error ?? ticket.message,
        });
      }
    });
  }

  if (unregistered.length > 0) {
    // The app was deleted or its notifications turned off.
    const { error: removeError } = await admin
      .from("career_app_devices")
      .delete()
      .in("push_token", unregistered);
    if (removeError)
      console.error("[career-app-push] could not remove devices", {
        error: removeError.message,
      });
  }
  return { claimed: claimed.length, sent, failed };
}

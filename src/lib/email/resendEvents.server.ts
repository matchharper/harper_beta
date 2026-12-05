import "server-only";

import { getSupabaseAdmin } from "@/lib/server/candidateAccess";
import { resendWebhookEventRow, type ResendEmailEventRow } from "./resendEvents";

type QueryResult = PromiseLike<{ error: { message?: string } | null }>;
type EventsTable = {
  upsert: (values: ResendEmailEventRow[], options: { onConflict: string; ignoreDuplicates: boolean }) => QueryResult;
};

function eventsTable() {
  const admin = getSupabaseAdmin() as unknown as { from: (name: string) => EventsTable };
  return admin.from("resend_email_events");
}

/**
 * Keeps rows in public.resend_email_events (resendEvents.ts). A row already there stays as it is: a webhook retry,
 * or a backfill over days the webhook already wrote, changes nothing.
 */
export async function saveResendEmailEvents(rows: ResendEmailEventRow[]): Promise<void> {
  if (!rows.length) return;
  const { error } = await eventsTable().upsert(rows, { onConflict: "email_id,type", ignoreDuplicates: true });
  if (error) throw new Error(`Resend 메일 기록을 저장하지 못했어요: ${error.message ?? "unknown"}`);
}

/**
 * The webhook's step for /ops 메일 현황: keeps a sent, bounced or complained event. True when it was kept or is not one
 * we keep; false when the write failed (logged; the caller decides whether Resend should retry).
 */
export async function recordResendWebhookEvent(event: unknown, svixId: string | null): Promise<boolean> {
  const row = resendWebhookEventRow(event);
  if (!row) return true;
  try {
    await saveResendEmailEvents([row]);
    return true;
  } catch (error) {
    console.error("[email-webhook] mail event record failed", {
      error: error instanceof Error ? error.message : String(error),
      type: row.type,
      svixId,
    });
    return false;
  }
}

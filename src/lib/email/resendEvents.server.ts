import "server-only";

import { getSupabaseAdmin } from "@/lib/server/candidateAccess";
import { resendWebhookEventRow, type ResendEmailEventRow } from "./resendEvents";

type QueryError = { code?: string; message?: string };
type QueryResult = PromiseLike<{ error: QueryError | null }>;
type EventsTable = {
  upsert: (
    values: Array<Omit<ResendEmailEventRow, "mail_kind"> & { mail_kind?: string | null }>,
    options: { onConflict: string; ignoreDuplicates: boolean },
  ) => QueryResult;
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
  const options = { onConflict: "email_id,type", ignoreDuplicates: true };
  let { error } = await eventsTable().upsert(rows, options);
  // Before the migration that adds mail_kind (20261207160000) the row is kept without it, so deploying the code first
  // loses no event; scripts/email/backfill-resend-mail-kind.sql fills the kind later.
  if (error && isMissingMailKindColumn(error)) {
    ({ error } = await eventsTable().upsert(rows.map(withoutMailKind), options));
  }
  if (error) throw new Error(`Resend 메일 기록을 저장하지 못했어요: ${error.message ?? "unknown"}`);
}

/** PostgREST's "column not in the schema cache" (PGRST204) or Postgres's undefined column (42703), about mail_kind. */
export function isMissingMailKindColumn(error: QueryError): boolean {
  return (error.code === "PGRST204" || error.code === "42703") && /mail_kind/.test(error.message ?? "");
}

function withoutMailKind(row: ResendEmailEventRow): Omit<ResendEmailEventRow, "mail_kind"> {
  const copy: Partial<ResendEmailEventRow> = { ...row };
  delete copy.mail_kind;
  return copy as Omit<ResendEmailEventRow, "mail_kind">;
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

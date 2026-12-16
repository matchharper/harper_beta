import "server-only";

import { parseGtmResendDeliveryEvent, type ResendDeliveryEventPayload } from "@/lib/contentsEngine/resendDelivery";
import { parseResendEmailOpenedEvent, type ResendEmailOpenedEventPayload } from "@/lib/email/openTracking";
import { mailKindTag } from "@/lib/email/resendEvents";
import { enqueueHeadhunterEvent, hhQuery, hhTransaction } from "./db.server";

/**
 * 헤드헌터가 보낸 메일의 반송·스팸 신고(Resend 웹훅). provider id로 메시지를 찾아 배달 상태를 고치고, 보낸 책상에
 * 알린다. 영구 반송이면 그 주소로 다시 보내도 닿지 않으니 책상이 다른 길을 찾도록 깨우고, 스팸 신고는 수신거부로 본다.
 */
export async function recordHeadhunterDelivery(payload: ResendDeliveryEventPayload): Promise<{ handled: boolean }> {
  // Every headhunter mail carries its kind as a Resend tag (headhunter/src/live/mail.ts, feedbackId.ts): any other
  // mail's event never reads the headhunter tables.
  const kind = mailKindTag((payload as { data?: { tags?: unknown } }).data?.tags);
  if (!kind?.includes("headhunter")) return { handled: false };
  const parsed = parseGtmResendDeliveryEvent(payload);
  if (!parsed.providerMessageId) return { handled: false };
  return hhTransaction(async (query): Promise<{ handled: boolean }> => {
    const [msg] = await query(
      "select id, desk, who, ts, delivery from public.headhunter_messages where provider_id = $1 and dir = 'out'",
      [parsed.providerMessageId],
    );
    if (!msg) return { handled: false };
    if (parsed.eventType === "email.delivery_delayed" || !parsed.permanent) return { handled: true };
    const status = parsed.eventType === "email.complained" ? "complained" : "bounced";
    if (status === "bounced") {
      if (msg.delivery === "bounced") return { handled: true };
      await query("update public.headhunter_messages set delivery = 'bounced', delivery_detail = $2 where id = $1", [
        msg.id, parsed.diagnosticCode.slice(0, 400) || "permanent bounce",
      ]);
    }
    const [kind, id] = String(msg.desk).split("/");
    const address = parsed.recipientEmail?.trim().toLowerCase();
    if (status === "bounced" && address) {
      // 닿지 않는 주소는 어느 책상에서든 버린다(소개 메일이면 후보의 주소일 수 있다). 다음 메일은 남은 주소로 가고,
      // 남은 주소가 없으면 보내기가 거절된다.
      await query("update public.headhunter_people set emails = array_remove(emails, $1) where $1 = any(emails)", [address]);
      await query(
        `update public.headhunter_searches set contacts = coalesce((select jsonb_agg(c) from jsonb_array_elements(contacts) c where lower(c->>'email') <> $1), '[]'::jsonb)
          where exists (select 1 from jsonb_array_elements(contacts) c where lower(c->>'email') = $1)`,
        [address],
      );
    }
    if (status === "complained") {
      // 스팸 신고는 두 번 알리지 않는다.
      const table = kind === "searches" ? "headhunter_searches" : "headhunter_people";
      const changed = await query(`update public.${table} set suppressed_at = $2, suppressed_reason = $3 where id = $1 and suppressed_at is null returning id`, [
        id, parsed.occurredAt, "marked Harper's email as spam",
      ]);
      if (!changed.length) return { handled: true };
    }
    await enqueueHeadhunterEvent(query, {
      desk: msg.desk, kind: "note", from: "the Harper system", quiet: status === "complained",
      text: status === "complained"
        ? `${msg.who} marked your email as spam. The system now refuses every message to them.`
        : `Your email to ${msg.who} bounced and did not arrive (${parsed.diagnosticCode.slice(0, 200) || "permanent failure"}). That address does not work.`,
    });
    return { handled: true };
  }).catch((error: { code?: string }) => {
    // 헤드헌터 표가 아직 없는 DB(migration 적용 전)에서는 이 메일이 헤드헌터의 것일 수 없다.
    if (error?.code === "42P01") return { handled: false };
    throw error;
  });
}

/** 헤드헌터가 보낸 메일을 처음 연 때(Resend의 email.opened). 책상은 깨우지 않는다. 점검 화면의 열람률이 읽는다. */
export async function recordHeadhunterOpened(payload: ResendEmailOpenedEventPayload): Promise<{ handled: boolean }> {
  const kind = mailKindTag((payload as { data?: { tags?: unknown } }).data?.tags);
  if (!kind?.includes("headhunter")) return { handled: false };
  const parsed = parseResendEmailOpenedEvent(payload);
  try {
    const rows = await hhQuery(
      "update public.headhunter_messages set opened_at = least(coalesce(opened_at, $2::timestamptz), $2::timestamptz) where provider_id = $1 and dir = 'out' returning id",
      [parsed.resendEmailId, parsed.openedAt],
    );
    return { handled: rows.length > 0 };
  } catch (error) {
    // 표나 칸이 아직 없는 DB(migration 적용 전)에서는 다른 처리기에 넘긴다.
    const code = (error as { code?: string })?.code;
    if (code === "42P01" || code === "42703") return { handled: false };
    throw error;
  }
}

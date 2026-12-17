import "server-only";

import { updateEmailJob } from "@/lib/email/runtime/store";
import { getHeader } from "@/lib/email/runtime/transport";
import { EmailPermanentError, nowIso, type EmailAdmin, type EmailRow, type ReceivedEmail } from "@/lib/email/runtime/types";
import { HEADHUNTER_UNSUBSCRIBE_SUBJECT, headhunterOtherRecipients, headhunterReplyAddresses, headhunterReplyToken } from "./address";
import { companyDomainOf } from "./companyDomain";
import { enqueueHeadhunterEvent, hhQuery, hhTransaction, ingestHeadhunterMessage, type Query } from "./db.server";

type Context = {
  admin: EmailAdmin; job: EmailRow; owner: string; inbound: EmailRow; received: ReceivedEmail;
  body: string; subject: string; sender: string; recipients: string[];
  /** 자동으로 보내진 메일이면 그 이유(email/runtime/transport.ts automaticEmailReason). */
  automated: string | null;
};

/** 보낸 사람 칸의 이름("Kim Lee <k@x>"의 Kim Lee). 없으면 주소의 앞부분. */
function senderName(from: unknown, sender: string) {
  const raw = String(from ?? "").trim();
  const name = raw.match(/^"?([^"<]+?)"?\s*</)?.[1]?.trim();
  return name || sender.split("@")[0];
}

/** 토큰이 가리키는 책상: 검색(회사) 또는 사람. */
export async function headhunterDeskByToken(query: Query, token: string) {
  const [search] = await query("select id, company, contacts, suppressed_at from public.headhunter_searches where reply_token = $1", [token]);
  if (search) return { kind: "search" as const, desk: `searches/${search.id}`, search };
  const [person] = await query("select id, name, emails, suppressed_at from public.headhunter_people where reply_token = $1", [token]);
  if (person) return { kind: "person" as const, desk: `people/${person.id}`, person };
  return null;
}

/** 수신거부: 그 책상에 더는 보내지 않고, 책상은 다음에 깰 때 그 사실을 본다. */
export async function suppressHeadhunterDesk(query: Query, token: string, how: string) {
  const target = await headhunterDeskByToken(query, token);
  if (!target) return null;
  const at = new Date().toISOString();
  const table = target.kind === "search" ? "headhunter_searches" : "headhunter_people";
  const id = target.desk.split("/")[1];
  const rows = await query(
    `update public.${table} set suppressed_at = $2, suppressed_reason = $3 where id = $1 and suppressed_at is null returning id`,
    [id, at, how],
  );
  if (rows.length) {
    const who = target.kind === "search" ? target.search.company : target.person.name;
    await enqueueHeadhunterEvent(query, {
      desk: target.desk, kind: "note", from: "the Harper system", quiet: true, at,
      text: `${who} unsubscribed (${how}). The system now refuses every message to them; nothing more will be sent.`,
    });
  }
  return target;
}

/**
 * 헤드헌터 답장 주소(hh+<토큰>@답장 도메인)로 온 메일. src/lib/email/runtime/reply.ts가 받는 주소를 보고 여기로 넘긴다.
 * 메시지와 사건을 headhunter_* 표에 넣으면 실행기가 그 책상을 깨운다. 끝난 job은 email_reply_jobs에
 * skipped(headhunter_reply_handled)로 남는다. 자동 메일도 여기까지 온다: 수신거부 버튼이 보내는 메일을 놓치지 않으려는 것이다.
 */
export async function processHeadhunterEmailReply(ctx: Context): Promise<void> {
  const finish = (reason: string) => updateEmailJob(ctx.admin, "reply", ctx.job.id, ctx.owner, {
    status: "skipped", skip_reason: reason, processed_at: nowIso(), locked_at: null, locked_by: null,
  });
  const addresses = headhunterReplyAddresses(ctx.recipients);
  // 소개 메일에 회사와 후보가 함께 답하면 주소가 하나다. 둘 이상이면 어느 대화인지 정할 수 없다.
  if (addresses.length !== 1) throw new EmailPermanentError(addresses.length ? "ambiguous_headhunter_reply_alias" : "headhunter_reply_alias_required");
  const token = headhunterReplyToken(addresses[0]);
  if (!token) throw new EmailPermanentError("invalid_headhunter_reply_alias");

  if (ctx.subject.trim().toLowerCase() === HEADHUNTER_UNSUBSCRIBE_SUBJECT) {
    const target = await suppressHeadhunterDesk(hhQuery, token, "the unsubscribe button in their mail program");
    return finish(target ? "headhunter_unsubscribed" : "headhunter_reply_alias_not_found");
  }
  if (ctx.automated) throw new EmailPermanentError(ctx.automated);
  const attachments = (ctx.received.attachments ?? []).map((item) => item.filename.trim()).filter(Boolean);
  if (!ctx.body && !attachments.length) return finish("empty_body");

  const handled = await hhTransaction(async (query) => {
    const target = await headhunterDeskByToken(query, token);
    if (!target) return false;
    const others = headhunterOtherRecipients(ctx.recipients, ctx.sender);
    const text = [ctx.body.slice(0, 20_000), attachments.length ? `[Attached: ${attachments.join(", ")}]` : ""].filter(Boolean).join("\n\n");
    const name = senderName(ctx.received.from, ctx.sender);
    let who = name;
    let party: "client" | "person" = "person";
    if (target.kind === "search") {
      party = "client";
      who = `${name} (${target.search.company})`;
      // 소개 메일의 답장은 후보가 써도 검색의 주소로 온다.
      const [candidate] = await query(
        `select p.name from public.headhunter_links l join public.headhunter_people p on p.id = l.person_id
          where l.search_id = $1 and $2 = any(select lower(e) from unnest(p.emails) e)`,
        [target.desk.split("/")[1], ctx.sender],
      );
      if (candidate) who = `${candidate.name} (the candidate, replying on the introduction)`;
      // 회사 도메인에서 쓴 사람과 함께 넣은 동료는 이 검색의 연락처가 된다: 다음 메일이 그들에게도 간다.
      const contacts: { name: string; email: string }[] = target.search.contacts ?? [];
      const domains = new Set(contacts.map((c) => companyDomainOf(c.email)).filter(Boolean));
      const known = new Set(contacts.map((c) => c.email.toLowerCase()));
      const add = [ctx.sender, ...others].filter((email) => {
        const domain = companyDomainOf(email);
        return !candidate && !known.has(email) && domain && domains.has(domain);
      });
      if (add.length) {
        const next = [...contacts, ...add.map((email) => ({ name: email === ctx.sender ? name : email.split("@")[0], email }))];
        await query("update public.headhunter_searches set contacts = $2 where id = $1", [target.desk.split("/")[1], JSON.stringify(next)]);
      }
    } else {
      // 모르는 주소에서 온 답은 그 사람이 쓴 것인지 알 수 없다(메일을 전달받은 동료일 수 있다).
      // 주소록에 더하지 않고, 누가 썼는지 그대로 적어 책상이 판단하게 한다. 다음 메일은 원래 주소로 간다.
      const emails: string[] = target.person.emails ?? [];
      const onFile = emails.map((e) => e.toLowerCase()).includes(ctx.sender);
      who = onFile ? target.person.name : `${name || ctx.sender} <${ctx.sender}>, writing from an address not on file for ${target.person.name}`;
    }
    await ingestHeadhunterMessage(query, {
      desk: target.desk, party, who, channel: "email", text, subject: ctx.subject.slice(0, 500), fromEmail: ctx.sender,
      to: ctx.recipients, cc: others,
      rfcMessageId: String(ctx.received.message_id ?? ctx.inbound.message_id ?? "").trim() || null,
      inReplyTo: getHeader(ctx.received.headers, "in-reply-to").trim() || null,
      providerId: String(ctx.inbound.provider_email_id ?? "") || null,
      dedupeKey: `email:${ctx.inbound.provider_email_id ?? ctx.inbound.id}`,
    });
    return true;
  });
  await finish(handled ? "headhunter_reply_handled" : "headhunter_reply_alias_not_found");
}

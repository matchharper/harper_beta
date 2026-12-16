import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { sendResendEmail } from "@/lib/email/send";
import { textToSimpleEmailHtml } from "@/lib/email/parse";
import { getConfiguredPublicSiteUrl } from "@/lib/siteUrl";
import { companyDomainOf } from "./companyDomain";
import { headhunterSlug, hhQuery, hhTransaction, ingestHeadhunterMessage, nextHeadhunterId } from "./db.server";
import { postHeadhunterTeamSlack } from "./slack.server";

/**
 * 회사가 /hire에서 쓴 요청. 적힌 주소가 그 회사의 것인지 확인하려고 확인 링크를 메일로 보내고, 링크를 누르면 검색(건)이
 * 열려 실행기(headhunter/)가 그 책상을 깨운다. 주소는 확인되지 않은 값이라, 남의 주소를 적어 Harper의 메일을
 * 쏟아붓지 못하게 주소마다, 접속지마다 한도를 둔다(/network 요청과 같은 크기).
 */
const LIMITS = { emailPerDay: 5, ipPerHour: 20 } as const;
const LINK_DAYS = 7;

export type IntakeError = "invalid_email" | "company_email_required" | "empty_request" | "too_long" | "too_many_requests";

const tokenHash = (token: string) => createHash("sha256").update(`headhunter-intake:${token}`).digest("hex");

export async function createHeadhunterIntake(input: {
  name: string; email: string; company: string; request: string; ipHash: string | null; localId: string | null;
}): Promise<{ ok: true } | { ok: false; error: IntakeError }> {
  const email = input.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: "invalid_email" };
  const domain = companyDomainOf(email);
  if (!domain) return { ok: false, error: "company_email_required" };
  const request = input.request.trim();
  if (!request) return { ok: false, error: "empty_request" };
  // 공개 페이지라 한 번에 받는 글의 크기를 둔다: 요청은 문서가 아니라 메일 한 통이다.
  if (request.length > 8000 || input.name.length > 120 || input.company.length > 200) return { ok: false, error: "too_long" };

  const [counts] = await hhQuery(
    `select count(*) filter (where lower(email) = $1 and created_at > now() - interval '1 day')::int as email,
            count(*) filter (where $2::text is not null and ip_hash = $2 and created_at > now() - interval '1 hour')::int as ip
       from public.headhunter_intakes where created_at > now() - interval '1 day'`,
    [email, input.ipHash],
  );
  if (counts.email >= LIMITS.emailPerDay || counts.ip >= LIMITS.ipPerHour) return { ok: false, error: "too_many_requests" };

  const token = randomBytes(24).toString("hex");
  const company = input.company.trim() || domain;
  const [row] = await hhQuery(
    `insert into public.headhunter_intakes (email, name, company, request, token_hash, ip_hash, local_id)
     values ($1, $2, $3, $4, $5, $6, $7) returning id`,
    [email, input.name.trim(), company, request, tokenHash(token), input.ipHash, input.localId],
  );
  const link = new URL("/hire/confirm", getConfiguredPublicSiteUrl());
  link.searchParams.set("t", token);
  const name = input.name.trim();
  const text = [
    `${name ? `${name}님, ` : ""}안녕하세요. Harper입니다.`,
    `${company}의 채용 요청을 받았어요. 아래 링크를 누르시면 이 주소가 확인되고, Harper가 요청을 읽고 이 주소로 답장드릴게요.`,
    link.toString(),
    `링크는 ${LINK_DAYS}일 동안 열려 있어요. 요청하신 적이 없다면 이 메일은 무시하셔도 됩니다.`,
    "Harper 드림",
  ].join("\n\n");
  // 링크 문단만 누를 수 있는 링크로 바꾼다. 나머지는 글 그대로다.
  const href = link.toString().replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  const html = textToSimpleEmailHtml(text).replace(`<p>${href}</p>`, `<p><a href="${href}">요청 확인하기</a></p>`);
  const sent = await sendResendEmail({
    to: email, subject: "Harper 채용 요청을 확인해 주세요", text, html,
    mailKind: "auth-headhunter-intake", idempotencyKey: `headhunter-intake:${row.id}`,
  });
  await hhQuery("update public.headhunter_intakes set mail_id = $2 where id = $1", [row.id, sent?.id ?? null]);
  return { ok: true };
}

/**
 * 확인 링크. 처음 누르면 검색을 열고 요청을 첫 메시지로 넣는다. 다시 눌러도 같은 검색이다.
 */
export async function confirmHeadhunterIntake(token: string): Promise<{ ok: true; company: string; email: string; fresh: boolean } | { ok: false; error: "invalid" | "expired" }> {
  if (!/^[a-f0-9]{48}$/.test(token)) return { ok: false, error: "invalid" };
  const result = await hhTransaction(async (query) => {
    const [intake] = await query("select * from public.headhunter_intakes where token_hash = $1 for update", [tokenHash(token)]);
    if (!intake) return { ok: false as const, error: "invalid" as const };
    if (intake.verified_at) return { ok: true as const, company: intake.company, email: intake.email, fresh: false };
    if (Date.now() - new Date(intake.created_at).getTime() > LINK_DAYS * 86_400_000) return { ok: false as const, error: "expired" as const };

    let id = headhunterSlug(intake.company) || headhunterSlug(intake.email.split("@")[1].split(".")[0]) || "search";
    const [taken] = await query("select 1 from public.headhunter_searches where id = $1", [id]);
    if (taken) id = `${id}-${(await nextHeadhunterId(query, "")).trim()}`;
    const at = new Date().toISOString();
    const contact = { name: intake.name || intake.email.split("@")[0], email: intake.email };
    await query(
      `insert into public.headhunter_searches (id, company, contacts, origin, intake_id, reply_token, created_at)
       values ($1, $2, $3, 'request', $4, $5, $6)`,
      [id, intake.company, JSON.stringify([contact]), intake.id, randomBytes(24).toString("hex").slice(0, 32), at],
    );
    const desk = `searches/${id}`;
    const who = `${contact.name} (${intake.company})`;
    const messageId = await ingestHeadhunterMessage(query, {
      desk, party: "client", who, channel: "email", text: intake.request, fromEmail: intake.email, at,
      meta: { via: "the request form on Harper's website; their address was confirmed by email" },
    });
    // ingestHeadhunterMessage가 넣은 사건은 'message'다. 첫 요청은 건을 여는 사건이라 'request'로 고친다.
    await query("update public.headhunter_events set kind = 'request' where message_id = $1", [messageId]);
    await query("update public.headhunter_intakes set verified_at = $2, search_id = $3 where id = $1", [intake.id, at, id]);
    return { ok: true as const, company: intake.company as string, email: intake.email as string, fresh: true, desk };
  });
  if (result.ok && result.fresh) {
    // 이 글이 건의 스레드가 된다. 뒤의 질문과 보고가 여기 이어지고, 팀의 답도 여기서 읽는다.
    try {
      const root = await postHeadhunterTeamSlack(
        `:inbox_tray: *헤드헌터 새 요청* · ${result.company} (${result.email})\n확인된 주소로 들어온 요청이에요. Harper가 곧 읽고 답장합니다. 이 스레드에 답하면 Harper가 읽고 이어서 일합니다.`,
      );
      if (root) await hhQuery("insert into public.headhunter_team_threads (desk, channel, ts) values ($1, $2, $3) on conflict (desk) do nothing", [result.desk, root.channel, root.ts]);
    } catch (error) {
      console.error("[headhunter/intake] slack failed", error);
    }
  }
  return result;
}

/**
 * AI 헤드헌터의 답장 주소. 실행기(headhunter/src/live/mail.ts)가 보내는 메일은 `Harper <hello@matchharper.com>`에서
 * 나가고, Reply-To가 `hh+<토큰>@<답장 도메인>`이다. 토큰은 검색(회사) 하나 또는 사람 하나를 가리킨다
 * (headhunter_searches.reply_token, headhunter_people.reply_token). 답장은 email_inbound_events → email_reply_jobs로
 * 들어와 runtime/reply.ts가 이 주소를 보고 ./inbound.server.ts로 넘긴다.
 */
export const HEADHUNTER_REPLY_LOCAL_PREFIX = "hh+";
const TOKEN = /^[a-z0-9]{16,64}$/;

export function headhunterReplyDomain(env: Record<string, string | undefined> = process.env) {
  return (env.EMAIL_REPLY_DOMAIN?.trim() || "reply.matchharper.com").toLowerCase();
}

const bareAddress = (address: string) => (address.match(/<([^<>\s]+)>\s*$/)?.[1] ?? address).trim().toLowerCase();

/** 받는 사람 목록에서 헤드헌터 답장 주소만 고른다(소문자, 중복 없이). */
export function headhunterReplyAddresses(addresses: readonly string[], domain = headhunterReplyDomain()) {
  return [...new Set(addresses.map(bareAddress).filter((a) => a.split("@")[1] === domain && a.startsWith(HEADHUNTER_REPLY_LOCAL_PREFIX)))];
}

export function headhunterReplyToken(address: string) {
  const token = address.trim().toLowerCase().split("@")[0]?.slice(HEADHUNTER_REPLY_LOCAL_PREFIX.length) ?? "";
  return TOKEN.test(token) ? token : null;
}

/** 첫 메일의 List-Unsubscribe mailto가 정하는 제목(실행기와 같다). */
export const HEADHUNTER_UNSUBSCRIBE_SUBJECT = "unsubscribe";

/** 받은 메일의 받는 사람·참조 가운데 보낸 사람과 Harper의 주소를 뺀 사람들. */
export function headhunterOtherRecipients(addresses: readonly string[], sender: string, domain = headhunterReplyDomain()) {
  const skip = new Set([bareAddress(sender), "hello@matchharper.com"]);
  return [...new Set(addresses.map(bareAddress))].filter((a) => a.includes("@") && !skip.has(a) && a.split("@")[1] !== domain);
}

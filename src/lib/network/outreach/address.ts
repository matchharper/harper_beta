/**
 * /network 대화의 답장 주소. Harper의 메일은 `Harper <hello@matchharper.com>`으로 나가고(src/lib/email/send.ts),
 * 답장은 Reply-To의 `network+<토큰>@<답장 도메인>`으로 돌아온다. 답장 도메인은 Resend가 받는 주소라
 * hello@ 메일함을 읽는 코드가 필요 없고, 토큰이 대화를 바로 가리켜 다른 메일(Career 답장, 회사 답장, 외부 후보
 * 초대 답장)과 섞이지 않는다. 받은 메일은 email_inbound_events → email_reply_jobs로 들어와 runtime/reply.ts가
 * 이 주소를 보고 ./inbound.server.ts로 넘긴다.
 */
export const NETWORK_REPLY_LOCAL_PREFIX = "network+";
const TOKEN = /^[a-z0-9]{16,64}$/;

export function networkReplyDomain(env: Record<string, string | undefined> = process.env) {
  return (env.EMAIL_REPLY_DOMAIN?.trim() || "reply.matchharper.com").toLowerCase();
}

export function networkReplyAddress(token: string, domain = networkReplyDomain()) {
  return `${NETWORK_REPLY_LOCAL_PREFIX}${token}@${domain}`;
}

// "Harper <network+…@…>"처럼 이름이 붙어 와도 주소만 본다.
const bareAddress = (address: string) => (address.match(/<([^<>\s]+)>\s*$/)?.[1] ?? address).trim().toLowerCase();

/** 받는 사람 목록에서 /network 대화의 답장 주소만 고른다(소문자, 중복 없이). */
export function networkReplyAddresses(addresses: readonly string[], domain = networkReplyDomain()) {
  return [...new Set(addresses.map(bareAddress)
    .filter((address) => address.split("@")[1] === domain && address.startsWith(NETWORK_REPLY_LOCAL_PREFIX)))];
}

/**
 * 받은 메일의 받는 사람·참조 가운데 보낸 사람과 Harper의 주소(보내는 주소, 답장 도메인)를 뺀 사람들.
 * 상대가 동료를 함께 넣어 보냈으면 Harper의 답도 그 사람들에게 간다(전체 답장).
 */
export function otherRecipients(addresses: readonly string[], args: { sender: string; harper: string }, domain = networkReplyDomain()) {
  const skip = new Set([bareAddress(args.sender), bareAddress(args.harper)]);
  return [...new Set(addresses.map(bareAddress))]
    .filter((address) => address.includes("@") && !skip.has(address) && address.split("@")[1] !== domain);
}

/** 답장 주소의 토큰. 모양이 맞지 않으면 null. */
export function networkReplyToken(address: string) {
  const token = address.trim().toLowerCase().split("@")[0]?.slice(NETWORK_REPLY_LOCAL_PREFIX.length) ?? "";
  return TOKEN.test(token) ? token : null;
}

/** 메일 속 링크의 코드(/network?d=<코드>). 직접 써 둔 초안의 코드(src/lib/network/drafts.ts)와 겹치지 않게 n으로 시작한다. */
const CODE = /^n[a-z0-9]{11}$/;
export function isThreadCode(value: unknown): value is string {
  return typeof value === "string" && CODE.test(value);
}

/** 첫 메일의 List-Unsubscribe mailto가 정하는 제목. 메일 프로그램의 수신거부 버튼이 이 제목으로 대화 주소에 메일을 보낸다. */
export const UNSUBSCRIBE_SUBJECT = "unsubscribe";

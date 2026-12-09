import { createHash, createHmac, randomInt, timingSafeEqual } from "node:crypto";

/**
 * Career sign-in codes for /career/join: six digits Harper makes and checks itself, so the screen can ask for six
 * boxes whatever length Supabase's own one-time codes have. Each mail is one `logs` row (type below, no user_id) that
 * holds the code's keyed hash and how many wrong tries it took; the verify route signs the person in only after the
 * code matches, so a typo'd address never becomes an account.
 */
export const TALENT_LOGIN_CODE_LOG_TYPE = "talent_login_code_sent";
export const TALENT_LOGIN_CODE_LENGTH = 6;
export const TALENT_LOGIN_CODE_TTL_MS = 10 * 60_000;
export const TALENT_LOGIN_CODE_MAX_ATTEMPTS = 5;

export type TalentLoginCodeMeta = {
  emailHash: string;
  ip: string | null;
  codeHash: string;
  attempts?: number;
  usedAt?: string | null;
};

export const hashTalentLoginEmail = (email: string) =>
  createHash("sha256").update(email).digest("hex");

const codeKey = () => {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error("SUPABASE_SERVICE_ROLE_KEY is required for sign-in codes");
  return key;
};

export const hashTalentLoginCode = (emailHash: string, code: string) =>
  createHmac("sha256", codeKey()).update(`talent-login-code:${emailHash}:${code}`).digest("hex");

export const makeTalentLoginCode = () =>
  String(randomInt(0, 10 ** TALENT_LOGIN_CODE_LENGTH)).padStart(TALENT_LOGIN_CODE_LENGTH, "0");

export const talentLoginCodeMatches = (expectedHash: string, emailHash: string, code: string) => {
  const actual = Buffer.from(hashTalentLoginCode(emailHash, code), "hex");
  const expected = Buffer.from(expectedHash, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
};

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Where a person with trouble signing in writes (the landing's 문의하기). */
const TALENT_LOGIN_HELP_EMAIL = "chris@matchharper.com";

/**
 * The /career/join code mail, in the language of the screen that asked for it: a white card on a light background
 * with a title, the code large in the middle, and where to write when something is wrong. Tables and inline styles,
 * so mail apps draw it the same.
 */
export function buildTalentLoginCodeEmail(args: { code: string; locale: "ko" | "en" }) {
  const en = args.locale === "en";
  const copy = en
    ? {
        subject: `[Harper] Your code: ${args.code}`,
        title: "Your Harper sign-in code",
        use: "Enter this code on the Harper screen. It works for 10 minutes.",
        ignore: "If you didn't ask for this, you can ignore this mail.",
        helpBefore: "If you have any trouble with your account, contact us at ",
        helpAfter: ".",
      }
    : {
        subject: `[Harper] 인증번호 ${args.code}`,
        title: "Harper 인증번호",
        use: "Harper 화면에 이 번호를 입력해 주세요. 10분 동안 쓸 수 있어요.",
        ignore: "요청하지 않으셨다면 이 메일은 무시해 주세요.",
        helpBefore: "계정에 문제가 있으면 언제든 ",
        helpAfter: "으로 연락 주세요.",
      };
  const font = "-apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo','Segoe UI',Roboto,'Noto Sans KR',sans-serif";
  const code = escapeHtml(args.code);
  return {
    subject: copy.subject,
    text: [copy.title, "", args.code, "", copy.use, copy.ignore, `${copy.helpBefore}${TALENT_LOGIN_HELP_EMAIL}${copy.helpAfter}`].join("\n"),
    html: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f3f6f8;">
<tr><td align="center" style="padding:40px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;background-color:#ffffff;border-radius:12px;">
<tr><td style="padding:40px 32px 36px;font-family:${font};color:#1f1f1f;word-break:keep-all;">
<p style="margin:0;text-align:center;font-size:20px;line-height:1.4;font-weight:500;color:#0092ff;">${escapeHtml(copy.title)}</p>
<p style="margin:24px 0 0;text-align:center;font-size:40px;line-height:1.2;font-weight:600;letter-spacing:6px;color:#1f1f1f;">${code}</p>
<p style="margin:24px 0 0;text-align:center;font-size:14px;line-height:1.6;color:#4a4a4a;">${escapeHtml(copy.use)}</p>
<p style="margin:28px 0 0;padding-top:20px;border-top:1px solid #eceff2;font-size:13px;line-height:1.7;color:#6b6b6b;">${escapeHtml(copy.ignore)}<br>${escapeHtml(copy.helpBefore)}<a href="mailto:${TALENT_LOGIN_HELP_EMAIL}" style="color:#0092ff;text-decoration:underline;">${TALENT_LOGIN_HELP_EMAIL}</a>${escapeHtml(copy.helpAfter)}</p>
</td></tr>
</table>
</td></tr>
</table>`,
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The address a Harper candidate mail went to (a sent candidate mail within GTM_INVITE_VALID_MS), for
 * /career/join?gtm=<mail id>: its email step opens with this address filled in (`/api/gtm/invite-email`).
 */
export async function readGtmMailRecipient(mailId: unknown): Promise<string | null> {
  const id = String(mailId ?? "");
  if (!UUID.test(id)) return null;
  const { getSupabaseAdmin } = await import("@/lib/server/candidateAccess");
  const { GTM_INVITE_VALID_MS } = await import("@/lib/gtmPlays/invitePage.server");
  const { gtmMailWentOut } = await import("@/lib/gtmPlays/shared");
  const { data, error } = await (getSupabaseAdmin() as unknown as { from: (name: string) => any })
    .from("gtm_mails")
    .select("to_email,audience,status,provider_message_id,created_at")
    .eq("id", id)
    .maybeSingle();
  if (error || !data) return null;
  const row = data as { to_email: string | null; audience: string; status: string; provider_message_id: string | null; created_at: string };
  if (row.audience !== "candidate" || !gtmMailWentOut(row)) return null;
  if (Date.now() - Date.parse(row.created_at) > GTM_INVITE_VALID_MS) return null;
  const email = String(row.to_email ?? "").trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

/** kh****@gmail.com: enough to recognise one's own address. */
export const maskTalentLoginEmail = (email: string) => {
  const [local, domain] = email.split("@");
  if (!domain) return email;
  const shown = local.slice(0, Math.min(2, Math.max(1, local.length - 1)));
  return `${shown}${"*".repeat(Math.max(2, local.length - shown.length))}@${domain}`;
};

import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { textToSimpleEmailHtml } from "@/lib/email/parse";
import { sendResendEmail } from "@/lib/email/send";
import { hhTransaction } from "@/lib/headhunter/db.server";
import { confirmDoc, counterpart, type Doc, openDoc, saveDoc, shareDoc } from "@/lib/headhunter/shared";
import { getConfiguredPublicSiteUrl } from "@/lib/siteUrl";

export const runtime = "nodejs";

/** 받은 사람의 브라우저를 알아보는 쿠키. 어느 문서를 열 수 있는지는 문서 쪽(headhunter_docs.browsers)에 적힌다. */
const COOKIE = "hh_doc";

const view = (access: "owner" | "shared", doc: Doc) => ({
  access, title: doc.title, body: doc.body, version: doc.version, savedAt: new Date(doc.updated_at).toISOString(),
  ...(access === "owner" ? { shared: doc.shared, shareKey: doc.share_key } : {}),
});

/**
 * /doc/<key>: Harper가 보낸 문서를 열고, 저장하고, 공유 범위를 바꾼다. 누가 무엇을 할 수 있는지는 요청마다 링크와 쿠키로 다시 본다.
 * 메일 검사기가 링크를 열어도 아무 일이 없도록 여는 것도 POST다.
 */
export async function POST(req: NextRequest) {
  const input = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const key = typeof input?.key === "string" ? input.key : "";
  if (!input || !/^[a-f0-9]{32}$/.test(key)) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const known = req.cookies.get(COOKIE)?.value ?? "";
  const browser = /^[a-f0-9]{48}$/.test(known) ? known : randomBytes(24).toString("hex");
  const confirm = typeof input.confirm === "string" && /^[a-f0-9]{32}$/.test(input.confirm) ? input.confirm : null;
  const now = new Date();
  try {
    const done = await hhTransaction(async (query) => {
      const opened = await openDoc(query, key, browser, confirm, now);
      if (!opened) return { status: 404, body: { error: "not_found" } };
      const { access, doc } = opened;
      if (input.action === "confirm") {
        if (access !== "confirm") return { status: 200, body: { ok: true } };
        const { emails } = await counterpart(query, doc.desk);
        if (!emails.length) return { status: 409, body: { error: "no_address" } };
        const token = await confirmDoc(query, doc, now);
        return { status: 200, body: { ok: true }, mail: token ? { token, emails, title: doc.title, korean: input.language !== "en" } : null };
      }
      if (access === "confirm") return { status: 200, body: { access } };
      if (input.action === "save") {
        if (typeof input.body !== "string" || !Number.isInteger(input.version)) return { status: 400, body: { error: "invalid" } };
        const result = await saveDoc(query, doc.id, { body: input.body, version: input.version as number, shared: access === "shared" }, now);
        return result ? { status: 200, body: { ...view(access, result.doc), saved: result.saved } } : { status: 413, body: { error: "too_long" } };
      }
      if (input.action === "share") {
        if (access !== "owner" || typeof input.shared !== "boolean") return { status: 403, body: { error: "not_allowed" } };
        return { status: 200, body: view(access, await shareDoc(query, doc.id, input.shared)) };
      }
      return { status: 200, body: view(access, doc) };
    });
    if ("mail" in done && done.mail) {
      const { token, emails, title, korean } = done.mail;
      const link = new URL(`/doc/${key}`, getConfiguredPublicSiteUrl());
      link.hash = token;
      const text = korean
        ? [`안녕하세요. Harper입니다.`, `"${title}" 문서를 열 수 있는 링크예요. 문서를 보려는 기기에서 눌러 주세요.`, link.toString(), "링크는 한 시간 동안 쓸 수 있어요. 직접 요청하지 않으셨다면 이 메일은 무시하셔도 됩니다.", "Harper 드림"].join("\n\n")
        : [`Hi, this is Harper.`, `Here is the link to "${title}". Open it on the device where you want to read the document.`, link.toString(), "It works for an hour. If you didn't ask for it, you can ignore this mail.", "Harper"].join("\n\n");
      await Promise.all(
        emails.map((to) =>
          sendResendEmail({
            to, subject: korean ? "문서 열기" : "Open your document", text,
            html: textToSimpleEmailHtml(text).replace(`<p>${link}</p>`, `<p><a href="${link}">${korean ? "문서 열기" : "Open the document"}</a></p>`),
            mailKind: "auth-headhunter-doc", idempotencyKey: `headhunter-doc:${token.slice(0, 8)}:${to}`,
          }),
        ),
      );
    }
    const response = NextResponse.json(done.body, { status: done.status, headers: { "Cache-Control": "no-store" } });
    if (done.status !== 404) response.cookies.set(COOKIE, browser, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 365 });
    return response;
  } catch (error) {
    console.error("[headhunter/doc] failed", error);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
}

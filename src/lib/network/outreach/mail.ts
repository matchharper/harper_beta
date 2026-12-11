import { buildReplySubject } from "@/lib/email/parse";
import { mailOutLive, type NetworkEvent } from "./types";

/**
 * /network 메일의 모양을 정하는 순수 함수. 문장은 Harper(모델)가 쓰고, 코드는 그 글을 그대로 메일로 옮긴다:
 * 문단과 줄바꿈, 링크, 제목 잇기, 메일 프로그램이 한 대화로 묶게 하는 헤더.
 */

const escapeHtml = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// 주소에 쓰이는 ASCII 문자만 잇는다: 주소 바로 뒤에 붙은 한글 조사("…?d=abc에서")가 링크에 들어가지 않는다.
const URL_IN_TEXT = /https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+/g;
const TRAILING = /[.,;:!?)\]'"]+$/;

function linkify(text: string): string {
  let out = "";
  let last = 0;
  for (const match of text.matchAll(URL_IN_TEXT)) {
    const url = match[0].replace(TRAILING, "");
    const start = match.index ?? 0;
    out += `${escapeHtml(text.slice(last, start))}<a href="${escapeHtml(url)}">${escapeHtml(url)}</a>`;
    last = start + url.length;
  }
  return out + escapeHtml(text.slice(last));
}

/** 일반 글을 메일 HTML로: 빈 줄은 문단, 줄바꿈은 그대로, 주소는 링크. 꾸밈은 넣지 않는다(사람이 쓴 메일처럼 보이게). */
export function mailHtml(text: string): string {
  return text.replace(/\r\n/g, "\n").split(/\n{2,}/).map((part) => part.trim()).filter(Boolean)
    .map((part) => `<p>${linkify(part).replace(/\n/g, "<br>")}</p>`).join("");
}

const isMail = (event: NetworkEvent) => event.type === "mail_in" || mailOutLive(event);

/** 지금까지 오간 메일의 Message-ID로 만든 In-Reply-To · References. 받는 쪽 메일 프로그램이 한 대화로 묶는다. */
export function threadingHeaders(events: readonly NetworkEvent[]): Record<string, string> {
  const ids = [...new Set(events.filter(isMail)
    .map((event) => (typeof event.meta.messageId === "string" ? event.meta.messageId.trim() : "")).filter(Boolean))];
  if (!ids.length) return {};
  return { "In-Reply-To": ids[ids.length - 1], References: ids.slice(-50).join(" ") };
}

/** 대화에 메일이 이미 있으면 그 제목을 잇고(Re:), 없으면 Harper가 쓴 제목을 쓴다. */
export function threadSubject(events: readonly NetworkEvent[], written: string): string {
  const last = events.filter((event) => isMail(event) && event.subject?.trim()).at(-1);
  return last?.subject ? buildReplySubject(last.subject) : written.replace(/\s+/g, " ").trim() || "Harper";
}

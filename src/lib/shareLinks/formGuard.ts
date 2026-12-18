/**
 * #1 후보자 링크: the review form of an application always offers 'Harper 후보 요약 링크 넣기' (Shaun 11/18: in the first
 * days 2 of 5 application mails went out without the box ever being offered). The application guide asks the writer to
 * add it; this adds it in code when a form looks like an application and the box is missing: a document (a résumé) sent
 * to a company address (an application mail), a form tied to a browser session (a web application being prepared), or
 * the start form of delegated applications (roles plus submit_scope, save_login or apply_postings).
 * Checked by default like the other boxes; the user can uncheck it. Asked once: a web application's review form is not
 * given a second box when the start form for its roles already offered one (that answer decides the link). Pure.
 */
import type { CareerFormDraft } from "@/lib/career/forms/schema";

export const PROFILE_LINK_BOX_LABEL = "Harper 후보 요약 링크 넣기";
export const PROFILE_LINK_BOX_DESCRIPTION =
  "회사가 가입 없이 볼 수 있는 내 요약 링크(경력·이 공고에 맞는 이유, 희망 연봉 제외)를 지원서에 넣어요. 메일이면 서명 아래 P.S. 한 줄로 붙어요. 하퍼 링크와 함께 지원하면 합격 가능성이 높아져요.";

/** The 'Harper 후보 요약 링크 넣기' box, however the writer worded it: told apart by its label. */
export function isProfileLinkBox(item: { label: string }): boolean {
  return item.label.includes("후보 요약 링크") || /candidate summary link/i.test(item.label);
}

/** Mailbox providers people use for themselves: an address there is never a company's. */
const PERSONAL_DOMAINS = new Set([
  "gmail.com", "googlemail.com", "naver.com", "daum.net", "hanmail.net", "kakao.com", "nate.com", "outlook.com",
  "hotmail.com", "live.com", "yahoo.com", "icloud.com", "me.com", "proton.me", "protonmail.com",
]);

const EMAIL = /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)/g;

/** Every text a form shows: labels, descriptions and string values of its items. */
function formTexts(form: Pick<CareerFormDraft, "title" | "items">): string[] {
  const texts = [form.title ?? ""];
  for (const item of form.items) {
    texts.push(item.label, item.description ?? "");
    if (typeof item.content === "string") texts.push(item.content);
    else for (const value of Object.values(item.content)) if (typeof value === "string") texts.push(value);
  }
  return texts;
}

/** Whether the form sends a document to an address on a company's domain (an application mail). */
export function looksLikeApplicationMail(form: Pick<CareerFormDraft, "title" | "items">): boolean {
  if (!form.items.some((item) => item.type === "document" || item.type === "resume")) return false;
  return hasCompanyAddress(form);
}

/** Whether the form reviews a web application: it is tied to a browser session (use_browser prepare). */
export function looksLikeWebApplication(form: Pick<CareerFormDraft, "relatedRefs">): boolean {
  return (form.relatedRefs ?? []).some((ref) => ref.type === "browser_session");
}

/** Item ids only the start form of delegated applications carries (handbooks/application.ts). */
export const APPLICATION_START_ITEM_IDS = ["submit_scope", "save_login", "apply_postings"];

/**
 * Whether the form starts applications: tied to roles and carrying the delegation scope (submit_scope), the
 * saved-login choice (save_login) or the postings list (apply_postings). A delegated application may submit with no
 * review form, so this form's box decides the link.
 */
export function looksLikeApplicationStart(form: Pick<CareerFormDraft, "items" | "relatedRefs">): boolean {
  return (form.relatedRefs ?? []).some((ref) => ref.type === "role")
    && form.items.some((item) => APPLICATION_START_ITEM_IDS.includes(item.id));
}

/**
 * Whether approving this form submits the applications it lists: Harper says so (message tool form_submits, 2026-12-18),
 * or, for forms shown before that, it carries its postings (apply_postings, application skill 2026-12-01). The earlier flow's start form, which also asked
 * how far it was handed over (submit_scope), could ask to look again first.
 */
export function approvalSubmitsApplication(form: Pick<CareerFormDraft, "items" | "relatedRefs" | "submits">): boolean {
  if (form.submits) return true;
  return (form.relatedRefs ?? []).some((ref) => ref.type === "role")
    && form.items.some((item) => item.id === "apply_postings") && !form.items.some((item) => item.id === "submit_scope");
}

function hasCompanyAddress(form: Pick<CareerFormDraft, "title" | "items">): boolean {
  for (const text of formTexts(form)) {
    for (const match of text.matchAll(EMAIL)) {
      const domain = match[1].toLowerCase();
      if (!PERSONAL_DOMAINS.has(domain)) return true;
    }
  }
  return false;
}

/** Whether the form reviews a web application only (not a mail, not a start form): the case a start form can decide. */
export function looksLikeWebApplicationReview(form: Pick<CareerFormDraft, "title" | "items" | "relatedRefs">): boolean {
  return looksLikeWebApplication(form) && !looksLikeApplicationStart(form) && !looksLikeApplicationMail(form);
}

/**
 * The form with the box added when it looks like an application mail and has none (matched by its label), or the
 * same form. `added` says whether it was added, so the writer can be told. `startFormOffersLink`: a start form for
 * this web application's roles already offered the box, so its review form gets none.
 */
export function withProfileLinkBox<T extends Pick<CareerFormDraft, "kind" | "title" | "items" | "relatedRefs">>(form: T,
  options: { startFormOffersLink?: boolean } = {}): { form: T; added: boolean } {
  if (form.kind !== "form" || !(looksLikeApplicationMail(form) || looksLikeWebApplication(form) || looksLikeApplicationStart(form)))
    return { form, added: false };
  if (options.startFormOffersLink && looksLikeWebApplicationReview(form)) return { form, added: false };
  if (form.items.some(isProfileLinkBox)) return { form, added: false };
  const ids = new Set(form.items.map((item) => item.id));
  let id = "harper_candidate_link";
  for (let n = 2; ids.has(id); n += 1) id = `harper_candidate_link_${n}`;
  const box = { id, label: PROFILE_LINK_BOX_LABEL, description: PROFILE_LINK_BOX_DESCRIPTION, type: "checkbox", content: { value: true } };
  return { form: { ...form, items: [...form.items, box] }, added: true };
}

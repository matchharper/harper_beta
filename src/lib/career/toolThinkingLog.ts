import { careerT } from "@/lib/career/translatedCareerMessage";
import { getCareerLanguageSettingToolStatus } from "@/lib/talentOnboarding/languageSettingTool";

/** A browser run for an application, reading or filling its form or submitting it (`browser` is use_browser's new name). */
export function isCareerApplicationBrowserRun(
  toolName: string,
  input?: Record<string, unknown>
) {
  return (toolName === "use_browser" || toolName === "browser") && input?.action === "run";
}

/** A browser run that reads an application form, not one that submits it (use_browser's execute, Harper's submit). */
export function isCareerApplicationCheckTool(
  toolName: string,
  input?: Record<string, unknown>
) {
  return isCareerApplicationBrowserRun(toolName, input) && input?.mode !== "execute" && input?.submit !== true;
}

export function getCareerToolStartThinkingLog(
  toolName: string,
  locale?: string | null,
  input?: Record<string, unknown>
) {
  switch (toolName) {
    case "use_browser":
    case "browser":
      return isCareerApplicationCheckTool(toolName, input)
        ? careerT(locale, "career.application.browser.checking", "지원 정보 확인 중...")
        : "";
    case "update_language_setting":
      return getCareerLanguageSettingToolStatus(input?.language);
    // update_settings (Harper) changes the language, profile sharing or blocked companies.
    case "update_settings":
      return input?.language !== undefined && input.profile_sharing === undefined && input.blocked_companies === undefined
        ? getCareerLanguageSettingToolStatus(input.language)
        : careerT(locale, "career.chat.tool.update_setting.start", "추천 발송 설정을 업데이트하고 있습니다.");
    case "update_setting":
      return careerT(
        locale,
        "career.chat.tool.update_setting.start",
        "추천 발송 설정을 업데이트하고 있습니다."
      );
    case "update_profile":
    case "update_talent_profile":
      return careerT(
        locale,
        "career.chat.tool.update_talent_profile.start",
        "프로필 정보를 업데이트하고 있습니다."
      );
    case "list_documents":
      return careerT(
        locale,
        "career.chat.tool.list_documents.start",
        "저장된 문서를 확인하고 있습니다."
      );
    case "read_document":
      return careerT(
        locale,
        "career.chat.tool.read_document.start",
        "문서 내용을 확인하고 있습니다."
      );
    case "upsert_document":
      return careerT(
        locale,
        "career.chat.tool.update_document.start",
        "문서 정보를 업데이트하고 있습니다."
      );
    case "open_url": {
      const host = [...new Set((Array.isArray(input?.url) ? input.url : [input?.url]).map(urlHost).filter(Boolean))].join(", ");
      return host
        ? careerT(locale, "career.chat.tool.open_url.host", "{host} 읽는 중", {
            values: { host },
          })
        : careerT(
            locale,
            "career.chat.tool.open_url.start",
            "공유된 링크 내용을 확인하고 있습니다."
          );
    }
    case "web_search": {
      const query =
        typeof input?.query === "string"
          ? input.query.replace(/\s+/g, " ").trim().slice(0, 80)
          : "";
      return query
        ? careerT(
            locale,
            "career.chat.tool.web_search.query",
            '"{query}" 검색 중',
            {
              values: { query },
            }
          )
        : "";
    }
    case "internal_role_priority_review":
      return careerT(
        locale,
        "career.chat.tool.internal_role_priority_review.start",
        "관심 있는 내부 기회를 확인하고 있습니다."
      );
    case "record_internal_fit_reevaluation_information":
    case "request_internal_role_reconsideration":
      return careerT(
        locale,
        "career.chat.tool.record_internal_fit_reevaluation_information.start",
        "추가로 알려주신 정보를 반영하고 있습니다."
      );
    case "contact_company":
      return input?.introduce === true
        ? say(locale, "회사에 소개를 보내고 있어요", "Introducing you to the company")
        : careerT(
            locale,
            "career.chat.tool.record_company_request_response.start",
            "회사에 전할 답변을 정리하고 있습니다."
          );
    default:
      return harperToolStatus(toolName, locale, input ?? {});
  }
}

/** Shown when the model leaves out _uiStatusMessage: what a Harper tool call does, in the person's words. */
function say(locale: string | null | undefined, ko: string, en: string) {
  return String(locale ?? "").toLowerCase().startsWith("en") ? en : ko;
}

function pathOf(input: Record<string, unknown>) {
  const value = Array.isArray(input.paths) ? input.paths[0] : input.path;
  return typeof value === "string" ? value.trim().replace(/^\/+/, "") : "";
}

function harperToolStatus(toolName: string, locale: string | null | undefined, input: Record<string, unknown>) {
  const path = pathOf(input);
  switch (toolName) {
    case "read": {
      // Method and offloaded-result reads are Harper's own bookkeeping, not work the person follows.
      if (/^(skills|tool-results)\//.test(path)) return "";
      if (path.startsWith("records/recommendations")) return say(locale, "지난 추천과 반응을 보고 있어요", "Looking at past recommendations");
      if (path.startsWith("records/applications")) return say(locale, "진행 중인 지원을 확인하고 있어요", "Checking applications in progress");
      if (path.startsWith("records/messages")) return say(locale, "회사와 주고받은 메시지를 보고 있어요", "Reading messages with companies");
      if (path.startsWith("records/")) return say(locale, "지난 기록을 보고 있어요", "Looking through past records");
      if (/^(notes|goals|searches)\//.test(path)) return say(locale, "지난 작업 기록을 보고 있어요", "Reviewing earlier work");
      if (path.startsWith("companies/")) return say(locale, "회사 기록을 보고 있어요", "Reading company notes");
      if (/^(documents|profiles)\//.test(path) || path === "profile.md") return say(locale, "자료를 읽고 있어요", "Reading your materials");
      if (path.startsWith("mail/")) return say(locale, "메일을 읽고 있어요", "Reading your mail");
      if (path.startsWith("calendar/") || path === "appointments.md") return say(locale, "일정을 확인하고 있어요", "Checking your schedule");
      return say(locale, "알고 있는 내용을 확인하고 있어요", "Checking what I know");
    }
    case "write":
    case "edit": {
      if (path === "USER.md") return say(locale, "말씀하신 내용을 기록하고 있어요", "Noting what you told me");
      if (path === "action_items.md" || path === "home.md") return say(locale, "할 일을 정리하고 있어요", "Updating your next steps");
      if (path.startsWith("companies/")) return say(locale, "회사 기록을 정리하고 있어요", "Updating company notes");
      if (path.startsWith("documents/")) return say(locale, "문서를 다듬고 있어요", "Working on the document");
      return say(locale, "작업 기록을 남기고 있어요", "Keeping notes on this work");
    }
    case "search":
      return say(locale, "지난 기록에서 찾아보고 있어요", "Searching past records");
    case "search_opportunities": {
      const titles = (Array.isArray(input.titles) ? input.titles : []).filter((t): t is string => typeof t === "string").slice(0, 2);
      const about = typeof input.about === "string" ? input.about.trim().slice(0, 60) : "";
      if (titles.length) return say(locale, `${titles.join(", ")} 쪽 기회를 찾고 있어요`, `Looking for ${titles.join(", ")} openings`);
      if (about) return say(locale, `이런 일을 하는 회사를 찾고 있어요: ${about}`, `Looking for companies: ${about}`);
      return say(locale, "맞는 기회를 찾고 있어요", "Looking for opportunities");
    }
    case "get_role_context":
      return say(locale, "공고 내용을 살펴보고 있어요", "Reading the postings");
    case "read_companies":
      return say(locale, "회사 정보를 살펴보고 있어요", "Looking into the companies");
    case "upsert_opportunities":
      return say(locale, "기회 목록에 정리하고 있어요", "Adding to your opportunities");
    case "upsert_company":
      return say(locale, "알아낸 회사 정보를 저장하고 있어요", "Saving what I learned about the company");
    case "save_job_posting":
      return say(locale, "공고를 저장하고 있어요", "Saving the posting");
    case "follow_company":
      return say(locale, "회사 소식을 챙기도록 해 두고 있어요", "Following the company");
    case "send_as_user":
      return input.kind === "calendar"
        ? say(locale, "일정을 등록하고 있어요", "Adding it to your calendar")
        : say(locale, "메일을 보내고 있어요", "Sending the email");
    case "schedule":
      return say(locale, "다음에 할 일을 예약하고 있어요", "Scheduling the follow-up");
    case "delegate":
      return say(locale, "길게 걸릴 조사를 따로 맡기고 있어요", "Starting a longer piece of research");
    case "manage_action_items":
      return say(locale, "할 일을 정리하고 있어요", "Updating your next steps");
    default:
      return "";
  }
}

function urlHost(value: unknown) {
  if (typeof value !== "string") return "";
  try {
    return new URL(value).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

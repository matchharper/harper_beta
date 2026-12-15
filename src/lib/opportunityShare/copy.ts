import type { ResolvedLocale } from "@/i18n/localeResolution";

/** The share page's words (/o/<token>), as /jobs keeps its own (officialJobs/copy.ts). */
const COPY = {
  ko: {
    eyebrowRole: "공유받은 공고",
    eyebrowCompany: "공유받은 회사",
    sharerNote: "내가 공유한 링크예요. 받는 사람에게는 내 이름이 보이지 않아요.",
    closed: "마감된 공고예요.",
    closedDetail: "Harper에서 비슷한 기회를 찾아볼 수 있어요.",
    invalidTitle: "링크를 열 수 없어요",
    invalidDetail: "주소가 잘못됐거나 더 이상 볼 수 없는 기회예요.",
    ctaSignup: "Harper에서 나에게 맞는 기회 받기",
    ctaSignupNote: "가입하면 이 공고가 Harper에서 바로 열려요.",
    ctaSignupNoteCompany: "가입하면 이 회사가 Harper에서 바로 열려요.",
    ctaOpen: "Harper에서 열기",
    ctaHome: "Harper로 가기",
    posting: "원문 공고 보기",
    homepage: "회사 홈페이지",
    summary: "공고 내용",
    facts: { location: "근무지", workMode: "근무 형태", employment: "고용 형태", salary: "연봉", size: "규모", hq: "본사", founded: "설립" },
    founded: (year: number) => `${year}년`,
    harperLine: "Harper는 대화로 경력과 원하는 점을 파악해, 잘 맞는 회사와 역할을 찾아 소개해요.",
    titleSuffix: "Harper",
    invalidPageTitle: "링크를 열 수 없어요 | Harper",
  },
  en: {
    eyebrowRole: "Shared with you",
    eyebrowCompany: "Shared with you",
    sharerNote: "You shared this link. People who open it don't see your name.",
    closed: "This posting has closed.",
    closedDetail: "Harper can find you similar opportunities.",
    invalidTitle: "This link can't be opened",
    invalidDetail: "The address is wrong, or the opportunity is no longer available.",
    ctaSignup: "Get opportunities that fit you on Harper",
    ctaSignupNote: "Sign up and this posting opens in Harper.",
    ctaSignupNoteCompany: "Sign up and this company opens in Harper.",
    ctaOpen: "Open in Harper",
    ctaHome: "Go to Harper",
    posting: "View original posting",
    homepage: "Company website",
    summary: "About the role",
    facts: { location: "Location", workMode: "Work mode", employment: "Employment", salary: "Salary", size: "Size", hq: "HQ", founded: "Founded" },
    founded: (year: number) => String(year),
    harperLine: "Harper learns your experience and what you want through conversation, then finds and introduces companies and roles that fit.",
    titleSuffix: "Harper",
    invalidPageTitle: "This link can't be opened | Harper",
  },
} as const;

export type OpportunitySharePageCopy = (typeof COPY)["ko"] | (typeof COPY)["en"];

export function getOpportunitySharePageCopy(locale: ResolvedLocale): OpportunitySharePageCopy {
  return COPY[locale] ?? COPY.ko;
}

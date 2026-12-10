import type { OfficialJobsLocale } from "./copy";

const copy = {
  ko: {
    howTitle: "How Harper Works",
    steps: [
      {
        title: "1. 가입하고, Harper와 대화하세요.",
      },
      {
        title: "2. 채용/이직 제안을 받아보세요.",
      },
      {
        title: "3. 수락시 회사의 담당자와 연결됩니다.",
      },
      {
        title: "4. 일하는 동안에도, Harper와 대화하고 다음 기회는 열어두세요.",
      },
    ],
    faqs: [
      {
        question: "여기 있는 채용 기회, 진짜인가요?",
        answer:
          "네. 실제로 회사에서 요청한 역할이고, Harper가 회사와 직접 이야기하고 있어요.",
      },
      {
        question: "여기서 제가 직접 지원을 하는 건가요?",
        answer:
          "Harper는 회사에서 알려준 내부 정보를 바탕으로 회원님과 역할의 적합도를 판단해요. 적합하다고 판단하면 회사에 회원님을 먼저 추천하거나, 회원님에게 먼저 이 역할을 진행할지 물어봅니다. 수락하시면 Harper가 바로 연결을 도와드려요. 여기서는 관심 있는 역할을 알려주세요. 그 역할을 먼저 검토하고, 회원님을 잘 소개하는 데 필요한 정보를 준비할게요.",
      },
      {
        question: "해당 회사의 역할에 직접 지원하는 것과 뭐가 다른가요?",
        answer:
          "미팅까지 이어질 가능성이 더 높고, 진행 과정도 Harper가 함께 도와드려요.",
      },
      {
        question: "제 정보가 회사에 공개되나요?",
        answer:
          // 12/10 (Shaun): sign-up no longer asks; it starts with "Harper가 먼저 공유해요", changeable in settings.
          "처음에는 'Harper가 먼저 공유해요'로 시작해요. 잘 맞는 기회라고 판단하면 Harper가 회원님 프로필을 그 회사에 먼저 소개할 수 있고, 회사의 제안을 받아 본 뒤 진행할지 정하시면 돼요. 회사에 전달되기 전에 직접 확인하고 싶으시면 내 정보 > 프로필의 '프로필 공유 방식'에서 언제든 '내가 먼저 확인해요'로 바꿀 수 있어요.",
      },
      {
        question: "지금 이직할 생각이 없어도 괜찮나요?",
        answer:
          "네. 지금은 옮길 계획이 없다고 알려주세요. 마음에 드는 제안이 있을 때 살펴보고, 그때 결정하셔도 돼요.",
      },
      {
        question: "역할을 수락하면 어떻게 진행되나요?",
        answer:
          "수락하시면 Harper가 프로필과 관련 경험을 정리해 회사에 소개하고 연결을 도와드려요. 프로필은 회원님의 설정과 동의에 따라 공유되며, 진행 상황은 이메일로 알려드려요.",
      },
    ],
    more: "역할 더 보기",
    loading: "역할을 불러오는 중…",
    retry: "다시 시도",
    loadError: "역할을 불러오지 못했어요. 다시 시도해 주세요.",
  },
  en: {
    howTitle: "How Harper Works",
    steps: [
      {
        title: "Sign up and talk to Harper.",
        body: "Tell Harper about the work you've done and the kind of environment you'd like to work in next.",
      },
      {
        title: "Show interest in a role you like.",
        body: "Harper will review the role and assess how well it fits you, using information the company has shared privately with Harper.",
      },
      {
        title: "Harper connects you with the company.",
        body: "If it looks like a good fit, Harper may recommend you to the company first or ask whether you'd like to move forward with the role, depending on your settings. If you say yes, Harper helps make the connection right away.",
      },
      {
        title: "Keep the door open while you work.",
        body: "Harper keeps looking for opportunities that match what you want and suggests new connections. You don't have to be actively job searching. You can consider each company's proposal before deciding whether to move forward, and Harper will help you through the process.",
      },
    ],
    faqs: [
      {
        question: "Are these real job opportunities?",
        answer:
          "Yes. These are roles companies have asked Harper to help with, and Harper is in direct contact with them.",
      },
      {
        question: "Am I applying directly here?",
        answer:
          "No. Harper uses information the company has shared privately to assess how well the role fits you. If it looks like a good fit, Harper may recommend you to the company first or ask whether you'd like to move forward with the role first. If you accept, Harper helps make the connection right away. For now, tell Harper which role interests you. Harper will review it first and prepare what it needs to introduce you well.",
      },
      {
        question:
          "How is this different from applying directly to the company?",
        answer:
          "You're more likely to reach a meeting, and Harper helps you through the process.",
      },
      {
        question: "Will my information be shared with the company?",
        answer:
          // The setting's English labels as Career shows them: My info > Profile, "How Harper shares your profile".
          "You start with 'Harper shares first': when a role is a strong fit, Harper may introduce your profile to that company first, and you can review the company's proposal before deciding whether to move forward. If you'd rather review every opportunity before anything is shared, you can switch to 'I review first' any time in My info > Profile, under 'How Harper shares your profile'.",
      },
      {
        question: "What if I'm not looking to move right now?",
        answer:
          "That's fine. Tell Harper you're not planning a move right now. You can look at a proposal you like and decide then.",
      },
      {
        question: "What happens after I accept a role?",
        answer:
          "Harper prepares your profile and relevant experience for an introduction to the company and helps make the connection. Your profile is shared according to your settings and consent, and Harper keeps you updated by email.",
      },
    ],
    more: "Load more roles",
    loading: "Loading roles…",
    retry: "Try again",
    loadError: "We could not load the roles. Please try again.",
  },
};

export function getOfficialJobsExperienceCopy(locale: OfficialJobsLocale) {
  return copy[locale];
}

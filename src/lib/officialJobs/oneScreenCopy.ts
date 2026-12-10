import type { OfficialJobsLocale } from "@/lib/officialJobs/copy";
import type { OfficialJobsOneScreenButton } from "@/lib/officialJobs/oneScreen";

/**
 * Words on the job page's one screen. The in-app browser and privacy lines are
 * the login page's own (career_login CAREER_LOGIN_COPY), kept word for word.
 */
export type OneScreenCopy = {
  /** The box's title, named like the posting's own button (Talk to Harper). */
  title: string;
  /**
   * The line under the title: what happens after the button, by its words (OfficialJobsOneScreenButton). role: a 1:1
   * posting; similar: a posting with no open Role (1:N, paused, closed) and similar roles ready; noSimilar: the same
   * with none ready. Nothing goes to a company from the card (12/10). A member's card has none (oneScreenPanelSub).
   */
  sub: Record<OfficialJobsOneScreenButton, string>;
  /** Above the box on a posting whose Role takes no application now. */
  notice: { paused: string; closed: string };
  /** A posting with no open Role and no similar roles ready (12/8 design A6). */
  noSimilar: string;
  backToPosting: string;
  progress: (done: number, total: number) => string;
  /** account: an email account, or none yet; accountGoogle: the account came from Google. */
  progressRows: { account: string; accountGoogle: string; name: string; material: string };

  accountLabel: string;
  google: string;
  googlePending: string;
  googleInSafari: string;
  safariMissingHelp: string;
  copyLink: string;
  copyLinkDone: string;
  copyLinkFailed: string;
  googleInBrowserTitle: string;
  androidMenuStepBefore: string;
  androidMenuStepAfter: string;
  androidOpenInBrowserStep: string;
  androidContinueStep: string;
  androidFallbackBefore: string;
  androidFallbackAfter: string;
  openInBrowser: string;
  divider: string;
  emailLabel: string;
  emailPlaceholder: string;
  sendCode: string;
  sendingCode: string;
  codeSentTo: (email: string) => string;
  codeLabel: string;
  verify: string;
  verifying: string;
  resendIn: (seconds: number) => string;
  resend: string;
  otherEmail: string;
  emailInvalid: string;
  codeSendFailed: string;
  codeInvalid: string;
  accountRequired: string;
  codeRequired: string;
  signedInAs: string;
  privacyNoticePrefix: string;
  privacyPolicyLabel: string;
  privacyNoticeSuffix: string;

  nameLabel: string;
  nameRequired: string;

  materialLabel: string;
  cvTile: string;
  linkedinTile: string;
  linkedinLabel: string;
  linkedinPlaceholder: string;
  linkedinInvalid: string;
  materialRequired: string;
  /**
   * A material could not be read; the advice depends on what was given. Reading the profile
   * failed with only a CV in it: that was the CV, so it reads as part "resume" (materialFailedPart).
   */
  materialFailed: (failed: {
    part: "resume" | "profile";
    linkedin: boolean;
    resume: boolean;
  }) => string;
  resumeAgain: string;
  removeFile: string;
  fileTooLarge: (limit: string) => string;
  fileType: string;

  submit: { role: string; similar: string; noSimilar: string };
  stage: { account: string; materials: string; sending: string; saving: string };
  /** A member's card: one button, no fields (12/8 design B1, B3). */
  memberSubmit: { role: string; similar: string; noSimilar: string };
  memberHint: { role: string; similar: string; noSimilar: string };
  /** A member who already applied to this 1:1 posting's Role (B4): the day, and where it stands. */
  applied: (date: string | null) => string;
  appliedProgress: string;
  /** What a member's button sends into Career chat for them (Harper then asks them to approve). */
  memberRequest: {
    role: (label: string) => string;
    similar: (posting: string) => string;
    noSimilar: (posting: string) => string;
  };
  unavailable: string;
  continueOnHarper: string;
  retry: string;
};

/**
 * Which part a failed material is about. Reading the profile failed with a CV
 * and no LinkedIn address: only the CV was there to read, so it is the CV.
 */
function materialFailedPart(failed: {
  part: "resume" | "profile";
  linkedin: boolean;
  resume: boolean;
}): "resume" | "profile" {
  return failed.part === "profile" && failed.resume && !failed.linkedin
    ? "resume"
    : failed.part;
}

const KO: OneScreenCopy = {
  title: "Talk to Harper",
  sub: {
    role: "가입하면 Harper 채팅에서 실제 회사와 보낼 자료를 보여 드려요. 승인하시면 지원해요.",
    similar: "가입하면 이 공고와 비슷한 자리를 담아 드려요. 어디에 지원할지는 Harper가 여쭤볼게요.",
    noSimilar: "가입하면 Harper가 원하시는 조건을 여쭤보고 이 공고와 비슷한 자리를 찾아 드려요.",
  },
  notice: {
    paused: "지금은 이 자리 채용을 잠시 멈췄어요.",
    closed: "이 자리는 마감됐어요.",
  },
  noSimilar: "아직 비슷한 자리를 찾지 못했어요. 가입하시면 Harper가 원하시는 조건을 여쭤보고 찾아 드릴게요.",
  backToPosting: "공고로 돌아가기",
  progress: (done, total) => `가입까지 ${total}개 중 ${done}개 완료`,
  progressRows: { account: "계정 (이메일)", accountGoogle: "계정 (Google)", name: "이름", material: "이력서 또는 LinkedIn" },

  accountLabel: "계정",
  google: "Google로 계속하기",
  googlePending: "처리 중...",
  googleInSafari: "Safari에서 Google로 계속하기",
  safariMissingHelp: "Safari가 안 열리면",
  copyLink: "링크 복사",
  copyLinkDone:
    "링크를 복사했습니다. Safari나 Chrome 주소창에 붙여넣어 주세요.",
  copyLinkFailed:
    "링크 복사에 실패했습니다. 주소창의 URL을 Safari나 Chrome에서 직접 열어 주세요.",
  googleInBrowserTitle: "Google 계정으로 계속하려면",
  androidMenuStepBefore: "LinkedIn 화면 오른쪽 위",
  androidMenuStepAfter: "누르기",
  androidOpenInBrowserStep: "메뉴에서 '브라우저에서 열기' 누르기",
  androidContinueStep: "열린 화면에서 Google로 계속하기 누르기",
  androidFallbackBefore: "위 방법이 안 되면",
  androidFallbackAfter: "후 Chrome에 붙여넣기",
  openInBrowser: "브라우저에서 열기",
  divider: "또는",
  emailLabel: "이메일",
  emailPlaceholder: "이메일 주소",
  sendCode: "코드 받기",
  sendingCode: "보내는 중",
  // No particle right after the address: 로/으로 depends on how its end is read (…gmail.com으로, …example.io로).
  codeSentTo: (email) => `${email} 주소로 코드를 보냈어요.`,
  codeLabel: "인증 코드",
  verify: "확인",
  verifying: "확인 중",
  resendIn: (seconds) => `${seconds}초 뒤 다시 받기`,
  resend: "코드 다시 받기",
  otherEmail: "다른 이메일로",
  emailInvalid: "이메일 주소를 확인해 주세요.",
  codeSendFailed: "코드를 보내지 못했어요. 잠시 뒤 다시 시도해 주세요.",
  codeInvalid: "코드가 맞지 않아요. 메일의 코드를 다시 확인해 주세요.",
  accountRequired: "Google로 계속하거나 이메일로 코드를 받아 주세요.",
  codeRequired: "메일로 받은 코드를 넣어 주세요.",
  signedInAs: "로그인한 계정",
  privacyNoticePrefix: "계속 진행한다면 Harper의 ",
  privacyPolicyLabel: "개인정보 처리방침",
  privacyNoticeSuffix: "에 동의하게 됩니다.",

  nameLabel: "이름",
  nameRequired: "이름을 적어 주세요.",

  materialLabel: "이력서 또는 LinkedIn",
  cvTile: "이력서",
  linkedinTile: "LinkedIn",
  linkedinLabel: "LinkedIn",
  linkedinPlaceholder: "https://linkedin.com/in/...",
  linkedinInvalid: "linkedin.com/in/ 으로 시작하는 프로필 주소를 넣어 주세요.",
  materialRequired: "이력서나 LinkedIn 중 하나를 넣어 주세요.",
  materialFailed: (failed) =>
    materialFailedPart(failed) === "profile"
      ? failed.resume
        ? "자료를 읽지 못했어요. LinkedIn 주소를 확인하거나 다른 이력서 파일을 올려 주세요."
        : "LinkedIn 프로필을 읽지 못했어요. 주소를 확인하거나 이력서 파일을 올려 주세요."
      : failed.linkedin
        ? "이력서를 읽지 못했어요. 다른 이력서 파일을 올리거나, 이력서를 빼고 LinkedIn만 보내 주세요."
        : "이력서를 읽지 못했어요. 다른 이력서 파일을 올리거나 LinkedIn 주소를 넣어 주세요.",
  resumeAgain: "이력서를 다시 골라 주세요",
  removeFile: "빼기",
  fileTooLarge: (limit) => `이력서 파일은 ${limit}까지 올릴 수 있어요.`,
  fileType: "PDF, DOCX, TXT, MD 파일만 올릴 수 있어요.",

  submit: {
    role: "가입하고 지원하기",
    similar: "가입하고 공고 보기",
    noSimilar: "가입하고 비슷한 공고 추천받기",
  },
  stage: {
    account: "계정 확인 중",
    materials: "자료 올리는 중",
    sending: "가입하는 중",
    saving: "담는 중",
  },
  memberSubmit: { role: "지원하기", similar: "공고 보기", noSimilar: "비슷한 공고 추천받기" },
  memberHint: {
    role: "이미 Harper 회원이에요. 누르면 Harper 채팅에서 지원할지 여쭤볼게요.",
    similar: "이미 Harper 회원이에요. 누르면 비슷한 자리를 담고, 어디에 지원할지 Harper 채팅에서 여쭤볼게요.",
    noSimilar: "이미 Harper 회원이에요. 아직 비슷한 자리를 찾지 못해서, 누르면 Harper 채팅에서 원하시는 조건을 여쭤보고 찾아 드릴게요.",
  },
  applied: (date) => (date ? `${date}에 이 자리에 지원했어요.` : "이미 이 자리에 지원했어요."),
  appliedProgress: "진행 상황 보기",
  memberRequest: {
    // A Harper-connected Role: Harper explains it and asks them to approve before anything goes (as /jobs's Talk to
    // Harper draft asks about the role, 11/25: no "연결해 주세요" in a message written for them).
    role: (label) => `${label} 공고 보고 왔어요. 지원하고 싶어요.`,
    similar: (posting) => `${posting} 공고 보고 왔어요. 비슷한 자리 중에서 지원할 곳을 고르고 싶어요.`,
    noSimilar: (posting) => `${posting} 공고 보고 왔어요. 이 공고와 비슷한 자리를 찾아 주세요.`,
  },
  unavailable: "지금은 이 공고로 가입할 수 없어요.",
  continueOnHarper: "Harper에서 이어가기",
  retry: "처리하지 못했어요. 잠시 뒤 다시 눌러 주세요.",
};

const EN: OneScreenCopy = {
  title: "Talk to Harper",
  sub: {
    role: "Sign up, and Harper chat shows you the real company and what would be sent. It applies once you approve.",
    similar: "Sign up, and we'll save roles like this one for you. Harper asks you where to apply.",
    noSimilar: "Sign up, and Harper asks what you're looking for and finds roles like this one.",
  },
  notice: {
    paused: "Hiring for this role is paused right now.",
    closed: "This role has closed.",
  },
  noSimilar: "We haven't found similar roles yet. Sign up, and Harper will ask what you're looking for and find them.",
  backToPosting: "Back to the posting",
  progress: (done, total) => `${done} of ${total} steps done`,
  progressRows: { account: "Account (email)", accountGoogle: "Account (Google)", name: "Name", material: "CV or LinkedIn" },

  accountLabel: "Account",
  google: "Continue with Google",
  googlePending: "Processing...",
  googleInSafari: "Continue with Google in Safari",
  safariMissingHelp: "Safari didn't open?",
  copyLink: "Copy link",
  copyLinkDone: "Link copied. Paste it into Safari or Chrome to continue.",
  copyLinkFailed:
    "We couldn't copy the link. Open the current URL directly in Safari or Chrome.",
  googleInBrowserTitle: "To continue with Google",
  androidMenuStepBefore: "Tap",
  androidMenuStepAfter: "at the top right of LinkedIn",
  androidOpenInBrowserStep: 'Choose "Open in browser" in the menu',
  androidContinueStep: "On the page that opens, tap Continue with Google",
  androidFallbackBefore: "Didn't work?",
  androidFallbackAfter: "and paste it into Chrome",
  openInBrowser: "Open in browser",
  divider: "or",
  emailLabel: "Email",
  emailPlaceholder: "Email address",
  sendCode: "Get code",
  sendingCode: "Sending",
  codeSentTo: (email) => `We sent a code to ${email}.`,
  codeLabel: "Verification code",
  verify: "Confirm",
  verifying: "Checking",
  resendIn: (seconds) => `Resend in ${seconds}s`,
  resend: "Resend code",
  otherEmail: "Use another email",
  emailInvalid: "Check the email address.",
  codeSendFailed: "Couldn't send the code. Please try again shortly.",
  codeInvalid: "That code didn't match. Check the code in the email.",
  accountRequired: "Continue with Google, or get a code by email.",
  codeRequired: "Enter the code from the email.",
  signedInAs: "Signed in as",
  privacyNoticePrefix: "By continuing, you agree to Harper's ",
  privacyPolicyLabel: "Privacy Policy",
  privacyNoticeSuffix: ".",

  nameLabel: "Name",
  nameRequired: "Enter your name.",

  materialLabel: "CV or LinkedIn (one is enough)",
  cvTile: "CV",
  linkedinTile: "LinkedIn",
  linkedinLabel: "LinkedIn",
  linkedinPlaceholder: "https://linkedin.com/in/...",
  linkedinInvalid: "Enter a profile URL that starts with linkedin.com/in/.",
  materialRequired: "Add your CV or your LinkedIn.",
  materialFailed: (failed) =>
    materialFailedPart(failed) === "profile"
      ? failed.resume
        ? "We couldn't read that. Check your LinkedIn URL or upload another CV file."
        : "We couldn't read your LinkedIn profile. Check the URL or upload a CV file."
      : failed.linkedin
        ? "We couldn't read your CV. Upload another CV file, or remove it and send your LinkedIn only."
        : "We couldn't read your CV. Upload another CV file or add your LinkedIn URL.",
  resumeAgain: "Please pick your CV again",
  removeFile: "Remove",
  fileTooLarge: (limit) => `The CV file can be up to ${limit}.`,
  fileType: "Only PDF, DOCX, TXT or MD files.",

  submit: {
    role: "Sign up and apply",
    similar: "Sign up and see roles",
    noSimilar: "Sign up and get similar roles",
  },
  stage: {
    account: "Checking your account",
    materials: "Uploading",
    sending: "Signing you up",
    saving: "Saving",
  },
  memberSubmit: { role: "Apply", similar: "See roles", noSimilar: "Get similar roles" },
  memberHint: {
    // Only about this application: with "Harper shares first" Harper may still introduce them to other companies (12/10).
    role: "You're already on Harper. Tap it and Harper chat will ask whether you'd like to apply to this role.",
    similar: "You're already on Harper. We'll save similar roles, and Harper chat asks where to apply.",
    noSimilar: "You're already on Harper. We haven't found similar roles yet, so Harper chat will ask what you're looking for and find them.",
  },
  applied: (date) => (date ? `You applied to this role on ${date}.` : "You've already applied to this role."),
  appliedProgress: "See progress",
  memberRequest: {
    role: (label) => `I came from the ${label} posting. I'd like to apply.`,
    similar: (posting) => `I came from the ${posting} posting. I'd like to choose where to apply among the similar roles.`,
    noSimilar: (posting) => `I came from the ${posting} posting. Please find roles like it for me.`,
  },
  unavailable: "You can't sign up from this posting right now.",
  continueOnHarper: "Continue on Harper",
  retry: "Couldn't finish. Please try again shortly.",
};

export const ONE_SCREEN_COPY: Record<OfficialJobsLocale, OneScreenCopy> = {
  ko: KO,
  en: EN,
};

export function getOneScreenCopy(locale: OfficialJobsLocale) {
  return ONE_SCREEN_COPY[locale] ?? KO;
}

/**
 * What the card's main button says (JoinForm), so the posting page's other buttons can say exactly the same (12/10):
 * the sign-up button for someone not signed in or not signed up yet, a member's one button, and for a member who
 * already applied to this 1:1 posting's Role the card's "진행 상황 보기".
 */
export function oneScreenMainButtonLabel(
  copy: OneScreenCopy,
  args: {
    which: OfficialJobsOneScreenButton;
    member: { member: boolean; applied: { at: string | null } | null } | null;
  }
) {
  if (!args.member?.member) return copy.submit[args.which];
  if (oneScreenMemberApplied(args)) return copy.appliedProgress;
  return copy.memberSubmit[args.which];
}

/**
 * The line under the card's title: what signing up does here, in the words of its button (a 1:1 posting, similar roles
 * saved, or none ready yet). None for a member, whose own line says what their button does, nor while a signed-in
 * account is being checked, as it may be a member's (12/10).
 */
export function oneScreenPanelSub(
  copy: OneScreenCopy,
  args: { which: OfficialJobsOneScreenButton; member: boolean; checking: boolean }
) {
  return args.member || args.checking ? null : copy.sub[args.which];
}

/**
 * A member who already applied to this 1:1 posting's Role: the card shows "진행 상황 보기" instead of its button, and
 * the posting page's buttons say the same and go where it goes (their progress), not to the card.
 */
export function oneScreenMemberApplied(args: {
  which: OfficialJobsOneScreenButton;
  member: { member: boolean; applied: { at: string | null } | null } | null;
}) {
  return args.which === "role" && Boolean(args.member?.member && args.member.applied);
}

/** "4MB" for a byte count (whole megabytes). */
export function formatOneScreenMegabytes(bytes: number) {
  return `${Math.round(bytes / (1024 * 1024))}MB`;
}

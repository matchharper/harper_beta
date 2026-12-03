/**
 * One screen의 여러 조각이 함께 쓰는 외관.
 *
 * 한 조각에만 쓰는 클래스는 그 조각의 파일에 있다. 여기 값을 바꾸면 이름이
 * 가리키는 곳이 모두 바뀐다. 화면 조각과 파일의 대응은 README.md에 있다.
 */

/** "card": PC 공고 오른쪽 카드. "page": 휴대폰 전체 화면(?onescreen=1). */
export type OneScreenLayout = "card" | "page";

/** 바깥 상자(Talk to Harper, 비슷한 공고 추천받기)의 배경·테두리·그림자. */
export const PANEL_BOX_SURFACE: Record<OneScreenLayout, string> = {
  card: "border border-beige900/10 shadow-[0_2px_12px_rgba(0,0,0,0.06)]",
  page: "bg-bg-floating/80",
};

/** 상자 안 "소개까지 3개 중 N개 완료" 박스의 배경. 바깥 상자와 반대 톤이다. */
export const PROGRESS_BOX_SURFACE: Record<OneScreenLayout, string> = {
  card: "bg-bg-floating/80",
  page: "bg-beige50/65",
};

/** 진행 박스와 계정·이름·자료 칸 사이의 간격. */
export const SECTION_GAP: Record<OneScreenLayout, string> = {
  card: "mt-6",
  page: "mt-7",
};

/** 이름·이메일·코드·LinkedIn 입력란의 높이와 글자 크기. */
export const INPUT_CLASS = "h-11 text-base lg:text-sm";

/** 상자 안의 옅은 박스: 로그인한 계정 줄, 올린 이력서 줄, 브라우저 안내, 보낸 결과. */
export const INSET_SURFACE = "border border-beige900/10 bg-bg-floating/65";

/** 입력란 위 필드 이름(계정, 이름 …). */
export const FIELD_LABEL_TEXT = "text-[14px] font-medium leading-5 text-neutral-primary";

/** 필드 아래의 작은 회색 안내(개인정보 안내, 묶음 안내, 비슷한 공고 안내). */
export const HINT_TEXT = "break-keep text-[12px] leading-5 text-neutral-primary/55";

/** 동의 체크박스 옆 문장. */
export const CONSENT_TEXT = "break-keep text-[13px] leading-5 text-neutral-primary";

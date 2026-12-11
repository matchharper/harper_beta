import { getBrowserCountryLang } from "@/i18n/localeResolution";
import { CAREER_LANDING_LOCAL_ID_STORAGE_KEY } from "@/lib/career/utm";
import { supabase } from "@/lib/supabase";

/*
 * /network 시험의 퍼널 기록. 다른 공개 페이지처럼 `landing_logs`에 남긴다.
 * - 방문자: `local_id`(Career 랜딩과 같은 브라우저 id). 고유 방문자는 distinct local_id로 센다.
 * - 페이지: `abtest_type = 'network_v1'`. 로컬·미리보기 주소에서 찍힌 줄은 `network_v1_local`이라 운영 집계에서 빠진다.
 * - 사건(`type`):
 *   network_view:<들어온 곳>      페이지를 열 때마다. 들어온 곳은 d=<메일 초안 코드> · utm=<utm_source> · ref=<referrer 호스트> · direct
 *   network_cta:<자리>            요청 창을 여는 버튼(appbar · hero · closing · draft_notice · kind_card:<종류>)
 *   network_kind:<종류>           요청 창 안에서 종류를 고름
 *   network_compose_start         요청 창에 처음 글자를 적음(페이지를 열 때마다 한 번)
 *   network_submit / network_sent / network_send_error:<오류>   보내기를 누름 / 받음 / 실패
 *   network_faq:<질문>            자주 묻는 질문을 펼침
 */

const ABTEST_TYPE = "network_v1";
const COUNTRY_LANG_STORAGE_KEY = "harper_country_lang_0209";

function isLocalHost(hostname: string) {
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "[::1]" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".vercel.app")
  );
}

export function networkVisitorId() {
  try {
    const saved = localStorage.getItem(CAREER_LANDING_LOCAL_ID_STORAGE_KEY);
    if (saved) return saved;
    const id =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    localStorage.setItem(CAREER_LANDING_LOCAL_ID_STORAGE_KEY, id);
    return id;
  } catch {
    return null;
  }
}

function countryLang() {
  try {
    return (
      localStorage.getItem(COUNTRY_LANG_STORAGE_KEY) || getBrowserCountryLang()
    );
  } catch {
    return null;
  }
}

/** 처음 들어온 곳. 메일 초안 코드가 가장 정확하고, 다음이 utm, 그다음이 다른 사이트에서 온 링크다. */
export function networkEntrySource(draftCode: string | null) {
  if (draftCode) return `d=${draftCode}`;
  const utm = new URLSearchParams(window.location.search)
    .get("utm_source")
    ?.trim();
  if (utm) return `utm=${utm.slice(0, 60)}`;
  try {
    const ref = document.referrer ? new URL(document.referrer).hostname : "";
    if (ref && ref !== window.location.hostname) return `ref=${ref}`;
  } catch {
    // 읽을 수 없는 referrer는 직접 들어온 것으로 센다.
  }
  return "direct";
}

export function logNetworkEvent(type: string) {
  if (typeof window === "undefined") return;
  const abtestType = isLocalHost(window.location.hostname)
    ? `${ABTEST_TYPE}_local`
    : ABTEST_TYPE;
  void supabase
    .from("landing_logs")
    .insert({
      local_id: networkVisitorId(),
      type: type.slice(0, 200),
      abtest_type: abtestType,
      is_mobile: window.matchMedia("(max-width: 767px)").matches,
      country_lang: countryLang(),
    })
    .then(({ error }) => {
      if (error) console.error("network log insert error:", error);
    });
}

/**
 * Harper가 보낸 메일 속 링크(`?d=<코드>`)로 들어온 사람의 방문과 요청 버튼을 그 연락의 기록에 남긴다
 * (/ops GTM의 Part-time 테스트). 코드가 메일의 것이 아니면 서버가 아무것도 하지 않는다.
 * 팀원이 /ops에서 미리 보기로 연 페이지(`preview=1`)는 세지 않는다.
 */
export function trackNetworkLink(code: string | null, event: "visit" | "cta") {
  if (!code || typeof window === "undefined") return;
  if (new URLSearchParams(window.location.search).has("preview")) return;
  void fetch("/api/network/track", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, event }),
    keepalive: true,
  }).catch(() => undefined);
}

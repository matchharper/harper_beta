import Image from "next/image";
import { cn } from "@/lib/cn";
import { useMessages } from "@/i18n/useMessage";
import { SectionReveal, useC } from "./primitives";
import { tw } from "./tw";

/** scale은 파일 안 여백 때문에 작아 보이는 로고만 키운다. */
type Logo = { src: string; name: string; width: number; scale?: string };

/**
 * 한 줄에 다섯 개씩 두 줄. Harper 가입자 경력에 많은 회사다(운영 DB talent_experiences, 2026-12-08:
 * 삼성 396명 · 아마존 220 · 마이크로소프트 175 · 네이버 159 · 카카오 103 · 쿠팡 75 · 토스 64 · 당근 49 · NCSOFT 30 · 몰로코 4).
 * width는 높이 28px 안에서 로고마다 눈에 보이는 크기를 맞춘 값이다. 파일 안 여백이 큰 로고는 scale로 키운다.
 */
export const KO_LOGOS: Logo[] = [
  {
    src: "/images/logos/samsung.svg",
    name: "Samsung",
    width: 96,
    scale: "scale-125",
  },
  { src: "/images/logos/amazon.svg", name: "Amazon", width: 72 },
  { src: "/images/logos/microsoft.svg", name: "Microsoft", width: 96 },
  { src: "/images/logos/naver.svg", name: "NAVER", width: 76 },
  { src: "/images/logos/kakao.svg", name: "Kakao", width: 66 },
  { src: "/images/logos/coupang.svg", name: "Coupang", width: 92 },
  { src: "/images/logos/toss.png", name: "Toss", width: 70 },
  { src: "/images/logos/daangn.svg", name: "Daangn", width: 52 },
  { src: "/images/logos/ncsoft.svg", name: "NCSOFT", width: 44 },
  {
    src: "/images/logos/moloco.png",
    name: "Moloco",
    width: 86,
    scale: "scale-[1.7]",
  },
];

/**
 * 영어 화면은 해외 사용자가 보므로 해외 회사만 둔다. 가입자 경력에 많은 해외 기술 회사 열 곳이다
 * (운영 DB talent_experiences, 2026-12-09, 회사명별 사람 수: Amazon·AWS 190 · Microsoft 140 · IBM 125 · Google 90 ·
 * Cisco 84 · Oracle 78 · TikTok·ByteDance 59 · Apple 31 · Meta 24 · NVIDIA 10). 컨설팅·은행은 뺐다.
 * Salesforce(37)는 구름 안 흰 글자가 회색 처리에서 읽히지 않아 NVIDIA로 바꿨다.
 */
const EN_LOGOS: Logo[] = [
  { src: "/images/logos/google.svg", name: "Google", width: 78 },
  { src: "/images/logos/amazon.svg", name: "Amazon", width: 72 },
  { src: "/images/logos/microsoft.svg", name: "Microsoft", width: 96 },
  { src: "/images/logos/apple.svg", name: "Apple", width: 24 },
  { src: "/images/logos/meta.svg", name: "Meta", width: 84 },
  { src: "/images/logos/ibm.svg", name: "IBM", width: 56 },
  { src: "/images/logos/oracle.svg", name: "Oracle", width: 96 },
  { src: "/images/logos/cisco.svg", name: "Cisco", width: 58 },
  { src: "/images/logos/nvidia.svg", name: "NVIDIA", width: 100 },
  { src: "/images/logos/tiktok.svg", name: "TikTok", width: 86 },
];

/** 로고 줄 문구. 한국어·영어를 `c("한글", "English")`로 나란히 적는다. */
function useProofCopy() {
  const c = useC();
  return {
    title: c(
      "이런 곳에서 일한 분들이 Harper와 다음 커리어를 준비하고 있어요",
      "Trusted by people from"
    ),
  };
}

export function SocialProofSection() {
  const copy = useProofCopy();
  const { locale } = useMessages();
  const logos = locale === "en" ? EN_LOGOS : KO_LOGOS;

  return (
    <section className="relative pb-16 pt-16 md:pb-20 md:pt-20">
      <div className={tw.shell}>
        <SectionReveal>
          <h2 className="text-center text-[15px] font-medium text-(--tl-ink-2) md:text-base">
            {copy.title}
          </h2>
          <ul className="mx-auto mt-8 grid max-w-[880px] grid-cols-5 items-center gap-x-4 gap-y-8 md:mt-10 md:gap-x-10 md:gap-y-10">
            {logos.map((logo) => (
              <li key={logo.name} className="flex justify-center">
                <span
                  className={cn(
                    "relative h-5 w-full opacity-75 grayscale brightness-[0.55] md:h-7",
                    logo.scale
                  )}
                  style={{ maxWidth: logo.width }}
                >
                  <Image
                    src={logo.src}
                    alt={logo.name}
                    fill
                    sizes={`${logo.width * 2}px`}
                    className="object-contain"
                  />
                </span>
              </li>
            ))}
          </ul>
        </SectionReveal>
      </div>
    </section>
  );
}

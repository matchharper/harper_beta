import { breakpoints } from "@/hooks/useMediaQuery";
import { Dialog } from "@/components/ui/dialog";
import {
  PublicLogo,
  PublicMenuTrigger,
  PublicMobileGroup,
  PublicMobileSheet,
  PublicNavFrame,
  publicMobileLink,
  useScrolled,
} from "@/components/landing/public/PublicNav";
import { pub, publicButton } from "@/components/landing/public/ui";
import { useMessages, type Locale } from "@/i18n/useMessage";
import { getCompanyLocalePath } from "@/lib/companyLandingSeo";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/store/useAuthStore";
import { motion, useReducedMotion } from "motion/react";
import Link from "next/link";
import { useEffect, useRef, useState, type MouseEventHandler } from "react";

const TALENT_APP_BAR_COPY: Record<
  Locale,
  {
    workflow: string;
    difference: string;
    voices: string;
    audience: string;
    signedOut: string;
    signedIn: string;
  }
> = {
  ko: {
    workflow: "제품 화면",
    difference: "다른점",
    voices: "후기",
    audience: "For companies",
    signedOut: "로그인",
    signedIn: "계속하기",
  },
  en: {
    workflow: "Product",
    difference: "Why Harper",
    voices: "Stories",
    audience: "For companies",
    signedOut: "Sign in",
    signedIn: "Continue",
  },
};

const COMPANY_APP_BAR_COPY: Record<
  Locale,
  {
    audience: string;
    primary: string;
  }
> = {
  ko: {
    audience: "For candidates",
    primary: "Meet",
  },
  en: {
    audience: "For candidates",
    primary: "Meet",
  },
};

type CareerAppBarProps = {
  careerStartHref: string;
  onCareerStartClick?: MouseEventHandler<HTMLAnchorElement>;
  sectionHrefPrefix?: string;
  /** 예전 호출부 호환용. 바 바탕은 공개 페이지 공통 규칙(맨 위 투명, 스크롤 뒤 흰색)을 따른다. */
  bgColor?: string;
  showSectionLinks?: boolean;
  audienceHref?: string;
  locale?: Locale;
  primaryActionLabel?: string;
  showPrimaryAction?: boolean;
  navigationLinks?: readonly { href: string; label: string }[];
  secondaryAction?: { href: string; label: string; mobileLabel?: string };
};

export default function CareerAppBar({
  careerStartHref,
  onCareerStartClick,
  sectionHrefPrefix = "",
  showSectionLinks = true,
  audienceHref,
  locale: localeOverride,
  primaryActionLabel,
  showPrimaryAction = true,
  navigationLinks,
  secondaryAction,
}: CareerAppBarProps) {
  const { locale: contextLocale } = useMessages();
  const user = useAuthStore((state) => state.user);
  const [menuOpen, setMenuOpen] = useState(false);
  const pendingMenuAction = useRef<(() => void) | null>(null);
  const reducedMotion = useReducedMotion();
  const scrolled = useScrolled();
  const locale = localeOverride ?? contextLocale;
  const resolvedAudienceHref = audienceHref ?? getCompanyLocalePath(locale);
  const talentCopy = TALENT_APP_BAR_COPY[locale];
  const companyCopy = COMPANY_APP_BAR_COPY[locale];
  const isCompanyBar = resolvedAudienceHref === "/" && !showSectionLinks;

  const sectionLinks = [
    { href: "#workflow", label: talentCopy.workflow },
    { href: "#how", label: talentCopy.difference },
    { href: "#voices", label: talentCopy.voices },
  ] as const;
  const audienceLabel = isCompanyBar
    ? companyCopy.audience
    : talentCopy.audience;
  const primaryLabel =
    primaryActionLabel ??
    (isCompanyBar
      ? companyCopy.primary
      : user
        ? talentCopy.signedIn
        : talentCopy.signedOut);
  const menuLinks = [
    ...(navigationLinks ?? (showSectionLinks ? sectionLinks : [])).map(
      (item) => ({
        ...item,
        href: item.href.startsWith("#")
          ? `${sectionHrefPrefix}${item.href}`
          : item.href,
      })
    ),
    ...(!navigationLinks
      ? [
          {
            href: `/pricing?lang=${locale}`,
            label: locale === "ko" ? "가격" : "Pricing",
          },
        ]
      : []),
    {
      href: "/about",
      label: locale === "ko" ? "Team Harper 소개" : "About Team Harper",
    },
    { href: resolvedAudienceHref, label: audienceLabel },
  ];

  useEffect(() => {
    const desktop = window.matchMedia(`(min-width: ${breakpoints.md}px)`);
    const closeMenu = () => setMenuOpen(false);
    desktop.addEventListener("change", closeMenu);
    return () => desktop.removeEventListener("change", closeMenu);
  }, []);

  const centerLinks = navigationLinks ?? (showSectionLinks ? sectionLinks : null);
  const closeLabel = locale === "ko" ? "메뉴 닫기" : "Close menu";
  const openLabel = locale === "ko" ? "메뉴 열기" : "Open menu";
  // 바 오른쪽에서 검은 버튼은 하나만 둔다. 주 행동이 없으면 보조 행동(로그인)이 그 자리를 쓴다.
  const secondaryIsPrimary = !showPrimaryAction;

  return (
    <Dialog open={menuOpen} onOpenChange={setMenuOpen}>
      <PublicNavFrame
        scrolled={scrolled}
        centerFrom="lg"
        centerLabel="Section navigation"
        logo={<PublicLogo href={`${sectionHrefPrefix}#top`} />}
        center={
          centerLinks
            ? centerLinks.map((item) => (
                <a
                  key={item.href}
                  href={
                    item.href.startsWith("#")
                      ? `${sectionHrefPrefix}${item.href}`
                      : item.href
                  }
                  className={pub.navLink}
                >
                  {item.label}
                </a>
              ))
            : null
        }
        actions={
          <>
            <Link
              href={resolvedAudienceHref}
              className={cn(pub.navLink, "hidden md:inline-flex")}
            >
              {audienceLabel}
            </Link>
            {secondaryAction && (
              <>
                <Link
                  href={secondaryAction.href}
                  className={cn(
                    secondaryIsPrimary
                      ? publicButton({ size: "sm" })
                      : pub.navLink,
                    secondaryAction.mobileLabel && "hidden md:inline-flex"
                  )}
                >
                  {secondaryAction.label}
                </Link>
                {secondaryAction.mobileLabel && (
                  <Link
                    href={secondaryAction.href}
                    className={cn(publicButton({ size: "sm" }), "md:hidden")}
                  >
                    {secondaryAction.mobileLabel}
                  </Link>
                )}
              </>
            )}
            {showPrimaryAction && (
              <Link
                href={careerStartHref}
                onClick={onCareerStartClick}
                className={cn(
                  publicButton({ size: "sm" }),
                  secondaryAction && "hidden md:inline-flex"
                )}
              >
                {primaryLabel}
              </Link>
            )}
            <PublicMenuTrigger label={openLabel} />
          </>
        }
      />
      <PublicMobileSheet
        title={locale === "ko" ? "Harper 메뉴" : "Harper menu"}
        closeLabel={closeLabel}
        onCloseAutoFocus={(event) => {
          const action = pendingMenuAction.current;
          if (!action) return;
          event.preventDefault();
          pendingMenuAction.current = null;
          action();
        }}
        footer={
          <>
            <Link
              href={secondaryAction?.href ?? careerStartHref}
              className={publicButton({ size: "lg", className: "w-full" })}
              onClick={(event) => {
                if (!secondaryAction && onCareerStartClick) {
                  event.preventDefault();
                  pendingMenuAction.current = () => onCareerStartClick(event);
                }
                setMenuOpen(false);
              }}
            >
              {secondaryAction?.mobileLabel ??
                secondaryAction?.label ??
                primaryLabel}
            </Link>
            <a
              href="mailto:chris@matchharper.com"
              onClick={() => setMenuOpen(false)}
              className={publicButton({
                variant: "secondary",
                size: "lg",
                className: "w-full",
              })}
            >
              {locale === "ko" ? "문의하기" : "Contact us"}
            </a>
          </>
        }
      >
        <PublicMobileGroup>
          {menuLinks.map((item, index) => (
            <motion.li
              key={item.href}
              initial={reducedMotion ? false : { opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{
                duration: reducedMotion ? 0 : 0.24,
                delay: reducedMotion ? 0 : index * 0.04,
                ease: [0.22, 1, 0.36, 1],
              }}
            >
              <Link
                href={item.href}
                onClick={() => setMenuOpen(false)}
                className={publicMobileLink}
              >
                {item.label}
              </Link>
            </motion.li>
          ))}
        </PublicMobileGroup>
      </PublicMobileSheet>
    </Dialog>
  );
}

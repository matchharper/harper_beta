import { Menu, X } from "lucide-react";
import Image from "next/image";
import {
  useEffect,
  useState,
  type ComponentProps,
  type ReactNode,
  type Ref,
} from "react";
import {
  DialogClose,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { cn } from "@/lib/cn";
import { pub } from "./ui";

/**
 * 공개 페이지의 상단 바 틀. 후보자 랜딩(TemporalAppBar), 회사 랜딩(CareerAppBar), 채용 목록(OfficialJobsHeader),
 * 로그인 화면이 같은 높이·폭·로고·링크 모양을 쓰도록 틀만 여기 둔다. 메뉴 내용은 각 바가 정한다.
 * 맨 위에서는 바탕이 없고, 스크롤하면 흰 바탕과 아래 선 하나가 생긴다.
 */
export const PUBLIC_NAV_HEIGHT = 60;

export function useScrolled(threshold = 8) {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > threshold);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [threshold]);
  return scrolled;
}

export function PublicLogo({
  href,
  priority,
  className,
  onClick,
}: {
  href?: string;
  priority?: boolean;
  className?: string;
  onClick?: ComponentProps<"a">["onClick"];
}) {
  const image = (
    <Image
      src="/svgs/logov2.svg"
      alt="Harper"
      width={66}
      height={30}
      priority={priority}
    />
  );
  if (!href) return <span className={cn("flex items-center", className)}>{image}</span>;
  return (
    <a
      href={href}
      onClick={onClick}
      className={cn("-m-1 flex items-center rounded-[8px] p-1", pub.focus, className)}
    >
      {image}
    </a>
  );
}

export function PublicNavFrame({
  position = "fixed",
  scrolled,
  logo,
  center,
  centerLabel = "Main",
  centerFrom = "md",
  actions,
  innerRef,
  className,
}: {
  /** fixed: 페이지가 바 높이만큼 위 여백을 둔다. sticky: 문서 흐름 안에 있다. */
  position?: "fixed" | "sticky" | "static";
  scrolled: boolean;
  logo: ReactNode;
  center?: ReactNode;
  centerLabel?: string;
  /** 가운데 링크를 보이기 시작하는 폭. 오른쪽 행동이 많으면 lg로 둔다. */
  centerFrom?: "md" | "lg";
  actions?: ReactNode;
  innerRef?: Ref<HTMLDivElement>;
  className?: string;
}) {
  return (
    <header
      data-scrolled={scrolled}
      className={cn(
        position === "fixed" && "fixed inset-x-0 top-0",
        position === "sticky" && "sticky top-0",
        position === "static" && "relative",
        "z-60 border-b border-transparent bg-transparent transition-[background-color,border-color] duration-200",
        "data-[scrolled=true]:border-pub-line data-[scrolled=true]:bg-pub-canvas",
        className
      )}
    >
      <div
        ref={innerRef}
        className="relative mx-auto flex h-[60px] w-full max-w-[1200px] items-center justify-between gap-4 px-5 md:px-8 lg:px-10"
      >
        {logo}
        {center ? (
          <nav
            aria-label={centerLabel}
            className={cn(
              "absolute left-1/2 top-1/2 hidden -translate-x-1/2 -translate-y-1/2 items-center gap-0.5",
              centerFrom === "lg" ? "lg:flex" : "md:flex"
            )}
          >
            {center}
          </nav>
        ) : null}
        {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
      </div>
    </header>
  );
}

/** 좁은 화면에서 전체 메뉴를 여는 버튼. 바깥의 `<Dialog>` 안에 둔다. */
export function PublicMenuTrigger({ label }: { label: string }) {
  return (
    <DialogTrigger asChild>
      <button
        type="button"
        aria-label={label}
        className={cn(
          "-mr-2 flex size-10 items-center justify-center rounded-full text-pub-ink transition-colors hover:bg-pub-hover md:hidden",
          pub.focus
        )}
      >
        <Menu className="size-5" strokeWidth={1.6} aria-hidden="true" />
      </button>
    </DialogTrigger>
  );
}

/** 좁은 화면의 전체 메뉴. 위에는 로고와 닫기, 가운데는 링크 묶음, 아래에는 행동 버튼. */
export function PublicMobileSheet({
  title,
  closeLabel,
  children,
  footer,
  onCloseAutoFocus,
}: {
  title: string;
  closeLabel: string;
  children: ReactNode;
  footer?: ReactNode;
  onCloseAutoFocus?: ComponentProps<typeof DialogContent>["onCloseAutoFocus"];
}) {
  return (
    <DialogContent
      hideCloseButton
      aria-describedby={undefined}
      overlayClassName="z-[70] bg-pub-canvas backdrop-blur-none motion-reduce:animate-none"
      className="inset-0 z-[80] flex h-dvh font-glass w-full max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-y-auto rounded-none border-0 bg-pub-canvas p-0 text-pub-ink shadow-none duration-200 data-[state=closed]:zoom-out-100 data-[state=open]:zoom-in-100 motion-reduce:animate-none"
      onCloseAutoFocus={onCloseAutoFocus}
    >
      <DialogTitle className="sr-only">{title}</DialogTitle>
      <div className="flex h-[60px] shrink-0 items-center justify-between px-5 pt-[env(safe-area-inset-top)]">
        <PublicLogo />
        <DialogClose asChild>
          <button
            type="button"
            aria-label={closeLabel}
            className={cn(
              "-mr-2 flex size-10 items-center justify-center rounded-full text-pub-ink transition-colors hover:bg-pub-hover",
              pub.focus
            )}
          >
            <X className="size-5" strokeWidth={1.6} aria-hidden="true" />
          </button>
        </DialogClose>
      </div>
      <div className="flex flex-1 flex-col px-5 pb-[max(24px,env(safe-area-inset-bottom))]">
        <nav aria-label={title} className="flex flex-col">
          {children}
        </nav>
        {footer ? (
          <div className="mt-auto flex flex-col gap-2.5 pt-10">{footer}</div>
        ) : null}
      </div>
    </DialogContent>
  );
}

export function PublicMobileGroup({
  title,
  children,
}: {
  title?: string;
  children: ReactNode;
}) {
  return (
    <section className="py-3">
      {title ? <h3 className={cn(pub.caption, "mb-1")}>{title}</h3> : null}
      <ul className="flex flex-col">{children}</ul>
    </section>
  );
}

export const publicMobileLink = cn(
  "flex min-h-11 items-center gap-2 rounded-[8px] py-2 text-[17px] font-medium tracking-[-0.012em] text-pub-ink transition-colors hover:text-pub-ink-2",
  pub.focus
);

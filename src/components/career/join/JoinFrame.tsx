import Image from "next/image";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { forwardRef, type ReactNode } from "react";
import { Input, type InputProps } from "@/components/ui/input";
import { cn } from "@/lib/cn";

/**
 * /career/join's page: the logo, a short progress bar, the question, its answer and the onboarding's 이전/다음 buttons as
 * one column in the middle of the screen. On a phone the buttons stay at the bottom edge instead.
 */

const JoinProgress = ({ step, total }: { step: number; total: number }) => (
  <div aria-hidden className="grid h-[3px] w-20 gap-1" style={{ gridTemplateColumns: `repeat(${total}, minmax(0, 1fr))` }}>
    {Array.from({ length: total }).map((_, index) => (
      <span key={index} className="relative overflow-hidden rounded-full bg-neutral-1000-a10">
        <motion.span
          className="absolute inset-0 origin-left rounded-full bg-action"
          initial={false}
          animate={{ scaleX: index <= step ? 1 : 0 }}
          transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1], delay: index === step ? 0.08 : 0 }}
        />
      </span>
    ))}
  </div>
);

export function JoinFrame({
  step,
  total,
  showProgress = true,
  children,
  footer,
  wide = false,
}: {
  step: number;
  total: number;
  showProgress?: boolean;
  children: ReactNode;
  footer?: ReactNode;
  /** The loading screen's list needs a little more room. */
  wide?: boolean;
}) {
  const width = wide ? "max-w-[560px]" : "max-w-[520px]";
  return (
    // The content scrolls above the buttons and fades out at its bottom edge (the Career theme's background is
    // transparent, so buttons laid over scrolled content couldn't hide it). Phone: the buttons sit at the bottom edge.
    // md and up: content and buttons are one column in the middle; a step too tall for the screen shrinks the scroll
    // area instead, so the buttons stay in view.
    // Every word here comes from the join copy in the page's language, so the Career page translator leaves it alone
    // (it would turn the English "Back" in "Welcome Back" into the Korean settings "뒤로").
    <div data-join-frame data-career-i18n-skip="true" className="flex h-svh flex-col bg-bg-basement md:justify-center [&_input]:caret-action [&_textarea]:caret-action">
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain [mask-image:linear-gradient(to_bottom,#000_calc(100%-40px),transparent)] md:flex-initial">
        <div className={cn("mx-auto flex min-h-full w-full flex-col px-5 pb-10 pt-8 md:pt-12", width)}>
          <div className="flex shrink-0 flex-col items-center gap-4">
            <Image src="/images/logotext.svg" alt="Harper" width={72} height={20} className="shrink-0 object-contain" loading="eager" />
            <div className="flex h-[3px] items-center">{showProgress ? <JoinProgress step={step} total={total} /> : null}</div>
          </div>
          {/* A floor keeps the short steps (email, code, name) the same height, so the logo stays put between them. */}
          <main className="flex min-h-0 flex-1 flex-col pt-8 md:min-h-[360px] md:flex-none md:pt-14">{children}</main>
        </div>
      </div>
      {footer ? <footer className={cn("mx-auto w-full shrink-0 px-5 pb-5 md:pb-12", width)}>{footer}</footer> : null}
    </div>
  );
}

/** "{이름}을 알려주세요": the part in braces is what the question asks for, in the action color. */
export function JoinTitleText({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\{[^}]+\})/).map((part, index) =>
        part.startsWith("{") && part.endsWith("}") ? (
          <span key={index} className="text-action">
            {part.slice(1, -1)}
          </span>
        ) : (
          part
        )
      )}
    </>
  );
}

/** Plain words for a title written with braces (the page title, labels). */
export const joinPlainTitle = (text: string) => text.replace(/[{}]/g, "");

/** The question: larger and heavier than the onboarding's, with a slightly larger description. */
export function JoinHeader({ title, description }: { title: string; description?: ReactNode }) {
  return (
    <header>
      <h1 className="text-balance break-keep text-[26px] font-semibold leading-[1.3] tracking-[-0.02em] text-neutral-primary md:text-[30px]">
        <JoinTitleText text={title} />
      </h1>
      {description ? (
        <p className="mt-3 break-keep text-[15px] leading-[1.6] text-neutral-muted md:text-[16px]">{description}</p>
      ) : null}
    </header>
  );
}

/** A borderless answer in the question's size and weight. */
export const JoinBigInput = forwardRef<HTMLInputElement, Omit<InputProps, "unstyled">>(function JoinBigInput(
  { className, ...props },
  ref
) {
  return (
    <Input
      ref={ref}
      unstyled
      className={cn(
        "w-full min-w-0 bg-transparent p-0 text-[26px] font-semibold leading-[1.3] tracking-[-0.02em] text-neutral-primary caret-action outline-none placeholder:text-neutral-1000/20 md:text-[30px]",
        className
      )}
      {...props}
    />
  );
});

/** A short line under an answer that slides in when there is something to say. */
export function JoinFieldMessage({ message, tone = "critical" }: { message: string | null; tone?: "critical" | "soft" }) {
  const reduced = useReducedMotion();
  return (
    <div className="min-h-6 pt-2" aria-live="polite">
      <AnimatePresence initial={false} mode="popLayout">
        {message ? (
          <motion.p
            key={message}
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: -4, filter: "blur(2px)" }}
            animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, y: 4, filter: "blur(2px)" }}
            transition={{ duration: 0.22, ease: "easeOut" }}
            className={cn("text-[14px] leading-5", tone === "critical" ? "text-critical" : "text-neutral-muted")}
          >
            {message}
          </motion.p>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

/** Each step slides up on 다음 and down on 이전, like the onboarding's. */
export const JOIN_STEP_VARIANTS = {
  enter: (forward: boolean) => ({ opacity: 0, y: forward ? 28 : -28, filter: "blur(4px)" }),
  center: { opacity: 1, y: 0, filter: "blur(0px)" },
  exit: (forward: boolean) => ({ opacity: 0, y: forward ? -28 : 28, filter: "blur(4px)" }),
};
export const JOIN_STEP_TRANSITION = { duration: 0.32, ease: [0.22, 1, 0.36, 1] } as const;

/** A shake for a wrong answer. */
export const JOIN_SHAKE = { x: [0, -10, 9, -7, 5, -3, 0], transition: { duration: 0.42, ease: "easeInOut" as const } };

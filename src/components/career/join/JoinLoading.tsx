import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Check, Loader2, Plus } from "lucide-react";
import { HarperFace } from "@/components/career/face/HarperFace";
import { ExploreIcon } from "@/components/career/explore/CareerExploreSection";
import { AnimatedButton } from "@/components/ui/button";
import type { ExploreShownCard } from "@/lib/career/explore/home";
import { cn } from "@/lib/cn";
import type { JoinCopy } from "./copy";
import { JoinTitleText } from "./JoinFrame";

export type JoinMailPosting = {
  companyName: string | null;
  title: string;
  location: string | null;
};

const swap = (reduced: boolean | null) =>
  reduced
    ? { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 } }
    : {
        initial: { opacity: 0, x: -6, filter: "blur(3px)" },
        animate: { opacity: 1, x: 0, filter: "blur(0px)" },
        exit: { opacity: 0, x: 6, filter: "blur(3px)" },
      };

/** + that turns into the action-blue check a started 둘러보기 card wears. */
function AddButton({
  added,
  onClick,
  label,
  addedLabel,
}: {
  added: boolean;
  onClick: () => void;
  label: string;
  addedLabel: string;
}) {
  const reduced = useReducedMotion();
  return (
    <motion.button
      type="button"
      onClick={onClick}
      aria-pressed={added}
      aria-label={added ? addedLabel : label}
      whileTap={reduced ? undefined : { scale: 0.88 }}
      className={cn(
        "relative flex size-8 shrink-0 items-center justify-center rounded-full border transition-[background-color,border-color,color,box-shadow] duration-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
        added
          ? "border-action bg-action text-white shadow-[0_6px_16px_-6px_var(--color-action)]"
          : "border-neutral-1000-a10 bg-bg-floating text-neutral-primary hover:border-neutral-1000-a50"
      )}
    >
      <AnimatePresence initial={false} mode="popLayout">
        {added ? (
          <motion.span
            key="check"
            initial={
              reduced ? { opacity: 0 } : { opacity: 0, scale: 0.3, rotate: -45 }
            }
            animate={{ opacity: 1, scale: 1, rotate: 0 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.3 }}
            transition={{ type: "spring", stiffness: 480, damping: 22 }}
          >
            <Check aria-hidden className="size-4" strokeWidth={3} />
          </motion.span>
        ) : (
          <motion.span
            key="plus"
            initial={
              reduced ? { opacity: 0 } : { opacity: 0, scale: 0.3, rotate: 90 }
            }
            animate={{ opacity: 1, scale: 1, rotate: 0 }}
            exit={
              reduced ? { opacity: 0 } : { opacity: 0, scale: 0.3, rotate: 90 }
            }
            transition={{ duration: 0.2, ease: "easeOut" }}
          >
            <Plus aria-hidden className="size-4" strokeWidth={2.2} />
          </motion.span>
        )}
      </AnimatePresence>
    </motion.button>
  );
}

/**
 * The profile read after 자료: Harper's face while the background is read, 둘러보기 cards the person can hand Harper
 * meanwhile (or, from a Harper candidate mail, the mail's postings), and 시작하기 once the read is done.
 */
export function JoinLoading({
  copy,
  done,
  cards,
  picked,
  onToggle,
  postings,
}: {
  copy: JoinCopy;
  done: boolean;
  cards: ExploreShownCard[] | null;
  picked: string[];
  onToggle: (id: string) => void;
  postings: JoinMailPosting[] | null;
}) {
  const reduced = useReducedMotion();
  const status = swap(reduced);

  return (
    <div className="flex flex-1 flex-col">
      <div
        role="status"
        aria-live="polite"
        className="flex flex-col items-center text-center"
      >
        <motion.div
          initial={reduced ? false : { scale: 0.9, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
        >
          {/* At the laptop while the background is read, pleased once it is done. */}
          <HarperFace
            state={done ? "done" : "browsing"}
            size={96}
            label="Harper"
          />
        </motion.div>
        <h1 className="mt-5 break-keep text-[22px] font-semibold leading-[1.35] tracking-[-0.02em] text-neutral-primary md:text-[24px]">
          <JoinTitleText text={copy.loadingTitle} />
        </h1>
        <div className="mt-3 h-7">
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span
              key={done ? "done" : "reading"}
              {...status}
              transition={{ duration: 0.4, ease: "easeInOut" }}
              className={cn(
                "inline-flex h-7 items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium",
                done
                  ? "border-positive/20 bg-positive-faded text-positive"
                  : "border-neutral-1000-a05 bg-bg-floating text-neutral-muted"
              )}
            >
              {done ? (
                <Check aria-hidden className="size-3.5" strokeWidth={2.6} />
              ) : (
                <span className="flex gap-1" aria-hidden>
                  {[0, 1, 2].map((dot) => (
                    <motion.span
                      key={dot}
                      className="size-1.5 rounded-full bg-neutral-1000-a50"
                      animate={
                        reduced
                          ? undefined
                          : { opacity: [0.25, 1, 0.25], y: [0, -2, 0] }
                      }
                      transition={{
                        duration: 1.1,
                        repeat: Infinity,
                        delay: dot * 0.16,
                        ease: "easeInOut",
                      }}
                    />
                  ))}
                </span>
              )}
              {done ? copy.loadingDone : copy.loadingWaiting}
            </motion.span>
          </AnimatePresence>
        </div>
      </div>

      {/* No 둘러보기 cards came back (and no mail postings): the read alone, without an empty list's heading. */}
      {postings || cards === null || cards.length ? (
        <section className="mt-10 pb-4">
          <h2 className="break-keep text-[16px] font-semibold leading-[1.5] text-neutral-primary">
            {postings ? copy.loadingPostingsTitle : copy.loadingHelpTitle}
          </h2>
          {postings ? (
            <ul className="mt-2">
              {postings.map((posting, index) => (
                <motion.li
                  key={`${posting.companyName}|${posting.title}`}
                  initial={
                    reduced ? false : { opacity: 0, y: 10, filter: "blur(3px)" }
                  }
                  animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
                  transition={{
                    duration: 0.4,
                    ease: "easeOut",
                    delay: reduced ? 0 : 0.15 + index * 0.06,
                  }}
                  className="flex items-center gap-3 border-b border-neutral-1000-a05 py-4 last:border-b-0"
                >
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-[10px] border border-neutral-1000-a05 bg-bg-floating text-[14px] font-semibold text-neutral-muted">
                    {(posting.companyName ?? posting.title)
                      .trim()
                      .charAt(0)
                      .toUpperCase()}
                  </span>
                  <span className="min-w-0 flex-1">
                    {posting.companyName ? (
                      <span className="block truncate text-[15px] font-semibold text-neutral-primary">
                        {posting.companyName}
                      </span>
                    ) : null}
                    <span className="block truncate text-[14px] text-neutral-muted">
                      {[posting.title, posting.location]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                </motion.li>
              ))}
            </ul>
          ) : (
            <ul className="mt-2">
              {(cards ?? []).map((card, index) => {
                const added = picked.includes(card.id);
                return (
                  <motion.li
                    key={card.id}
                    initial={
                      reduced
                        ? false
                        : { opacity: 0, y: 10, filter: "blur(3px)" }
                    }
                    animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
                    transition={{
                      duration: 0.4,
                      ease: "easeOut",
                      // Every card is listed: the stagger stops after the first screenful.
                      delay: reduced ? 0 : 0.15 + Math.min(index, 8) * 0.05,
                    }}
                    className="border-b border-neutral-1000-a05 last:border-b-0"
                  >
                    <div className="flex items-start gap-3 py-4">
                      <ExploreIcon emoji={card.icon} size={28} />
                      <button
                        type="button"
                        onClick={() => onToggle(card.id)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <span className="block text-[15px] font-semibold leading-snug tracking-[-0.3px] text-neutral-primary">
                          {card.title}
                        </span>
                        <span className="mt-1 line-clamp-2 block text-[14px] leading-[1.5] text-neutral-muted">
                          {card.description}
                        </span>
                      </button>
                      <AddButton
                        added={added}
                        onClick={() => onToggle(card.id)}
                        label={`${copy.add}: ${card.title}`}
                        addedLabel={`${copy.added}: ${card.title}`}
                      />
                    </div>
                  </motion.li>
                );
              })}
              {cards === null
                ? Array.from({ length: 4 }).map((_, index) => (
                    <li
                      key={index}
                      className="flex items-start gap-3 border-b border-neutral-1000-a05 py-4 last:border-b-0"
                    >
                      <span className="size-7 shrink-0 animate-pulse rounded-full bg-neutral-1000-a05" />
                      <span className="flex-1 space-y-2">
                        <span className="block h-3.5 w-2/5 animate-pulse rounded bg-neutral-1000-a05" />
                        <span className="block h-3 w-4/5 animate-pulse rounded bg-neutral-1000-a05" />
                      </span>
                    </li>
                  ))
                : null}
            </ul>
          )}
        </section>
      ) : null}
    </div>
  );
}

/** 시작하기, in the page's footer: it waits for the reading to finish. */
export function JoinLoadingStart({
  copy,
  done,
  starting,
  onStart,
}: {
  copy: JoinCopy;
  done: boolean;
  starting: boolean;
  onStart: () => void;
}) {
  const reduced = useReducedMotion();
  const status = swap(reduced);
  // The onboarding's footer while it reads: 이전 stays beside the button but can't be used (the read has started).
  return (
    <div className="flex min-h-[80px] w-full flex-row items-start gap-3">
      <AnimatedButton
        type="button"
        variant="secondary"
        size="lg"
        disabled
        className="min-w-[110px] font-normal disabled:opacity-100"
      >
        {copy.prev}
      </AnimatedButton>
      <AnimatedButton
        type="button"
        variant="primary"
        size="lg"
        disabled={!done || starting}
        onClick={onStart}
        className="relative w-full overflow-hidden bg-neutral-950 px-4 font-normal disabled:opacity-100 disabled:bg-neutral-1000-a10 disabled:border-transparent disabled:text-neutral-muted"
      >
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.span
            key={done ? (starting ? "starting" : "start") : "wait"}
            {...status}
            transition={{ duration: 0.4, ease: "easeInOut" }}
            className="inline-flex items-center gap-2"
          >
            {!done || starting ? (
              <Loader2 aria-hidden className="size-4 animate-spin" />
            ) : null}
            {done ? copy.start : copy.loadingWaiting}
          </motion.span>
        </AnimatePresence>
      </AnimatedButton>
    </div>
  );
}

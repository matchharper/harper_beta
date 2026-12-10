import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Check, Clock3, FileText, MessageSquareText, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import ResumeDropzone, {
  type ResumeFileSelectSource,
} from "@/components/career/ResumeDropzone";
import { showToast } from "@/components/toast/toast";
import { BareButton } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/cn";
import {
  getTalentNetworkProfileInputLabel,
  type TalentNetworkProfileInputType,
} from "@/lib/talentNetworkOptions";
import type { JoinCopy } from "./copy";
import { JoinAiImport } from "./JoinAiImport";
import { JoinFieldMessage } from "./JoinFrame";
import {
  JoinProfilePhoto,
  ProfileLines,
  type LinkedinSearchResult,
} from "./JoinLinkedinFinder";

/**
 * 자료: the onboarding's 프로필 연결 tiles and rows (three tiles a row, several at once, the LinkedIn row and the resume
 * drop zone under them) with four choices: CV/이력서, 링크드인, AI에게서 가져오기, 나중에 추가할게요. 나중에 stands
 * alone; it, or nothing filled in, starts the chat without materials.
 */

export type JoinInput = Extract<TalentNetworkProfileInputType, "cv" | "linkedin"> | "ai" | "later";
export type JoinLinkInput = "linkedin";
export const JOIN_INPUTS: readonly JoinInput[] = ["cv", "linkedin", "ai", "later"];
export const JOIN_LINK_INPUTS: readonly JoinLinkInput[] = ["linkedin"];

const LINK_PLACEHOLDERS: Record<JoinLinkInput, string> = {
  linkedin: "https://linkedin.com/in/...",
};

/** 나중에 추가할게요 is the one choice that leaves the others out. */
export const toggleJoinInput = (current: JoinInput[], input: JoinInput): JoinInput[] => {
  if (current.includes(input)) return current.filter((item) => item !== input);
  if (input === "later") return ["later"];
  return [...current.filter((item) => item !== "later"), input];
};

const IconMask = ({ src, size }: { src: string; size: string }) => (
  <span
    aria-hidden
    className={cn("block bg-neutral-1000/80", size)}
    style={{
      WebkitMaskImage: `url(${src})`,
      WebkitMaskPosition: "center",
      WebkitMaskRepeat: "no-repeat",
      WebkitMaskSize: "contain",
      maskImage: `url(${src})`,
      maskPosition: "center",
      maskRepeat: "no-repeat",
      maskSize: "contain",
    }}
  />
);

const INPUT_ICONS: Record<JoinInput, ReactNode> = {
  cv: <FileText aria-hidden className="h-6 w-6" />,
  linkedin: <IconMask src="/images/logos/linkedin.svg" size="h-7 w-7" />,
  ai: <MessageSquareText aria-hidden className="h-6 w-6" />,
  later: <Clock3 aria-hidden className="h-6 w-6" />,
};

/** The onboarding's ProfileInputToggle. */
function InputTile({
  active,
  label,
  icon,
  onClick,
}: {
  active: boolean;
  label: string;
  icon: ReactNode;
  onClick: () => void;
}) {
  return (
    <BareButton
      type="button"
      onClick={onClick}
      aria-pressed={active}
      data-selected={active}
      className={cn(
        "career-onboarding-option career-glass relative flex h-[104px] w-full shrink-0 flex-col items-center justify-center gap-2 rounded-md border px-3 py-3 text-center text-[13px] font-medium leading-4 transition",
        active
          ? "border-neutral-800 bg-bg-weak"
          : "border-neutral-1000-a05 bg-bg-floating text-neutral-primary hover:border-neutral-800 hover:bg-bg-weak"
      )}
    >
      <span className="absolute right-1.5 top-1.5" aria-hidden>
        <span
          className={cn(
            "flex size-4 items-center justify-center rounded-[5px] border border-stroke transition-colors duration-200",
            active && "border-primary bg-primary text-on-inverse"
          )}
        >
          <AnimatePresence initial={false}>
            {active ? (
              <motion.span
                initial={{ scale: 0.4, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.4, opacity: 0 }}
                transition={{ type: "spring", stiffness: 520, damping: 26 }}
              >
                <Check className="size-3" strokeWidth={2.5} />
              </motion.span>
            ) : null}
          </AnimatePresence>
        </span>
      </span>
      <span className="flex h-9 w-12 items-center justify-center text-neutral-muted">
        {icon}
      </span>
      {/* Two lines of label fit the 104px tile with a 36px icon row (the onboarding's 48px row cuts them off). */}
      <span className="line-clamp-2 break-keep leading-[18px]">{label}</span>
    </BareButton>
  );
}

/** The onboarding's LinkInput: the label beside the field from md up, above it on a phone. */
function LinkRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex w-full flex-col gap-2 md:flex-row md:items-start">
      <Text
        as="div"
        variant="body"
        tone="neutral"
        className="w-full shrink-0 text-[14px] font-normal md:w-1/4 md:pt-2.5"
      >
        {label}
      </Text>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/** The step's scroller fades its last 40px (JoinFrame's mask): a row is in sight only above that. */
const SCROLLER_FADE_PX = 48;

/** The nearest ancestor that scrolls vertically (JoinFrame's content area), or null for the page itself. */
function scrollerOf(element: HTMLElement): HTMLElement | null {
  for (let node = element.parentElement; node; node = node.parentElement) {
    const { overflowY } = window.getComputedStyle(node);
    if ((overflowY === "auto" || overflowY === "scroll") && node.scrollHeight > node.clientHeight) return node;
  }
  return null;
}

/**
 * Scrolls just enough to bring a row hidden below the scroller's visible part (or its fade) into sight, never past its
 * own top; does nothing when it is already in sight.
 */
function revealBelow(row: HTMLElement, reduced: boolean | null) {
  const scroller = scrollerOf(row);
  const box = scroller ? scroller.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
  const rect = row.getBoundingClientRect();
  const hidden = rect.bottom - (box.bottom - SCROLLER_FADE_PX);
  const by = Math.min(hidden, rect.top - box.top);
  if (!(by > 0)) return;
  (scroller ?? window).scrollBy({ top: by, behavior: reduced ? "auto" : "smooth" });
}

/** A row that opens and closes with its tile. */
function Reveal({ children }: { children: ReactNode }) {
  const reduced = useReducedMotion();
  return (
    <motion.div
      initial={reduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
      animate={reduced ? { opacity: 1 } : { opacity: 1, height: "auto" }}
      exit={reduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
      transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
      // Room for the field's focus ring inside the clipped height.
      className="-mx-1 overflow-hidden px-1"
    >
      <div className="py-2">{children}</div>
    </motion.div>
  );
}

export function JoinMaterials({
  copy,
  locale,
  selected,
  onToggle,
  links,
  onLinkChange,
  resumeFile,
  onResumeFile,
  pickedProfile,
  onClearPicked,
  aiPrompt,
  aiText,
  onAiTextChange,
  error,
}: {
  copy: JoinCopy;
  locale: "ko" | "en";
  selected: JoinInput[];
  onToggle: (input: JoinInput) => void;
  links: Record<JoinLinkInput, string>;
  onLinkChange: (input: JoinLinkInput, value: string) => void;
  resumeFile: File | null;
  onResumeFile: (file: File | null) => void;
  pickedProfile: LinkedinSearchResult | null;
  onClearPicked: () => void;
  aiPrompt: string;
  aiText: string;
  onAiTextChange: (value: string) => void;
  error: string | null;
}) {
  const reduced = useReducedMotion();
  const label = (input: JoinInput) =>
    input === "ai"
      ? copy.aiTile
      : input === "later"
        ? copy.laterTile
        : getTalentNetworkProfileInputLabel(input, locale);

  // A row opened by a tile can land below the fold (the AI panel is tall): the last one opened is brought into view.
  const [opened, setOpened] = useState<JoinInput | null>(null);
  const openedRef = useRef<HTMLDivElement>(null);
  const toggle = (input: JoinInput) => {
    setOpened(selected.includes(input) ? null : input);
    onToggle(input);
  };
  useEffect(() => {
    if (!opened) return;
    const timer = setTimeout(
      () =>
        openedRef.current?.scrollIntoView({
          block: "nearest",
          behavior: reduced ? "auto" : "smooth",
        }),
      300
    );
    return () => clearTimeout(timer);
  }, [opened, reduced]);
  const anchor = (input: JoinInput) =>
    opened === input ? { ref: openedRef } : {};
  // A résumé that arrives without a tap here (the one attached to an Ashley mail, read in after the step opened) sits
  // below the tiles, under the buttons on a short screen: it is brought into view so they see it is already there.
  // Only as far as it is hidden, and not at all when it is already in sight: on a tall screen (a PC) the step opens
  // with the row visible, and scrolling there would cut the title and the logo off for nothing (12/10 re-shoot).
  const resumeRowRef = useRef<HTMLDivElement>(null);
  const resumeName = resumeFile?.name ?? "";
  useEffect(() => {
    if (!resumeName) return;
    const timer = setTimeout(() => {
      const row = resumeRowRef.current;
      if (row) revealBelow(row, reduced);
    }, 320);
    return () => clearTimeout(timer);
  }, [resumeName, reduced]);
  // The profile picked in 링크드인 프로필 찾기 opens under the field, which can be below the fold on a phone.
  const pickedRef = useRef<HTMLDivElement>(null);
  const pickedUrl = pickedProfile?.url ?? null;
  useEffect(() => {
    if (!pickedUrl) return;
    const timer = setTimeout(
      () => pickedRef.current?.scrollIntoView({ block: "nearest", behavior: reduced ? "auto" : "smooth" }),
      260
    );
    return () => clearTimeout(timer);
  }, [pickedUrl, reduced]);

  return (
    <div>
      <div className="grid w-full grid-cols-3 gap-2">
        {JOIN_INPUTS.map((input) => (
          <InputTile
            key={input}
            active={selected.includes(input)}
            label={label(input)}
            icon={INPUT_ICONS[input]}
            onClick={() => toggle(input)}
          />
        ))}
      </div>

      <div className="mt-3 flex w-full flex-col text-left">
        <AnimatePresence initial={false}>
          {JOIN_LINK_INPUTS.filter((input) => selected.includes(input)).map(
            (input) => (
              <Reveal key={input}>
                <div {...anchor(input)} className="scroll-mb-28">
                  <LinkRow label={label(input)}>
                    <Input
                      type="url"
                      inputMode="url"
                      // Chrome suggests what was typed into fields of the same name elsewhere: without a name it has none.
                      name={input}
                      id={`join-${input}`}
                      autoComplete="url"
                      value={links[input]}
                      onChange={(event) =>
                        onLinkChange(input, event.target.value)
                      }
                      placeholder={LINK_PLACEHOLDERS[input]}
                      className="font-light"
                    />
                    <AnimatePresence initial={false}>
                      {pickedProfile ? (
                        <motion.div
                          ref={pickedRef}
                          key={pickedProfile.url}
                          initial={{ opacity: 0, y: -4 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -4 }}
                          transition={{ duration: 0.2, ease: "easeOut" }}
                          className="mt-2 flex scroll-mb-12 items-center gap-3 rounded-md border border-neutral-1000-a05 bg-bg-floating px-3 py-2.5"
                        >
                          <JoinProfilePhoto result={pickedProfile} size={36} />
                          <ProfileLines result={pickedProfile} compact />
                          <button
                            type="button"
                            onClick={onClearPicked}
                            aria-label={copy.clearProfile}
                            className="flex size-7 items-center justify-center rounded-full text-neutral-soft transition-colors hover:bg-neutral-1000-a05 hover:text-neutral-primary"
                          >
                            <X aria-hidden className="size-3.5" />
                          </button>
                        </motion.div>
                      ) : null}
                    </AnimatePresence>
                  </LinkRow>
                </div>
              </Reveal>
            )
          )}
          {selected.includes("cv") ? (
            <Reveal key="cv">
              <div ref={resumeRowRef}>
                <div {...anchor("cv")} className="scroll-mb-28">
                <ResumeDropzone
                  inputId="career-join-resume-upload"
                  accept=".pdf,.docx,.txt,.md"
                  fileName={resumeFile?.name ?? ""}
                  onFileSelect={(
                    file: File | null,
                    _source: ResumeFileSelectSource
                  ) => onResumeFile(file)}
                  onFileReject={(_file, _source, reason) =>
                    showToast({
                      message:
                        reason === "file-size"
                          ? copy.resumeTooLarge
                          : copy.resumeUnsupported,
                      variant: "white",
                    })
                  }
                  title={copy.resumeTitle}
                  description={copy.resumeDescription}
                  dragTitle={copy.resumeDragTitle}
                  dragDescription={copy.resumeDragDescription}
                  selectedDescription={copy.resumeSelected}
                />
                </div>
              </div>
            </Reveal>
          ) : null}
          {selected.includes("ai") ? (
            <Reveal key="ai">
              <div {...anchor("ai")} className="scroll-mb-28">
                <JoinAiImport
                  copy={copy}
                  prompt={aiPrompt}
                  pasted={aiText}
                  onPastedChange={onAiTextChange}
                  invalid={Boolean(error)}
                />
              </div>
            </Reveal>
          ) : null}
        </AnimatePresence>
        <JoinFieldMessage message={error} />
      </div>
    </div>
  );
}

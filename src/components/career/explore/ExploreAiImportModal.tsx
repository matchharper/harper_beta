"use client";

import { useEffect, useRef, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { ChatGptIcon, ClaudeIcon, GoogleGeminiIcon } from "@hugeicons/core-free-icons";
import { ArrowUpRight, Check, Copy } from "lucide-react";
import TalentCareerModal from "@/components/common/TalentCareerModal";
import { MuteButton } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useMessages } from "@/i18n/useMessage";
import { useCareerT } from "@/i18n/useCareerT";
import { AI_IMPORT_DESTINATIONS, aiImportPrompt } from "@/lib/career/explore/aiImport";
import { cn } from "@/lib/utils";

const ICONS = { chatgpt: ChatGptIcon, claude: ClaudeIcon, gemini: GoogleGeminiIcon } as const;

/** Copy ↔ check with the Slide Blur Swap (Design.md). */
function CopyIcon({ copied }: { copied: boolean }) {
  const swap = "absolute size-4 transition-[translate,opacity,filter] duration-500 ease-in-out motion-reduce:transition-none";
  return (
    <span aria-hidden className="relative inline-flex size-4 shrink-0 items-center justify-center">
      <Copy className={cn(swap, copied ? "translate-x-1.5 opacity-0 blur-[3px]" : "translate-x-0 opacity-100 blur-[0px]")} />
      <Check className={cn(swap, copied ? "translate-x-0 opacity-100 blur-[0px]" : "-translate-x-1.5 opacity-0 blur-[3px]")} />
    </span>
  );
}

/** The clipboard API, then the older copy command for browsers that refuse it (no focus needed inside the dialog). */
async function writeClipboard(text: string, container: Element | null) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    (container ?? document.body).appendChild(area);
    area.select();
    const copied = document.execCommand("copy");
    area.remove();
    return copied;
  }
}

/**
 * 다른 AI의 정보 옮기기: the prompt to copy, links that open ChatGPT, Claude or Gemini, and once the prompt is copied a
 * box in its place for the answer. If the browser will not copy, the prompt stays selected for copying by hand and the
 * answer box opens under it. 제출하기 hands the answer to `onSubmit`, which sends it to Harper.
 */
export function ExploreAiImportModal({
  open,
  ready,
  onClose,
  onSubmit,
}: {
  open: boolean;
  /** The chat can take a message now. */
  ready: boolean;
  onClose: () => void;
  onSubmit: (answer: string) => void;
}) {
  const t = useCareerT();
  const { locale } = useMessages();
  const prompt = aiImportPrompt(locale);
  // After the first copy the prompt gives way to the answer box; the answer stays if the modal is closed and reopened.
  const [pasting, setPasting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [answer, setAnswer] = useState("");
  const timer = useRef<number | undefined>(undefined);
  const promptRef = useRef<HTMLDivElement>(null);
  const linksRef = useRef<HTMLDivElement>(null);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    const node = promptRef.current;
    if (!copyFailed || !node) return;
    const range = document.createRange();
    range.selectNodeContents(node);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
  }, [copyFailed]);

  const copy = async () => {
    if (!(await writeClipboard(prompt, linksRef.current?.closest("[role=dialog]") ?? null))) {
      setCopyFailed(true);
      setPasting(true);
      return;
    }
    setCopyFailed(false);
    setPasting(true);
    setCopied(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 2000);
  };

  const submit = () => {
    const text = answer.trim();
    if (!text || !ready) return;
    onSubmit(text);
    setAnswer("");
    setPasting(false);
    setCopyFailed(false);
  };

  const copyLabel = copied ? t("career.explore.ai_import.copied", "복사했어요") : t("career.explore.ai_import.copy", "프롬프트 복사");
  return (
    <TalentCareerModal
      open={open}
      onClose={onClose}
      mobileBottomSheet
      bodyClassName="px-4 sm:px-5"
      title={t("career.explore.ai_import.title", "쓰던 AI에서 정보 옮겨 오기")}
      description={pasting
        ? t("career.explore.ai_import.paste_hint", "AI가 준 답을 그대로 붙여 넣어 주세요. 제출하면 Harper가 읽고 정리해서 기억해요.")
        : t("career.explore.ai_import.copy_hint", "이 프롬프트를 복사해 쓰던 AI에 붙여 넣어 주세요.")}
      footer={
        <div className="flex items-center justify-end gap-2">
          <span role="status" className="sr-only">{copied ? t("career.explore.ai_import.copied", "복사했어요") : ""}</span>
          <MuteButton variant={pasting ? "neutral" : "dark"} size="lg" className="max-sm:flex-1" onClick={() => void copy()}>
            <CopyIcon copied={copied} />
            {copyLabel}
          </MuteButton>
          {pasting && (
            <MuteButton variant="dark" size="lg" className="max-sm:flex-1" disabled={!answer.trim() || !ready} onClick={submit}>
              {t("career.explore.ai_import.submit", "제출하기")}
            </MuteButton>
          )}
        </div>
      }
    >
      {(!pasting || copyFailed) && (
        <div ref={promptRef} className={cn("overflow-y-auto whitespace-pre-wrap rounded-xl bg-bg-weak px-4 py-3 text-[13px] leading-[1.6] text-neutral-primary", copyFailed ? "max-h-[160px]" : "max-h-[320px]")}>
          {prompt}
        </div>
      )}
      {copyFailed && (
        <p className="mt-2 text-[13px] text-feedback-danger">
          {t("career.explore.ai_import.copy_failed", "복사하지 못했어요. 선택된 프롬프트를 직접 복사해 주세요.")}
        </p>
      )}
      {pasting && (
        <Textarea
          isMain
          autoFocus={!copyFailed}
          rows={12}
          value={answer}
          onChange={event => setAnswer(event.target.value)}
          aria-label={t("career.explore.ai_import.answer_label", "쓰던 AI의 답")}
          placeholder={t("career.explore.ai_import.answer_placeholder", "쓰던 AI가 준 답을 붙여 넣어 주세요")}
          className={cn(copyFailed ? "mt-3 min-h-[200px]" : "min-h-[280px]")}
        />
      )}
      <div ref={linksRef} className="mt-4 flex flex-wrap gap-2">
        {AI_IMPORT_DESTINATIONS.map(destination => (
          <MuteButton key={destination.id} asChild variant="neutral">
            {/* Opening an AI copies the prompt too, so it is ready to paste there. */}
            <a href={destination.url} target="_blank" rel="noopener noreferrer" onClick={() => void copy()}>
              <HugeiconsIcon icon={ICONS[destination.id]} aria-hidden className="size-4" />
              {destination.label}
              <ArrowUpRight aria-hidden className="size-3.5 text-neutral-soft" />
            </a>
          </MuteButton>
        ))}
      </div>
    </TalentCareerModal>
  );
}

import { HugeiconsIcon } from "@hugeicons/react";
import {
  ChatGptIcon,
  ClaudeIcon,
  GoogleGeminiIcon,
} from "@hugeicons/core-free-icons";
import { ArrowUpRight, Check, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { showToast } from "@/components/toast/toast";
import { MuteButton } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/cn";
import type { JoinCopy } from "./copy";

/**
 * AI에게서 가져오기: the prompt to copy (as in 둘러보기's 쓰던 AI에서 정보 옮겨 오기), links that open ChatGPT, Claude or
 * Gemini with it, and a box for the answer.
 */

const ASSISTANTS = [
  {
    id: "chatgpt",
    name: "ChatGPT",
    icon: ChatGptIcon,
    href: (prompt: string) =>
      `https://chatgpt.com/?q=${encodeURIComponent(prompt)}`,
  },
  {
    id: "claude",
    name: "Claude",
    icon: ClaudeIcon,
    href: (prompt: string) =>
      `https://claude.ai/new?q=${encodeURIComponent(prompt)}`,
  },
  // Gemini takes no prompt in its address: the prompt is copied and pasted there.
  {
    id: "gemini",
    name: "Gemini",
    icon: GoogleGeminiIcon,
    href: () => "https://gemini.google.com/app",
  },
] as const;

const copyText = async (text: string) => {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
};

/** Copy ↔ check with the Slide Blur Swap (Design.md). */
function CopyIcon({ copied }: { copied: boolean }) {
  const swap =
    "absolute size-4 transition-[translate,opacity,filter] duration-500 ease-in-out motion-reduce:transition-none";
  return (
    <span
      aria-hidden
      className="relative inline-flex size-4 shrink-0 items-center justify-center"
    >
      <Copy
        className={cn(
          swap,
          copied
            ? "translate-x-1.5 opacity-0 blur-[3px]"
            : "translate-x-0 opacity-100 blur-[0px]"
        )}
      />
      <Check
        className={cn(
          swap,
          copied
            ? "translate-x-0 opacity-100 blur-[0px]"
            : "-translate-x-1.5 opacity-0 blur-[3px]"
        )}
      />
    </span>
  );
}

export function JoinAiImport({
  copy,
  prompt,
  pasted,
  onPastedChange,
  invalid,
}: {
  copy: JoinCopy;
  prompt: string;
  pasted: string;
  onPastedChange: (value: string) => void;
  invalid: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    []
  );
  const copyPrompt = async () => {
    const ok = await copyText(prompt);
    if (!ok) return false;
    setCopied(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 2000);
    return true;
  };

  return (
    <div>
      <p className="text-[14px] leading-[1.55] text-neutral-primary">{copy.aiHint}</p>
      <div className="relative mt-3">
        <div className="max-h-[96px] overflow-y-auto whitespace-pre-wrap rounded-lg bg-bg-weak py-3 pl-3.5 pr-12 text-[13px] leading-[1.6] text-neutral-muted">
          {prompt}
        </div>
        <button
          type="button"
          onClick={() => void copyPrompt()}
          aria-label={copied ? copy.aiCopied : copy.aiCopy}
          title={copied ? copy.aiCopied : copy.aiCopy}
          className="absolute right-2 top-2 flex size-8 items-center justify-center rounded-md text-neutral-muted transition-colors hover:bg-neutral-1000-a05 hover:text-neutral-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          <CopyIcon copied={copied} />
        </button>
        <span role="status" className="sr-only">
          {copied ? copy.aiCopied : ""}
        </span>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {ASSISTANTS.map((assistant) => (
          <MuteButton key={assistant.id} asChild variant="neutral">
            <a
              href={assistant.href(prompt)}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => {
                void copyPrompt().then((ok) => {
                  if (ok && assistant.id === "gemini") showToast({ message: copy.aiCopiedOpen(assistant.name), variant: "white" });
                });
              }}
            >
              <HugeiconsIcon icon={assistant.icon} aria-hidden className="size-4" />
              {assistant.name}
              <ArrowUpRight aria-hidden className="size-3.5 text-neutral-soft" />
            </a>
          </MuteButton>
        ))}
      </div>
      <Textarea
        value={pasted}
        onChange={(event) => onPastedChange(event.target.value)}
        placeholder={copy.aiPastePlaceholder}
        aria-label={copy.aiPasteLabel}
        aria-invalid={invalid || undefined}
        rows={5}
        className={cn("mt-4 min-h-[132px] text-[15px] leading-6", invalid && "border-critical/50")}
      />
    </div>
  );
}

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ChevronRight, Search } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import TalentCareerModal from "@/components/common/TalentCareerModal";
import { MuteButton } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { FetchWithAuth } from "@/hooks/career/useCareerApi";
import type { LinkedinSearchResult } from "@/app/api/talent/linkedin-search/route";
import type { JoinCopy } from "./copy";

export type { LinkedinSearchResult };

/** LinkedIn titles read "Name - Headline - Company": the name, and the rest as one line. */
export const splitProfileTitle = (title: string) => {
  const [name, ...rest] = title.split(/\s+[-–|]\s+/);
  return { name: name?.trim() || title, headline: rest.map((part) => part.trim()).filter(Boolean).join(" · ") };
};

// 박지우 → 박, Jiwoo Park → JP.
const initials = (title: string) => {
  const words = splitProfileTitle(title).name.split(/\s+/).filter((word) => /^\p{L}/u.test(word));
  if (!words.length) return "?";
  if (/^\p{Script=Hangul}/u.test(words[0])) return words[0][0];
  return words
    .slice(0, 2)
    .map((word) => word[0].toUpperCase())
    .join("");
};

function ProfilePhoto({ result, size = 40 }: { result: Pick<LinkedinSearchResult, "image" | "name">; size?: number }) {
  const [failed, setFailed] = useState(false);
  return (
    <span
      className="flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-neutral-1000-a05 text-[13px] font-semibold text-neutral-muted"
      style={{ width: size, height: size }}
    >
      {result.image && !failed ? (
        // LinkedIn's photo host is not one next/image knows; a plain image, without a referrer.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={result.image} alt="" referrerPolicy="no-referrer" className="h-full w-full object-cover" onError={() => setFailed(true)} />
      ) : (
        initials(result.name)
      )}
    </span>
  );
}

export { ProfilePhoto as JoinProfilePhoto };

/** The name, the title's headline, and a line of what the profile says. */
export function ProfileLines({ result, compact = false }: { result: LinkedinSearchResult; compact?: boolean }) {
  const { name, headline } = splitProfileTitle(result.name);
  const detail = headline || result.snippet;
  const extra = headline && result.snippet && !compact ? result.snippet : "";
  return (
    <span className="min-w-0 flex-1">
      <span className={`block truncate font-medium text-neutral-primary ${compact ? "text-[14px]" : "text-[14px] leading-5"}`}>{name}</span>
      {detail ? <span className={`block truncate text-neutral-muted ${compact ? "text-[12px]" : "text-[12.5px] leading-[17px]"}`}>{detail}</span> : null}
      {extra ? <span className="line-clamp-1 text-[12px] leading-4 text-neutral-soft">{extra}</span> : null}
    </span>
  );
}

/**
 * 링크드인 프로필 찾기: one search per 검색 for "{name}, {company or school}, site:linkedin.com/in", up to ten
 * profiles; picking one fills the LinkedIn field. A bottom sheet on a phone.
 */
export function JoinLinkedinFinder({
  open,
  onClose,
  onPick,
  name,
  copy,
  fetchWithAuth,
}: {
  open: boolean;
  onClose: () => void;
  onPick: (result: LinkedinSearchResult) => void;
  name: string;
  copy: JoinCopy;
  fetchWithAuth: FetchWithAuth;
}) {
  const reduced = useReducedMotion();
  const [query, setQuery] = useState("");
  const [state, setState] = useState<"idle" | "searching" | "done" | "failed">("idle");
  const [results, setResults] = useState<LinkedinSearchResult[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const searchId = useRef(0);

  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => inputRef.current?.focus(), 120);
    return () => clearTimeout(timer);
  }, [open]);

  const search = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = query.trim();
    if (!trimmed || state === "searching") return;
    const id = ++searchId.current;
    setState("searching");
    try {
      const response = await fetchWithAuth("/api/talent/linkedin-search", {
        method: "POST",
        body: JSON.stringify({ name, query: trimmed }),
      });
      const payload = (await response.json().catch(() => ({}))) as { results?: LinkedinSearchResult[] };
      if (id !== searchId.current) return;
      if (!response.ok) throw new Error("search failed");
      setResults(payload.results ?? []);
      setState("done");
    } catch {
      if (id !== searchId.current) return;
      setResults([]);
      setState("failed");
    }
  };

  return (
    <TalentCareerModal
      open={open}
      onClose={onClose}
      mobileBottomSheet
      title={copy.finderTitle}
      description={copy.finderDescription}
      // The page under it is large type: the Career glass at 64% lets it read through, so this panel is nearly opaque.
      panelClassName="sm:max-w-[480px] bg-[rgb(255_255_255/0.9)]"
      // The body scrolls, which clips the input's focus ring at its top edge: 4px moves from the header into the body.
      headerClassName="pb-4"
      bodyClassName="px-4 pb-5 pt-1 sm:px-5"
    >
      <form onSubmit={search} className="flex items-center gap-2">
        <Input
          ref={inputRef}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={copy.finderPlaceholder}
          aria-label={copy.finderPlaceholder}
          className="h-10 flex-1"
          enterKeyHint="search"
        />
        <MuteButton type="submit" variant="dark" size="lg" disabled={!query.trim() || state === "searching"} className="h-10 shrink-0">
          <Search aria-hidden className="size-4" />
          {copy.finderSearch}
        </MuteButton>
      </form>

      <div className={state === "idle" ? "" : "mt-4 min-h-[120px]"} aria-live="polite" aria-busy={state === "searching"}>
        {state === "searching" ? (
          <ul aria-label={copy.finderSearching} className="space-y-1">
            {Array.from({ length: 4 }).map((_, index) => (
              <li key={index} className="flex items-center gap-2.5 rounded-[10px] px-2 py-1.5">
                <span className="size-8 shrink-0 animate-pulse rounded-full bg-neutral-1000-a05" style={{ animationDelay: `${index * 120}ms` }} />
                <span className="flex-1 space-y-1.5">
                  <span className="block h-3 w-1/3 animate-pulse rounded bg-neutral-1000-a05" style={{ animationDelay: `${index * 120}ms` }} />
                  <span className="block h-3 w-2/3 animate-pulse rounded bg-neutral-1000-a05" style={{ animationDelay: `${index * 120 + 60}ms` }} />
                </span>
              </li>
            ))}
          </ul>
        ) : state === "failed" || (state === "done" && results.length === 0) ? (
          <p className="px-2 py-6 text-center text-[14px] text-neutral-soft">{state === "failed" ? copy.finderFailed : copy.finderEmpty}</p>
        ) : (
          <ul className="-mx-1 space-y-0.5">
            <AnimatePresence initial>
              {results.map((result, index) => (
                <motion.li
                  key={result.url}
                  initial={reduced ? { opacity: 0 } : { opacity: 0, y: 8, filter: "blur(3px)" }}
                  animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
                  transition={{ duration: 0.28, ease: "easeOut", delay: reduced ? 0 : index * 0.035 }}
                >
                  <button
                    type="button"
                    onClick={() => onPick(result)}
                    className="group flex w-full items-center gap-2.5 rounded-[10px] px-2 py-1.5 text-left transition-colors hover:bg-neutral-1000-a05 focus-visible:bg-neutral-1000-a05 focus-visible:outline-none"
                  >
                    <ProfilePhoto result={result} size={32} />
                    <ProfileLines result={result} />
                    <ChevronRight
                      aria-hidden
                      className="size-4 shrink-0 text-neutral-soft opacity-0 transition-[opacity,transform] duration-200 group-hover:translate-x-0.5 group-hover:opacity-100"
                    />
                  </button>
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
        )}
      </div>
    </TalentCareerModal>
  );
}

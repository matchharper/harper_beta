import { AnimatePresence, motion, useAnimationControls, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { cn } from "@/lib/cn";
import { JOIN_SHAKE } from "./JoinFrame";

/**
 * Six boxes, one digit each. Typing moves to the next box; Backspace on an empty box goes back and clears that one;
 * a paste (or the phone's code autofill) fills every box from the first.
 */
export function JoinCodeInput({
  length = 6,
  value,
  onChange,
  onComplete,
  invalidKey,
  disabled = false,
  digitLabel,
}: {
  length?: number;
  value: string;
  onChange: (value: string) => void;
  onComplete?: (value: string) => void;
  /** Changes on each wrong code: the boxes shake and turn red until the next digit. */
  invalidKey: number;
  disabled?: boolean;
  digitLabel: (index: number) => string;
}) {
  const reduced = useReducedMotion();
  const inputs = useRef<Array<HTMLInputElement | null>>([]);
  const [focused, setFocused] = useState<number | null>(null);
  const [invalid, setInvalid] = useState(false);
  const controls = useAnimationControls();
  const digits = Array.from({ length }, (_, index) => value[index] ?? "");
  // The value as last written: focus moves before the parent re-renders with it, and fast typing must not bounce back.
  const latest = useRef(value);
  latest.current = value;

  useEffect(() => {
    if (!invalidKey) return;
    setInvalid(true);
    if (!reduced) void controls.start(JOIN_SHAKE);
    inputs.current[0]?.focus();
  }, [controls, invalidKey, reduced]);

  const focusBox = (index: number) => {
    const box = inputs.current[Math.max(0, Math.min(length - 1, index))];
    box?.focus();
    box?.select();
  };

  const write = (next: string, focusAt: number) => {
    const clean = next.replace(/\D/g, "").slice(0, length);
    setInvalid(false);
    latest.current = clean;
    onChange(clean);
    focusBox(focusAt);
    if (clean.length === length) onComplete?.(clean);
  };

  const fillFrom = (index: number, typed: string) => {
    const incoming = typed.replace(/\D/g, "");
    if (!incoming) return;
    // Several digits at once (autofill, a pasted code typed into one box) fill every box from the first.
    if (incoming.length >= length) return write(incoming, length - 1);
    const chars = Array.from({ length }, (_, at) => latest.current[at] ?? "");
    for (let offset = 0; offset < incoming.length && index + offset < length; offset += 1) chars[index + offset] = incoming[offset];
    const joined = chars.join("");
    const firstGap = chars.findIndex((char) => !char);
    write(joined.slice(0, firstGap === -1 ? length : firstGap), Math.min(length - 1, index + incoming.length));
  };

  const onKeyDown = (index: number) => (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Backspace") {
      event.preventDefault();
      const current = latest.current;
      if (current[index]) {
        write(current.slice(0, index) + current.slice(index + 1), index);
      } else if (index > 0) {
        write(current.slice(0, index - 1) + current.slice(index), index - 1);
      }
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      focusBox(index - 1);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      focusBox(Math.min(index + 1, latest.current.length));
    }
  };

  const onPaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const pasted = event.clipboardData.getData("text").replace(/\D/g, "");
    if (!pasted) return;
    event.preventDefault();
    write(pasted, Math.min(pasted.length, length - 1));
  };

  return (
    <motion.div animate={controls} className="flex w-full max-w-[400px] gap-2 md:gap-2.5">
      {digits.map((digit, index) => {
        const active = focused === index;
        return (
          <div key={index} className="relative aspect-[5/6] min-w-0 flex-1">
            <div
              aria-hidden
              className={cn(
                "flex h-full w-full items-center justify-center rounded-[12px] border bg-bg-floating/40 transition-[border-color,background-color,box-shadow] duration-200",
                invalid
                  ? "border-critical/60"
                  : active
                    ? "border-neutral-1000 bg-bg-floating shadow-[0_0_0_3px_var(--color-neutral-1000-a05)]"
                    : digit
                      ? "border-neutral-1000-a50"
                      : "border-neutral-1000-a10"
              )}
            >
              <AnimatePresence initial={false} mode="popLayout">
                {digit ? (
                  <motion.span
                    key={`${index}-${digit}`}
                    initial={reduced ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.85, filter: "blur(3px)" }}
                    animate={{ opacity: 1, y: 0, scale: 1, filter: "blur(0px)" }}
                    exit={reduced ? { opacity: 0 } : { opacity: 0, y: -8, filter: "blur(3px)" }}
                    transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                    className={cn(
                      "text-[26px] font-semibold tabular-nums leading-none md:text-[30px]",
                      invalid ? "text-critical" : "text-neutral-primary"
                    )}
                  >
                    {digit}
                  </motion.span>
                ) : active ? (
                  <motion.span
                    key="caret"
                    className="h-7 w-[2px] rounded-full bg-action md:h-8"
                    animate={{ opacity: [1, 1, 0, 0] }}
                    transition={{ duration: 1.05, repeat: Infinity, times: [0, 0.5, 0.5, 1] }}
                  />
                ) : null}
              </AnimatePresence>
            </div>
            <input
              ref={(element) => {
                inputs.current[index] = element;
              }}
              aria-label={digitLabel(index + 1)}
              autoComplete={index === 0 ? "one-time-code" : "off"}
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={length}
              disabled={disabled}
              value={digit}
              autoFocus={index === Math.min(value.length, length - 1)}
              onFocus={(event) => {
                // Boxes fill in order: a click past the first empty box lands on it.
                if (index > latest.current.length) return focusBox(latest.current.length);
                setFocused(index);
                event.currentTarget.select();
              }}
              onBlur={() => setFocused((current) => (current === index ? null : current))}
              onChange={(event) => fillFrom(index, event.target.value.replace(digit, "") || event.target.value)}
              onKeyDown={onKeyDown(index)}
              onPaste={onPaste}
              className="absolute inset-0 h-full w-full cursor-text rounded-[12px] bg-transparent text-center text-transparent caret-transparent outline-none selection:bg-transparent"
            />
          </div>
        );
      })}
    </motion.div>
  );
}

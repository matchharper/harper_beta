import {
  useLayoutEffect,
  useRef,
  type HTMLAttributes,
  type KeyboardEvent,
} from "react";

/**
 * Text the person edits where it stands, in the type it is shown in. It reports every change (`onText`) and the
 * end of an edit (`onDone`, on leaving it or Enter). While it has focus, a newer value from outside (Harper saved
 * the document) does not replace what is being typed; it shows once the person leaves.
 */
export function EditableText({
  as = "span",
  value,
  onText,
  onDone,
  onEnter,
  onEmptyBackspace,
  autoFocus,
  resetKey,
  ...rest
}: Omit<HTMLAttributes<HTMLElement>, "onInput" | "children"> & {
  as?: "span" | "p" | "h2" | "h3" | "h4" | "li" | "dt" | "dd";
  value: string;
  onText?: (text: string) => void;
  /** False refuses the edit (an empty required field), and the saved value comes back. */
  onDone?: (text: string) => boolean | void;
  /** Enter: what follows it (a new bullet). Without it, Enter ends the edit. */
  onEnter?: (text: string) => void;
  /** Backspace in an empty field. */
  onEmptyBackspace?: () => void;
  autoFocus?: boolean;
  /** Changes when edits failed to save: the saved value comes back even if it did not change. */
  resetKey?: number;
}) {
  const ref = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || node === document.activeElement) return;
    if (node.textContent !== value) node.textContent = value;
  }, [value, resetKey]);
  useLayoutEffect(() => {
    if (!autoFocus || !ref.current) return;
    ref.current.focus();
  }, [autoFocus]);
  const read = () => (ref.current?.textContent ?? "").replace(/\u00a0/g, " ");
  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if (onEnter) onEnter(read());
      else ref.current?.blur();
    } else if (event.key === "Escape") {
      ref.current?.blur();
    } else if (event.key === "Backspace" && onEmptyBackspace && !read()) {
      event.preventDefault();
      onEmptyBackspace();
    }
  };
  const Tag = as;
  return (
    <Tag
      {...rest}
      ref={ref as never}
      contentEditable="plaintext-only"
      suppressContentEditableWarning
      spellCheck={false}
      data-editable=""
      onInput={() => onText?.(read())}
      onBlur={() => {
        if (onDone?.(read()) === false && ref.current) ref.current.textContent = value;
      }}
      onKeyDown={handleKeyDown}
    />
  );
}

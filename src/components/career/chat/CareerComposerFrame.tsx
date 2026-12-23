import { ArrowUp } from "lucide-react";
import { forwardRef, type ComponentPropsWithoutRef } from "react";
import { ChatComposerFrame, type ChatComposerFrameProps } from "@/components/chat/ChatComposer";
import { MuteButton } from "@/components/ui/button";
import { useCareerT } from "@/i18n/useCareerT";
import { cn } from "@/lib/utils";

/**
 * The composer, over ChatComposerFrame's own layout (components/chat/ChatComposer.tsx). `max-md:` is a phone;
 * "collapsed" is the one-line pill a phone shows before it is tapped.
 *
 * The phone's text is 16px on purpose: iOS Safari zooms the page into any field whose text is under 16px when it is
 * tapped. The desktop writes at 15px, the size the chat reads in.
 */
export const DOTS_COMPOSER = {
  // Its hairline darkens while it is being typed in. `!`: the shared focus ring for the composer
  // (career-floating-sky.css) sits outside Tailwind's layer.
  frame: "focus-within:shadow-[0_0_0_1px_var(--career-dots-border-heavy),var(--career-dots-elevation-1)]!",
  // What is typed and the placeholder, at one size and weight. The token overlay draws the same text, so it takes
  // the same classes (`text`), or its highlighted opportunities would drift off the typed ones.
  text: "text-base leading-6 font-dots-medium md:text-[15px] lg:text-[15px]",
  placeholder: "placeholder:text-base placeholder:font-dots-medium md:placeholder:text-[15px]",
  // The collapsed pill is 48px: 12px above and below the 24px line.
  collapsed: "max-md:group-data-[expanded=false]/chat-composer:py-3",
  // What the next message answers (a reply, a 할 일) and any files sit 10px in from the composer's edge, 8px apart.
  context: "grid gap-2 px-2.5 pt-2.5",
} as const;

/** Where a message is written, to Harper or to a room. What differs between the two comes in as props. */
export const CareerComposerFrame = forwardRef<HTMLTextAreaElement, ChatComposerFrameProps>(function CareerComposerFrame(
  { className, textareaClassName, ...props },
  ref
) {
  return (
    <ChatComposerFrame
      ref={ref}
      actionLayout="footer"
      rows={1}
      enterKeyHint="send"
      {...props}
      className={cn("[--radius-composer-collapsed:var(--radius-pill)]", DOTS_COMPOSER.frame, className)}
      contextClassName={DOTS_COMPOSER.context}
      textareaClassName={cn(
        "min-h-12 py-3 max-md:group-data-[expanded=false]/chat-composer:placeholder:text-neutral-soft",
        DOTS_COMPOSER.text,
        DOTS_COMPOSER.placeholder,
        DOTS_COMPOSER.collapsed,
        "caret-action",
        textareaClassName
      )}
    />
  );
});

export function CareerSendButton(props: Pick<ComponentPropsWithoutRef<"button">, "disabled" | "onClick" | "onMouseDown">) {
  const t = useCareerT();
  return (
    <MuteButton
      {...props}
      variant="dark"
      aria-label={t("career.chat.career_composer_section.send_message_aria_label", "메시지 보내기")}
    >
      <ArrowUp className="size-4" />
    </MuteButton>
  );
}

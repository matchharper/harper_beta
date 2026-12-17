import { cn } from "@/lib/utils";

/**
 * Theme B's chat, as Tailwind classes for the parts the chat shares with theme A (the timeline, the bubble frame,
 * the suggested answers). The component that renders each part reads useCareerDotsSkin() and adds these; the parts
 * only theme B draws (the message menu, reactions, reply quotes) keep their classes in their own component.
 */
export const DOTS_CHAT = {
  /**
   * A message's bubble: 22px corners (--radius-message) padded 12px by 16px, so a one-line bubble stands 48px tall.
   * It leaves room beside it for the message's three buttons (3 × 32px and the 8px between), so in a narrow chat
   * they stay inside the column; a phone gives it a little more of its width. It names the anchor the buttons
   * follow, keeps room under a reaction's pill, and is ringed for a moment when a reply's quote leads to it.
   * `!` on the ring: the bubbles' own entrance animations (globals.css) sit outside Tailwind's layer.
   */
  bubble: cn(
    "relative min-h-10 max-w-[90%] px-3.5 py-2 backdrop-blur-none md:max-w-[min(85%,calc(100%-104px))]",
    // The words' own weight (--career-dots-weight-chat in career-dots.css), and their bold and headings a step above
    // it; cards and the rest of the screen keep theme B's 400 and 500.
    "font-dots-chat [--font-weight-normal:var(--career-dots-weight-chat)]",
    "[--font-weight-medium:calc(var(--career-dots-weight-chat)+100)]",
    "[--font-weight-semibold:calc(var(--career-dots-weight-chat)+200)]",
    "[--font-weight-bold:calc(var(--career-dots-weight-chat)+300)]",
    "[anchor-name:--career-dots-bubble]",
    "has-[[data-career-message-reaction]]:mb-[15px]",
    "data-[career-message-flash]:animate-dots-message-flash!",
    "motion-reduce:data-[career-message-flash]:animate-none!",
    "motion-reduce:data-[career-message-flash]:shadow-[0_0_0_4px_color-mix(in_srgb,var(--career-dots-blue)_30%,transparent)]"
  ),
  /** The person's bubble while its message's menu is open (Harper's is marked by globals.css). */
  userBubbleOpen: "md:group-has-[>[data-career-message-actions-open]]/message:bg-dots-message-user-selected",
  /** Rows of the chat sit 4px apart; a change of speaker adds the 12px the timeline gives it (mt-3). */
  rows: "gap-y-1",
  /**
   * A message's row: the group its bubbles and buttons read (`group-*-/message`), and the scope of the bubble anchor,
   * so its buttons follow its own last bubble.
   */
  messageRow: "group/message [anchor-scope:--career-dots-bubble]",
  /**
   * What a Harper message carries besides its words (a form, browser or background work it started, a document,
   * the answers it suggests, a call it proposes) hangs under its bubble, each piece at its own width and no wider
   * than the bubble may grow. The pieces' own top margins were for sitting under text in a bubble; `!` because
   * some of those margins come from rules outside Tailwind's layer.
   */
  carried: cn(
    "flex w-full min-w-0 max-w-[90%] flex-col items-start gap-2 empty:hidden md:max-w-[85%]",
    "*:mt-0! *:min-w-0 *:max-w-full"
  ),
  /**
   * A suggested answer, as muse.ai draws it: a dashed outline across the bubble, in the size of the message's own
   * words; chosen, it is filled and solid. `!` on the transition: theme A's rule for every button sits outside
   * Tailwind's layer.
   */
  choice: cn(
    "rounded-dots-card border border-dashed border-dots-border-heavy bg-transparent px-4 py-2.5 text-dots-ink",
    "!transition-[background-color] !duration-(--career-dots-fast) !ease-dots",
    "not-disabled:hover:bg-dots-fill aria-pressed:border-solid aria-pressed:bg-dots-fill"
  ),
  /** The list of suggested answers spans the bubble. */
  choices: "min-w-0 max-w-none",
  /** Emoji as emoji, opaque: a color emoji is drawn at its text colour's alpha, so a translucent ink washes it out. */
  emoji: "font-dots-emoji leading-none text-dots-ink",
} as const;

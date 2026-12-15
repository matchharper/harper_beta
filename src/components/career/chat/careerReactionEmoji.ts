/** The six reactions one tap away in a message's menu, in muse.ai's order. */
export const CAREER_QUICK_REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏"] as const;

export type CareerReactionEmojiGroupId = "faces" | "hands" | "symbols" | "things";

/** The picker behind "+": 80 common emoji, 8 to a row, grouped the way people look for them. */
export const CAREER_REACTION_EMOJI_GROUPS: ReadonlyArray<{
  id: CareerReactionEmojiGroupId;
  emoji: readonly string[];
}> = [
  {
    id: "faces",
    emoji: [
      "😀", "😄", "😁", "😆", "😅", "😂", "🤣", "😊",
      "🙂", "😉", "😍", "🥰", "😘", "😋", "😎", "🤩",
      "🥳", "🤔", "🤨", "😐", "😮", "😲", "😳", "🥺",
      "😢", "😭", "😤", "😡", "🤯", "😴", "🤗", "🫡",
    ],
  },
  {
    id: "hands",
    emoji: [
      "👍", "👎", "👏", "🙌", "🙏", "🤝", "👌", "✌️",
      "🤞", "💪", "👋", "🫶", "🤙", "☝️", "👀", "🙇",
    ],
  },
  {
    id: "symbols",
    emoji: [
      "❤️", "🧡", "💛", "💚", "💙", "💜", "🖤", "💔",
      "💯", "✅", "❌", "❗", "❓", "⭐", "✨", "🔥",
    ],
  },
  {
    id: "things",
    emoji: [
      "🎉", "🎊", "🏆", "🚀", "💡", "📌", "📎", "📝",
      "💼", "💰", "📈", "⏰", "☕", "🍀", "🌱", "🎯",
    ],
  },
];

/**
 * Harper's answer options: a raw block after a question whose choices the
 * person can send as their own reply. Web chat and email read the same block.
 */
export type CareerChoice = { label: string; value: string };

export const CAREER_CHOICE_BUTTONS_START = "[[CAREER_CHOICE_BUTTONS]]";
const CAREER_CHOICE_BUTTONS_END = "[[/CAREER_CHOICE_BUTTONS]]";
/** The start of a block that is not finished yet (still streaming, or never closed), plain or escaped. */
const START_FRAGMENT_PATTERN = /\\?\[\\?\[CAREER\\?_CHOICE\\?_BUTTONS/;
const BLOCK_PATTERN =
  /\[\[CAREER_CHOICE_BUTTONS\]\]\s*([\s\S]*?)\s*\[\[\/CAREER_CHOICE_BUTTONS\]\]/g;
/** A code fence holding nothing but one choice block: the fence is a writing slip, the block still counts. */
const FENCED_BLOCK_PATTERN =
  /^[ \t]{0,3}(`{3,}|~{3,})[^\n]*\n\s*(\[\[CAREER_CHOICE_BUTTONS\]\][\s\S]*?\[\[\/CAREER_CHOICE_BUTTONS\]\])\s*\n[ \t]{0,3}\1[ \t]*$/gm;
/** A block written with Markdown escapes (`\[\[CAREER\_CHOICE\_BUTTONS]]`, #148): the escapes are a writing slip too. */
const ESCAPED_BLOCK_PATTERN =
  /\\?\[\\?\[CAREER\\?_CHOICE\\?_BUTTONS\\?\]\\?\]([\s\S]*?)\\?\[\\?\[\\?\/CAREER\\?_CHOICE\\?_BUTTONS\\?\]\\?\]/g;
/** The opening marker, plain or escaped. */
const START_PATTERN = /\\?\[\\?\[CAREER\\?_CHOICE\\?_BUTTONS\\?\]\\?\]/;
const MAX_CHOICES = 3;
const MIN_CHOICES = 2;

/** Drops Markdown escapes (`\[`, `\_`) and keeps JSON's own (`\"`, `\\`, `\n`, `\uXXXX`). */
function withoutMarkdownEscapes(payload: string) {
  return payload.replace(/\\([\s\S])/g, (escape, char: string) =>
    '"\\/bfnrtu'.includes(char) ? escape : char
  );
}

/** Rewrites escaped blocks to the plain form; plain blocks stay byte for byte. */
function withPlainBlockMarkers(content: string) {
  return content.replace(ESCAPED_BLOCK_PATTERN, (block, payload: string) =>
    block.startsWith(CAREER_CHOICE_BUTTONS_START) && block.endsWith(CAREER_CHOICE_BUTTONS_END)
      ? block
      : `${CAREER_CHOICE_BUTTONS_START}${withoutMarkdownEscapes(payload)}${CAREER_CHOICE_BUTTONS_END}`
  );
}

/** Whether a message holds a choice block, plain or written with Markdown escapes. */
export function hasCareerChoiceBlock(content: string) {
  return START_PATTERN.test(content);
}

function readChoice(value: unknown): CareerChoice | null {
  if (typeof value === "string") {
    const label = value.trim();
    return label ? { label, value: label } : null;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const label = typeof record.label === "string" ? record.label.trim() : "";
  const choiceValue =
    typeof record.value === "string" ? record.value.trim() : label;
  return label && choiceValue ? { label, value: choiceValue } : null;
}

/** One block's distinct choices, at most three; malformed metadata yields none. */
function readBlock(payload: string): CareerChoice[] {
  try {
    const parsed = JSON.parse(payload.trim()) as unknown;
    const raw = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === "object"
        ? (parsed as Record<string, unknown>).choices
        : null;
    if (!Array.isArray(raw)) return [];
    const choices: CareerChoice[] = [];
    for (const item of raw) {
      const choice = readChoice(item);
      if (!choice || choices.some((known) => known.value === choice.value)) continue;
      choices.push(choice);
      if (choices.length === MAX_CHOICES) break;
    }
    return choices;
  } catch {
    // Malformed UI metadata is hidden instead of shown as raw markers.
    return [];
  }
}

function withoutIncompleteBlock(content: string) {
  const incomplete = content.search(START_FRAGMENT_PATTERN);
  return incomplete === -1 ? content : content.slice(0, incomplete);
}

/**
 * Every complete block in order, each with its own choices (fewer than two means it shows nothing).
 * `marker(index)` replaces block `index`, so a channel can place each set where Harper wrote it.
 */
export function extractCareerChoiceBlocks(
  content: string,
  marker: (index: number) => string = () => ""
) {
  const blocks: CareerChoice[][] = [];
  const replaced = withPlainBlockMarkers(content)
    .replace(FENCED_BLOCK_PATTERN, "$2")
    .replace(BLOCK_PATTERN, (_match, payload: string) => {
      const index = blocks.length;
      blocks.push(readBlock(payload));
      return marker(index);
    });
  return {
    content: withoutIncompleteBlock(replaced).trim(),
    blocks: blocks.map((choices) => (choices.length >= MIN_CHOICES ? choices : [])),
  };
}

/** Chat shows one set of choices under the message: the first three distinct ones across its blocks. */
export function extractCareerChoiceButtons(content: string) {
  const { content: stripped, blocks } = extractCareerChoiceBlocks(content);
  const choices: CareerChoice[] = [];
  for (const choice of blocks.flat()) {
    if (choices.length === MAX_CHOICES) break;
    if (!choices.some((known) => known.value === choice.value)) choices.push(choice);
  }
  return { content: stripped, choices: choices.length >= MIN_CHOICES ? choices : [] };
}

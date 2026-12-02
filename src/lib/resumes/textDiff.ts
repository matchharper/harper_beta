/**
 * Marks the words one recorded resume change replaced (`change_log` set of one text, read by the changes screen). The
 * change itself is what Harper recorded; this only shows, inside it, which words are new.
 */

export type ResumeTextToken = { text: string; kind: "same" | "removed" | "added" };

/** Words, spaces and punctuation as separate tokens, so "운영(초당" compares as "운영", "(", "초당". */
const splitWords = (text: string) => text.split(/(\s+|[()[\],.·:;/])/).filter(Boolean);
const blank = (token: ResumeTextToken) => !token.text.trim();

function lcsTable<T>(a: T[], b: T[], same: (x: T, y: T) => boolean) {
  const table = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      table[i][j] = same(a[i], b[j]) ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
  return table;
}

/**
 * Word-level diff (longest common subsequence; Korean splits by 어절). Removed words come before the words that
 * replace them, and a space between two changed words joins them, so one edit reads as one red and one green run.
 */
export function resumeWordDiff(before: string, after: string): ResumeTextToken[] {
  const a = splitWords(before);
  const b = splitWords(after);
  const table = lcsTable(a, b, (x, y) => x === y);
  const raw: ResumeTextToken[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { raw.push({ text: a[i], kind: "same" }); i++; j++; }
    else if (i < a.length && (j >= b.length || table[i + 1][j] >= table[i][j + 1])) { raw.push({ text: a[i], kind: "removed" }); i++; }
    else { raw.push({ text: b[j], kind: "added" }); j++; }
  }
  const tokens = raw.map((token, index) => {
    if (token.kind !== "same" || !blank(token)) return token;
    const previous = raw.slice(0, index).reverse().find(other => !blank(other));
    const next = raw.slice(index + 1).find(other => !blank(other));
    return previous && next && previous.kind === next.kind && previous.kind !== "same" ? { ...token, kind: previous.kind } : token;
  });
  return tokens.reduce<ResumeTextToken[]>((runs, token) => {
    const last = runs[runs.length - 1];
    if (last && last.kind === token.kind) last.text += token.text;
    else runs.push({ ...token });
    return runs;
  }, []);
}

/** Share of the original's words still there: from about half, one marked line reads better than the old and the new apart. */
export function keptShare(before: string, after: string) {
  const words = (text: string) => new Set(splitWords(text.toLowerCase()).filter(word => word.trim() && !/^[()[\],.·:;/]$/.test(word)));
  const a = words(before);
  const b = words(after);
  if (!a.size) return 0;
  let kept = 0;
  for (const word of a) if (b.has(word)) kept++;
  return kept / a.size;
}

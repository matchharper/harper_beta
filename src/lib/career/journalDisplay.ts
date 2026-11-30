/**
 * A journal entry as the person reads it in their work list. Entries point to the messages
 * they came from (`message:<id>`, harness 4.6) so a later Harper can open the original; the
 * person has no use for those ids, so the screen leaves them out. The stored entry and what
 * Harper reads stay unchanged.
 */
const MESSAGE_REF = /^message:[A-Za-z0-9_-]+$/;

export function journalDisplayText(content: string) {
  return content
    .replace(/[ \t]*\(([^()\n]*)\)/g, (match, inner: string) => {
      const parts = inner.split(",").map((part) => part.trim());
      if (!parts.some((part) => MESSAGE_REF.test(part))) return match;
      const rest = parts.filter((part) => part && !MESSAGE_REF.test(part));
      if (!rest.length) return "";
      const leading = /^[ \t]*/.exec(match)?.[0] ?? "";
      return `${leading}(${rest.join(", ")})`;
    })
    .replace(/[ \t]*\bmessage:[A-Za-z0-9_-]+/g, "")
    .trim();
}

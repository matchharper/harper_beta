export type CareerDocumentLink = { id: string; title: string };

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const DOCUMENT_LINK = new RegExp(
  `^\\s*\\[((?:\\\\.|[^\\\\])+)\\]\\(documentId:(${UUID})\\)\\s*$`,
  "i"
);

// Markdown labels may contain balanced, unescaped brackets (e.g. a role's
// company prefix). Do not merge separate links or malformed labels into a card.
function balancedLabel(label: string) {
  let depth = 0;
  for (let index = 0; index < label.length; index++) {
    if (label[index] === "\\") index++;
    else if (label[index] === "[") depth++;
    else if (label[index] === "]" && --depth < 0) return false;
  }
  return depth === 0;
}

export function formatCareerDocumentLink(document: CareerDocumentLink) {
  const title = document.title
    .replace(/[\r\n]+/g, " ")
    .replace(/[\\[\]]/g, "\\$&");
  return `[${title}](documentId:${document.id})`;
}

/** Parse only the explicit UI link contract; never interpret report wording. */
export function extractCareerDocumentLinks(content: string) {
  const documents: CareerDocumentLink[] = [];
  const seen = new Set<string>();
  let fence: { character: string; length: number } | null = null;
  const lines = content.split(/\r?\n/).filter((line) => {
    const fenceMatch = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const token = fenceMatch[1];
      if (!fence) fence = { character: token[0], length: token.length };
      else if (token[0] === fence.character && token.length >= fence.length)
        fence = null;
      return true;
    }
    if (fence || /^(?: {4}|\t)/.test(line)) return true;
    const match = DOCUMENT_LINK.exec(line);
    if (!match || !balancedLabel(match[1])) return true;
    const id = match[2].toLowerCase();
    if (!seen.has(id)) {
      seen.add(id);
      documents.push({ id, title: match[1].replace(/\\([\\[\]])/g, "$1") });
    }
    return false;
  });
  return { content: lines.join("\n").trim(), documents };
}

const INLINE_DOCUMENT_LINK = new RegExp(`^documentId:(${UUID})$`, "i");

/** A document named inside a sentence ([title](documentId:<id>)) links to it; on a line of its own it is a card. */
export function documentIdFromLink(value: unknown) {
  return INLINE_DOCUMENT_LINK.exec(String(value ?? "").trim())?.[1].toLowerCase() ?? "";
}

/** Documents and call notes open in the documents workspace. */
export function getCareerDocumentHref(documentId: string) {
  return `/career/documents?documentId=${encodeURIComponent(documentId)}`;
}

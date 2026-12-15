import { useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import RichText from "@/components/ui/rich-text";
import type { DocumentFlash } from "./ResumeOutline";
import { writtenTextBlocks } from "./resumeDiff";

type Block = { source: string; start: number };

/** The document's top-level blocks as written, with where each starts; link definitions are kept apart. */
function splitBlocks(markdown: string) {
  const tree = unified().use(remarkParse).use(remarkGfm).parse(markdown);
  const blocks: Block[] = [];
  const definitions: string[] = [];
  for (const node of tree.children) {
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (start === undefined || end === undefined) continue;
    const source = markdown.slice(start, end);
    if (node.type === "definition") definitions.push(source);
    else blocks.push({ source, start });
  }
  return { blocks, definitions: definitions.join("\n") };
}

/**
 * A document Harper wrote, edited where it is read. Each block shows as the reader sees it; pressing one opens its
 * Markdown to type in, and what is typed saves as the person goes (`onEdit`, one session per opened block). Leaving
 * the block ends the session (`onEditEnd`). Blocks Harper rewrites while the page is open light up once.
 */
export function EditableMarkdown({
  content,
  referenceLinks,
  flashPhase,
  ownChange,
  onEdit,
  onEditEnd,
}: {
  content: string;
  referenceLinks: boolean;
  flashPhase: DocumentFlash["phase"] | null;
  /** The newest content is this page's own save: nothing to light up. */
  ownChange: boolean;
  onEdit: (session: string, base: string, text: string, near: number) => void;
  onEditEnd: (session: string) => void;
}) {
  const { blocks, definitions } = useMemo(() => splitBlocks(content), [content]);
  const [open, setOpen] = useState<{ index: number; session: string; base: string; near: number; text: string } | null>(
    null
  );
  const sessions = useRef(0);
  const input = useRef<HTMLTextAreaElement>(null);

  // Which blocks are new since the last content shown, for the highlight.
  const [seen, setSeen] = useState(() => ({
    content,
    texts: blocks.map((block) => block.source),
    lit: new Set<number>() as ReadonlySet<number>,
  }));
  if (seen.content !== content) {
    const texts = blocks.map((block) => block.source);
    setSeen({
      content,
      texts,
      lit: flashPhase && !ownChange ? new Set(writtenTextBlocks(seen.texts, texts)) : new Set(),
    });
  }
  const lit = seen.lit;

  useLayoutEffect(() => {
    const node = input.current;
    if (!node) return;
    node.style.height = "auto";
    node.style.height = `${node.scrollHeight}px`;
  }, [open?.text, open?.index]);

  const start = (index: number, event: MouseEvent<HTMLDivElement>) => {
    // A link in the block still opens; selecting text to copy does not start an edit.
    if ((event.target as HTMLElement).closest("a")) return;
    if (window.getSelection()?.toString()) return;
    const block = blocks[index];
    sessions.current += 1;
    setOpen({ index, session: `block-${sessions.current}`, base: block.source, near: block.start, text: block.source });
  };
  const end = () => {
    if (!open) return;
    onEditEnd(open.session);
    setOpen(null);
  };

  return (
    <div className="career-dots-doc-markdown" data-editing="">
      {blocks.map((block, index) =>
        open?.index === index ? (
          <textarea
            key={`edit:${open.session}`}
            ref={input}
            autoFocus
            className="career-dots-doc-block-input"
            value={open.text}
            spellCheck={false}
            onChange={(event) => {
              const text = event.target.value;
              setOpen({ ...open, text });
              onEdit(open.session, open.base, text, open.near);
            }}
            onBlur={end}
            onKeyDown={(event) => {
              if (event.key === "Escape" || (event.key === "Enter" && (event.metaKey || event.ctrlKey))) {
                event.preventDefault();
                event.currentTarget.blur();
              }
            }}
          />
        ) : (
          <div
            key={`${index}:${block.start}`}
            className="career-dots-doc-block"
            data-flash={lit.has(index) && flashPhase ? flashPhase : undefined}
            onClick={(event) => start(index, event)}
          >
            <RichText
              variant="career"
              content={definitions ? `${block.source}\n\n${definitions}` : block.source}
              referenceLinks={referenceLinks}
            />
          </div>
        )
      )}
    </div>
  );
}

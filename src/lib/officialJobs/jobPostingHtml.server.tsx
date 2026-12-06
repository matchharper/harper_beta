import type { ComponentProps, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import rehypeSanitize from "rehype-sanitize";
import remarkGfm from "remark-gfm";
import { normalizeOfficialJobMarkdown } from "@/lib/officialJobs/markdown";

// JobPosting.description in HTML (jobPosting.ts). Google requires HTML with at least paragraph breaks and reads
// <p>, <ul> and <li>. The posting's markdown is parsed the way the page renders it (OfficialJobMarkdown: GFM,
// sanitized), then kept to paragraphs, lists and emphasis: headings become bold paragraphs, links keep their text.

type Components = NonNullable<ComponentProps<typeof ReactMarkdown>["components"]>;

const heading = ({ children }: { children?: ReactNode }) => (
  <p>
    <strong>{children}</strong>
  </p>
);

const components: Components = {
  h1: heading,
  h2: heading,
  h3: heading,
  h4: heading,
  h5: heading,
  h6: heading,
  a: ({ children }) => <>{children}</>,
};

const ALLOWED_ELEMENTS = ["p", "ul", "ol", "li", "br", "strong", "em", "h1", "h2", "h3", "h4", "h5", "h6", "a"];

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** The posting's summary as the first paragraph, then its markdown body, as HTML. */
export function buildOfficialJobPostingDescriptionHtml(args: {
  roleDescriptionMarkdown: string | null | undefined;
  summary: string;
}) {
  const summary = args.summary.trim();
  const markdown = normalizeOfficialJobMarkdown(args.roleDescriptionMarkdown);
  const body = markdown
    ? renderToStaticMarkup(
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          rehypePlugins={[rehypeSanitize]}
          allowedElements={ALLOWED_ELEMENTS}
          unwrapDisallowed
          components={components}
        >
          {markdown}
        </ReactMarkdown>
      )
    : "";
  return [summary ? `<p>${escapeHtml(summary)}</p>` : "", body].filter(Boolean).join("");
}

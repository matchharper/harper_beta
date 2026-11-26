import { HARPER_TOOL_DESCRIPTIONS as D } from "@/lib/llm/toolDescriptions";
import type { HarperToolDefinition } from "./registry";
import { ALL_CHANNELS, HarperToolInputError, combine, int, legacy, list, oneOf, params, rolesForPostingUrl, str, strings, text, type Row } from "./shared";

/**
 * Pages are cited by URL (upsert_company resolves a URL read in this run), so the numeric source reference
 * today's results print under each page is left out: 325 shown, none used (2026-11-26).
 */
const SOURCE_REFERENCE_LINE = /^Public source reference: kind=web_resource; id=[^\n]*\n?/gm;
export function withoutSourceReferences(result: Row): Row {
  return typeof result.modelOutput === "string"
    ? { ...result, modelOutput: result.modelOutput.replace(SOURCE_REFERENCE_LINE, "") }
    : result;
}

/** web_search → today's web_search (Exa). The matching a receipt joins is the one this request works on. */
export function webSearchInput(input: Record<string, unknown>) {
  const query = text(input.query);
  if (!query) throw new HarperToolInputError("query is needed.");
  return {
    query,
    structured_text: text(input.structured_text),
    maxResults: typeof input.limit === "number" ? input.limit : undefined,
    startPublishedDate: text(input.since),
    endPublishedDate: text(input.until),
    includeDomains: strings(input.domains).length ? strings(input.domains) : undefined,
    category: text(input.category),
  };
}

/** open_url → today's open_url. A page saved recently is reused; a posting's current state is the index's to know, not a live re-read's (AGENTS.md 2026-11-24). */
export function openUrlInput(input: Record<string, unknown>) {
  const urls = strings(input.url);
  if (!urls.length) throw new HarperToolInputError("url is needed.");
  return {
    url: Array.isArray(input.url) ? urls : urls[0],
    offset: typeof input.offset === "number" ? input.offset : undefined,
    find: text(input.find),
  };
}

export const WEB_TOOLS: HarperToolDefinition[] = [
  {
    name: "web_search",
    description: D.web_search,
    parameters: params({
      query: str(),
      structured_text: str(),
      limit: int(),
      since: str("ISO date; not with category company or people."),
      until: str("ISO date; not with category company or people."),
      domains: list(),
      category: oneOf(["company", "people", "news", "publication", "personal site", "financial report"],
        "company and people search profile indexes by meaning, without dates."),
    }, ["query"]),
    channels: ALL_CHANNELS,
    legacy: ["web_search"],
    // Search results are short snippets; a page read (open_url) or mail marks the run as having read outside text.
    execute: async (input, context) => withoutSourceReferences(await legacy("web_search", webSearchInput(input), context)),
  },
  {
    name: "open_url",
    description: D.open_url,
    parameters: params({
      url: { anyOf: [{ type: "string" }, list()], description: "One URL or several." },
      offset: int(),
      find: str(),
    }, ["url"]),
    channels: ALL_CHANNELS,
    legacy: ["open_url"],
    execute: async (input, context) => {
      const parsed = openUrlInput(input);
      const urls = Array.isArray(parsed.url) ? parsed.url : [parsed.url];
      // A posting Harper already holds is answered from Harper's copy: its index keeps only open postings,
      // so fetching the page again adds time and nothing the decision needs (AGENTS.md 2026-11-24).
      const saved = parsed.offset === undefined && !parsed.find
        ? await Promise.all(urls.map(async url => ({ url, roles: await rolesForPostingUrl(context, url).catch(() => [] as string[]) })))
        : urls.map(url => ({ url, roles: [] as string[] }));
      const held = saved.filter(entry => entry.roles.length);
      const fetch = saved.filter(entry => !entry.roles.length).map(entry => entry.url);
      // Facts written to the person's files after reading a page carry that source (README 6.2).
      for (const url of fetch) context.workspace?.markExternalRead({ type: "web", originId: url.slice(0, 500) });
      const parts: Array<{ label: string; result: Row }> = [];
      if (held.length) parts.push({ label: `Postings Harper holds, answered from its copy; Harper checks them against their sources and drops closed ones (${held.map(entry => entry.url).join(", ")})`,
        result: await legacy("get_role_context", { roleIds: [...new Set(held.flatMap(entry => entry.roles))], jd: "full" }, context) });
      if (fetch.length) parts.push({ label: "Pages", result: withoutSourceReferences(await legacy("open_url", { ...parsed, url: Array.isArray(parsed.url) ? fetch : fetch[0] }, context)) });
      return !held.length ? parts[0].result : combine(parts);
    },
  },
];

import { NextRequest, NextResponse } from "next/server";
import { getRequestUser } from "@/lib/supabaseServer";
import { getExaClient } from "@/lib/tools/exaClient";

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" };
const MAX_RESULTS = 10;
// LinkedIn's grey placeholder avatar: shown as initials instead.
const PLACEHOLDER_IMAGE_HOST = "static.licdn.com";

export type LinkedinSearchResult = {
  url: string;
  name: string;
  image: string | null;
  snippet: string;
};

type ExaPersonResult = { url?: string; title?: string | null; image?: string | null; text?: string | null };

const profileUrl = (value: string | undefined) => {
  try {
    const url = new URL(String(value ?? ""));
    const slug = url.pathname.match(/^\/in\/([^/?#]+)/)?.[1];
    if (!/(^|\.)linkedin\.com$/.test(url.hostname) || !slug) return null;
    return `https://www.linkedin.com/in/${slug}`;
  } catch {
    return null;
  }
};

// Exa's people text starts "# Name", then the headline, then the location.
const snippetOf = (text: string | null | undefined) =>
  String(text ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"))
    .slice(0, 2)
    .map((line) => line.replace(/\s*\((US|KR|[A-Z]{2})\)$/, ""))
    .join(" · ");

/**
 * 링크드인 프로필 찾기 on /career/join: one Exa people search for "{name}, {what they typed}, site:linkedin.com/in",
 * up to ten profiles with photo, name and a one-line snippet. The person picks theirs; the URL fills the LinkedIn field.
 */
export async function POST(req: NextRequest) {
  const user = await getRequestUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { name?: unknown; query?: unknown };
  const name = String(body.name ?? "").trim().slice(0, 80);
  const query = String(body.query ?? "").trim().slice(0, 160);
  if (!name || !query) return NextResponse.json({ error: "Name and query are required" }, { status: 400 });

  try {
    const response = (await getExaClient().search(`${name}, ${query}, site:linkedin.com/in`, {
      type: "fast",
      category: "people",
      numResults: MAX_RESULTS,
      contents: { text: { maxCharacters: 240 } },
    } as Parameters<ReturnType<typeof getExaClient>["search"]>[1])) as {
      results?: ExaPersonResult[];
      costDollars?: { total?: number };
    };
    const seen = new Set<string>();
    const results: LinkedinSearchResult[] = [];
    for (const item of response.results ?? []) {
      const url = profileUrl(item.url);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      const image = item.image && !item.image.includes(PLACEHOLDER_IMAGE_HOST) ? item.image : null;
      results.push({ url, name: String(item.title ?? "").trim() || url, image, snippet: snippetOf(item.text) });
    }
    console.info("[talent/linkedin-search]", { userId: user.id, results: results.length, cost: response.costDollars?.total });
    return NextResponse.json({ results }, { headers: NO_STORE });
  } catch (error) {
    console.error("[talent/linkedin-search] failed", error instanceof Error ? error.message : String(error));
    return NextResponse.json({ error: "Search failed" }, { status: 502 });
  }
}

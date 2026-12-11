import "server-only";

import { FRESH_POST_MAX_USD, freshPostCost, freshPostSearchUrl, readFreshPostPaging } from "@/lib/gtmPlays/agent/freshPosts";
import { VENDOR_MAX_USD, VENDOR_TOOLS, readVendorAnswer, type VendorAsk } from "@/lib/gtmPlays/agent/vendorEmail";
import { TREG_CALL_URL, TREG_TIMEOUT_MS, vendorToken } from "@/lib/gtmPlays/agent/vendorEmail.server";
import { gtmStructuredCall } from "@/lib/gtmPlays/llm.server";
import {
  POST_READ_INSTRUCTIONS, POST_READ_SCHEMA, isPersonProfile, postReadInput, readFoundPosts, type FoundPost, type PostReading,
} from "./posts";
import { getPost, insertNewPosts, updatePost } from "./store.server";
import type { NetworkPost } from "./types";

/**
 * 연락할 곳 찾기: treg로 LinkedIn 글을 검색해 처음 보는 글만 저장하고, 글마다 모델이 읽어 사람을 찾는 글인지와
 * 어떤 일인지를 붙인다. 목록에는 사람을 찾는 글만 보인다. 글쓴이의 메일은 글에 적혀 있으면 그것을 쓰고, 없으면
 * /ops에서 누를 때만 treg로 찾는다(한 번에 최대 $0.17).
 */

const SEARCH_TIMEOUT_MS = 60_000;
const READ_WIDTH = 8;

export class NetworkPostsError extends Error {}

function token(): string {
  const value = vendorToken();
  if (!value) throw new NetworkPostsError("treg 키(TREG_API_KEY)가 없어요.");
  return value;
}

async function pool<T>(items: readonly T[], width: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, async () => {
    while (next < items.length) await work(items[next++]);
  }));
}

/** 글 하나를 읽어 구분을 붙인다. 실패한 글은 구분 없이 남고(목록에 보이지 않는다) 다음 검색 때 다시 읽지 않는다. */
async function readPost(post: NetworkPost): Promise<boolean | null> {
  try {
    const reading = await gtmStructuredCall<PostReading>({
      label: "network/posts:read", schemaName: "network_post", schema: POST_READ_SCHEMA, system: POST_READ_INSTRUCTIONS,
      user: postReadInput(post), signal: AbortSignal.timeout(60_000),
    });
    await updatePost(post.id, {
      seeks_people: reading.seeks_people === true, category: reading.category, poster: reading.poster,
      organization: reading.organization.trim() || null, roles: reading.roles.trim() || null, location: reading.location.trim() || null,
      korea: reading.korea === true, summary: reading.summary.trim() || null,
    });
    return reading.seeks_people === true;
  } catch (error) {
    console.error("[network/posts] read failed", post.url, error instanceof Error ? error.message : String(error));
    return null;
  }
}

export type PostSearchResult = { found: number; added: number; seeking: number; unread: number; costUsd: number; pages: number };

/** 검색어 하나로 최근 글을 찾는다. 쪽마다 treg 한 번(약 $0.002~0.004)이고, 처음 보는 글만 읽는다. */
export async function searchPosts(args: { query: string; days: number; pages: number }): Promise<PostSearchResult> {
  const query = args.query.replace(/\s+/g, " ").trim();
  if (!query) throw new NetworkPostsError("검색어를 적어 주세요.");
  const key = token();
  const result: PostSearchResult = { found: 0, added: 0, seeking: 0, unread: 0, costUsd: 0, pages: 0 };
  let pageToken: string | null = null;
  for (let page = 1; page <= args.pages; page += 1) {
    const response = await fetch(freshPostSearchUrl(TREG_CALL_URL, query, args.days, page, pageToken), {
      headers: { "X-Treg-Token": key, "X-Treg-Route-Max-Cost": String(FRESH_POST_MAX_USD) },
      signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
    });
    const text = await response.text();
    if (!response.ok) throw new NetworkPostsError(`treg가 검색을 받지 않았어요 (${response.status}) · ${text.slice(0, 200)}`);
    result.costUsd += freshPostCost(response.headers.get("x-treg-cost-micro"));
    result.pages = page;
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new NetworkPostsError("treg의 답을 읽지 못했어요.");
    }
    const found: FoundPost[] = readFoundPosts(body);
    result.found += found.length;
    const added = await insertNewPosts(found.map((post) => ({ ...post, searchQuery: query })));
    result.added += added.length;
    await pool(added, READ_WIDTH, async (post) => {
      const seeking = await readPost(post);
      if (seeking === null) result.unread += 1;
      else if (seeking) result.seeking += 1;
    });
    const paging = readFreshPostPaging(body);
    pageToken = paging.token;
    if (!found.length || !pageToken || (paging.totalPages !== null && page >= paging.totalPages)) break;
  }
  return result;
}

type LookupAsk = { ask: VendorAsk; email: string | null; verdict: string | null; costUsd: number; status: number };

async function askEmail(ask: VendorAsk, linkedinUrl: string, postId: string): Promise<LookupAsk> {
  const response = await fetch(`${TREG_CALL_URL}${VENDOR_TOOLS[ask]}`, {
    method: "POST",
    headers: {
      "content-type": "application/json", "X-Treg-Token": token(), "X-Treg-Route-Verify": "true",
      "X-Treg-Route-Max-Cost": String(VENDOR_MAX_USD[ask]),
      // 같은 글에 다시 물어도 24시간 동안은 treg가 저장한 답을 돈 받지 않고 준다.
      "Idempotency-Key": `harper-network-post-${postId}-${ask}`,
    },
    body: JSON.stringify({ linkedin_url: linkedinUrl }),
    signal: AbortSignal.timeout(TREG_TIMEOUT_MS),
  });
  const text = await response.text().catch(() => "");
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {
    // JSON이 아니면 주소가 없는 답이다.
  }
  const answer = readVendorAnswer(response.status, body, {
    costMicro: response.headers.get("x-treg-cost-micro"), originalCostMicro: response.headers.get("x-treg-original-cost-micro"),
    replayed: response.headers.get("x-treg-idempotent-replay") === "true", servedBy: response.headers.get("x-treg-served-by"),
  });
  return { ask, email: answer.email, verdict: answer.verdict, costUsd: answer.costUsd, status: response.status };
}

/**
 * 글쓴이(사람)의 메일을 treg로 찾는다: 회사 메일 먼저, 없으면 개인 메일. 찾은 주소는 글의 주소 목록에 더한다.
 * 회사 페이지가 올린 글은 찾을 사람이 없어 받지 않는다.
 */
export async function findPostEmail(postId: string): Promise<{ post: NetworkPost; email: string | null; costUsd: number }> {
  const post = await getPost(postId);
  if (!post) throw new NetworkPostsError("글을 찾지 못했어요.");
  if (!isPersonProfile(post.authorUrl)) throw new NetworkPostsError("회사 페이지가 올린 글이라 찾을 사람이 없어요. 주소를 직접 적어 주세요.");
  const asks: LookupAsk[] = [];
  for (const ask of ["work", "personal"] as const) {
    const answer = await askEmail(ask, post.authorUrl, post.id);
    asks.push(answer);
    if (answer.email) break;
  }
  const email = asks.find((ask) => ask.email)?.email ?? null;
  const emails = email && !post.emails.includes(email) ? [...post.emails, email] : post.emails;
  await updatePost(post.id, { emails, email_lookup: { at: new Date().toISOString(), asks } });
  return { post: { ...post, emails }, email, costUsd: asks.reduce((sum, ask) => sum + ask.costUsd, 0) };
}

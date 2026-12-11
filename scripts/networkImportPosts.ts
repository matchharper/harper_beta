/**
 * 2026-12-09에 모아 읽어 둔 LinkedIn 글(outputs/linkedin-people-posts-2026-12-09/posts.json) 가운데 사람을 찾는 글을
 * /ops GTM 'Part-time 테스트' 탭의 '보낼 곳'(network_posts)에 넣는다. 구분·요약은 그때 모델이 읽은 값을 그대로 쓴다
 * (기준이 같다: src/lib/network/outreach/posts.ts). 이미 있는 글(글 주소가 같음)은 건드리지 않는다.
 *
 *   NODE_ENV=development NODE_PATH=./node_modules/next/dist/compiled NODE_OPTIONS=--conditions=react-server \
 *     npx tsx --env-file=.env.local --tsconfig scripts/tsconfig.json scripts/networkImportPosts.ts <posts.json> [--write]
 *
 * --write가 없으면 넣을 글 수만 센다. --write는 .env.local이 가리키는 DB(운영)에 쓴다.
 */
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { emailsInText } from "@/lib/network/outreach/posts";
import { POST_CATEGORIES, POST_POSTERS } from "@/lib/network/outreach/types";

type Collected = Record<string, unknown>;

const str = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const text = (value: unknown) => str(value) || null;
const yes = (value: unknown) => value === true || value === "True";
const cleanUrl = (value: unknown) => str(value).split(/[?#]/)[0].replace(/\/+$/, "");

function row(post: Collected) {
  const url = cleanUrl(post.url);
  const content = str(post.text);
  if (!/^https:\/\/([a-z]+\.)?linkedin\.com\//i.test(url) || !content) return null;
  const category = (POST_CATEGORIES as readonly string[]).includes(str(post.category)) ? str(post.category) : "기타";
  const poster = (POST_POSTERS as readonly string[]).includes(str(post.poster)) ? str(post.poster) : "기타";
  const posted = str(post.postedAt) && !Number.isNaN(Date.parse(str(post.postedAt))) ? new Date(str(post.postedAt)).toISOString() : null;
  return {
    url, content, author_name: text(post.author), author_headline: text(post.headline), author_url: text(cleanUrl(post.authorUrl)),
    posted_at: posted, search_query: text(post.query), seeks_people: true, category, poster, organization: text(post.organization),
    roles: text(post.roles), location: text(post.location), korea: yes(post.korea), summary: text(post.summary),
    emails: emailsInText(content),
  };
}

async function main() {
  const [file, flag] = process.argv.slice(2);
  if (!file) throw new Error("posts.json 경로를 적어 주세요.");
  const collected = JSON.parse(readFileSync(file, "utf8")) as Collected[];
  const rows = new Map<string, NonNullable<ReturnType<typeof row>>>();
  for (const post of collected) {
    if (!yes(post.seeks_people)) continue;
    const made = row(post);
    if (made && !rows.has(made.url)) rows.set(made.url, made);
  }
  const list = [...rows.values()];
  const count = (pick: (item: (typeof list)[number]) => boolean) => list.filter(pick).length;
  console.log({
    collected: collected.length, toInsert: list.length, korea: count((item) => item.korea), withEmail: count((item) => item.emails.length > 0),
    byCategory: Object.fromEntries(POST_CATEGORIES.map((category) => [category, count((item) => item.category === category)])),
  });
  if (flag !== "--write") return console.log("세기만 했어요. 넣으려면 --write를 붙여 주세요.");

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("NEXT_PUBLIC_SUPABASE_URL · SUPABASE_SERVICE_ROLE_KEY가 필요해요.");
  const db = createClient(url, key, { auth: { persistSession: false } });
  let added = 0;
  for (let at = 0; at < list.length; at += 500) {
    const { data, error } = await db.from("network_posts").upsert(list.slice(at, at + 500), { onConflict: "url", ignoreDuplicates: true }).select("id");
    if (error) throw new Error(error.message);
    added += data?.length ?? 0;
  }
  console.log({ added, alreadyThere: list.length - added });
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

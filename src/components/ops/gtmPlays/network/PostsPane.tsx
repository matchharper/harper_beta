import { useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { cx } from "@/components/ops/theme";
import type { PostRow } from "@/lib/network/outreach/ops.server";
import type { PostSearchResult } from "@/lib/network/outreach/posts.server";
import { POST_CATEGORIES, POST_POSTERS } from "@/lib/network/outreach/types";
import { gtmCall } from "../api";
import { Button, ErrorNotice, Select, TextInput } from "../ui";
import { PostDetail } from "./PostDetail";
import { NETWORK_KEY, Split, errorText, rowClass, tableBody, tableHead, timeCell, when } from "./shared";

type Filter = { category: string; poster: string; korea: boolean; hasEmail: boolean; q: string };
const PAGE = 100;

/** 연락할 곳: 사람을 찾는 LinkedIn 글. 위에서 새로 검색하고, 기준으로 걸러 보고, 줄을 누르면 오른쪽에서 메일을 쓴다. */
export function PostsPane({ writes, onOpenThread }: { writes: boolean; onOpenThread: (threadId: string) => void }) {
  const client = useQueryClient();
  const [filter, setFilter] = useState<Filter>({ category: "", poster: "", korea: false, hasEmail: false, q: "" });
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [days, setDays] = useState(7);
  const change = (patch: Partial<Filter>) => { setFilter({ ...filter, ...patch }); setPage(0); };

  const list = useQuery({
    queryKey: [NETWORK_KEY, "posts", filter, page],
    queryFn: () => gtmCall<{ posts: PostRow[]; total: number }>("network.posts", {
      category: filter.category || null, poster: filter.poster || null, korea: filter.korea ? true : null,
      hasEmail: filter.hasEmail ? true : null, q: filter.q.trim() || null, limit: PAGE, offset: page * PAGE,
    }),
    placeholderData: keepPreviousData,
  });
  const search = useMutation({
    mutationFn: () => gtmCall<PostSearchResult>("network.search", { query, days, pages: 1 }),
    onSuccess: () => client.invalidateQueries({ queryKey: [NETWORK_KEY, "posts"] }),
  });
  const posts = list.data?.posts ?? [];
  const total = list.data?.total ?? 0;

  return (
    <Split
      list={(
        <div>
          <form
            className="mb-3 flex flex-wrap items-center gap-2"
            onSubmit={(event) => { event.preventDefault(); if (query.trim()) search.mutate(); }}
          >
            <div className="w-72"><TextInput aria-label="LinkedIn 검색어" placeholder="LinkedIn 검색어" value={query} onChange={(event) => setQuery(event.target.value)} /></div>
            <div className="w-28"><Select aria-label="기간" value={days} onChange={(event) => setDays(Number(event.target.value))}>
              <option value={1}>24시간</option>
              <option value={7}>1주</option>
              <option value={30}>1개월</option>
            </Select></div>
            <Button type="submit" loading={search.isPending} disabled={!writes || !query.trim()}>검색</Button>
            {search.data ? (
              <span className="text-[12px] tabular-nums">
                새 글 {search.data.added} · 사람 찾는 글 {search.data.seeking} · ${search.data.costUsd.toFixed(3)}
              </span>
            ) : null}
          </form>
          <ErrorNotice message={errorText(search.error) ?? errorText(list.error)} />
          <div className="mb-2 mt-3 flex flex-wrap items-center gap-2">
            <div className="w-32"><Select aria-label="구분" value={filter.category} onChange={(event) => change({ category: event.target.value })}>
              <option value="">구분 전체</option>
              {POST_CATEGORIES.filter((category) => category !== "해당없음").map((category) => <option key={category} value={category}>{category}</option>)}
            </Select></div>
            <div className="w-44"><Select aria-label="올린 쪽" value={filter.poster} onChange={(event) => change({ poster: event.target.value })}>
              <option value="">올린 쪽 전체</option>
              {POST_POSTERS.map((poster) => <option key={poster} value={poster}>{poster}</option>)}
            </Select></div>
            <label className="flex items-center gap-1.5 text-[13px]">
              <input type="checkbox" checked={filter.korea} onChange={(event) => change({ korea: event.target.checked })} />한국
            </label>
            <label className="flex items-center gap-1.5 text-[13px]">
              <input type="checkbox" checked={filter.hasEmail} onChange={(event) => change({ hasEmail: event.target.checked })} />메일 있음
            </label>
            <div className="w-48"><TextInput aria-label="목록에서 찾기" placeholder="목록에서 찾기" value={filter.q} onChange={(event) => change({ q: event.target.value })} /></div>
            <span className="ml-auto flex items-center gap-2 text-[12px] tabular-nums">
              {total ? `${page * PAGE + 1}–${Math.min(total, (page + 1) * PAGE)} / ${total}` : ""}
              <Button disabled={page === 0} onClick={() => setPage(page - 1)}>이전</Button>
              <Button disabled={(page + 1) * PAGE >= total} onClick={() => setPage(page + 1)}>다음</Button>
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className={cx("w-full table-fixed text-sm", selected ? "min-w-[560px]" : "min-w-[900px]")}>
              <colgroup>
                <col className="w-24" />
                <col className="w-48" />
                <col />
                <col className="w-20" />
                {selected ? null : <col className="w-52" />}
                <col className="w-24" />
              </colgroup>
              <thead className={tableHead}>
                <tr>
                  <th className="py-1.5 pr-3 font-normal">올린 날</th>
                  <th className="px-2 py-1.5 font-normal">조직</th>
                  <th className="px-2 py-1.5 font-normal">찾는 사람</th>
                  <th className="px-2 py-1.5 font-normal">구분</th>
                  {selected ? null : <th className="px-2 py-1.5 font-normal">메일</th>}
                  <th className="px-2 py-1.5 font-normal">보냄</th>
                </tr>
              </thead>
              <tbody className={tableBody}>
                {posts.map((post) => (
                  <tr key={post.id} onClick={() => setSelected(selected === post.id ? null : post.id)} className={rowClass(selected === post.id)}>
                    <td className="whitespace-nowrap py-2 pr-3 text-[12px] tabular-nums">{post.postedAt ? when(post.postedAt).slice(0, 7) : ""}</td>
                    <td className="min-w-0 px-2 py-2">
                      <p className="truncate font-medium">{post.organization || post.authorName}</p>
                      <p className="truncate text-[12px]">{post.poster}</p>
                    </td>
                    <td className="min-w-0 px-2 py-2">
                      <p className="truncate">{post.roles}</p>
                      <p className="truncate text-[12px]">{post.summary}</p>
                    </td>
                    <td className="px-2 py-2 text-[12px]">{post.category}</td>
                    {selected ? null : <td className="truncate px-2 py-2 text-[12px]">{post.emails[0]}</td>}
                    <td className={timeCell}>{post.sent ? when(post.sent.at) || "보내는 중" : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      detail={selected ? <PostDetail key={selected} id={selected} writes={writes} onClose={() => setSelected(null)} onOpenThread={onOpenThread} /> : null}
    />
  );
}

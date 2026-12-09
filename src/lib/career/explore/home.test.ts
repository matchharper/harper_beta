import assert from "node:assert/strict";
import test from "node:test";
import { exploreHomeCards, exploreRecommendedCards } from "./home";
import type { ExploreCard } from "./types";

const card = (id: string, extra: Partial<ExploreCard> = {}): ExploreCard => ({
  id, categoryId: "find", title: id, description: "", steps: [], action: "message", request: `${id} 해줘`, screen: null,
  audience: null, tags: [], featuredRank: null, icon: null, ...extra,
});
const cards = [card("a", { featuredRank: 2 }), card("b", { featuredRank: 1 }), card("c"), card("d"), card("e", { action: "reply", featuredRank: 3 })];

test("before the first pick the home shows the 추천 cards by rank", () => {
  assert.deepEqual(exploreHomeCards({ cards, picks: null, hidden: [], started: [] }).map(item => item.id), ["b", "a", "e"]);
});

test("the pick comes first, with its own names, and hidden or started cards give way to the next", () => {
  const picks = [{ id: "c", title: "토스 새 공고", request: "토스 새 공고 알려줘" }, { id: "e", title: "다른 제목", request: "무시" }, { id: "d" }];
  const home = exploreHomeCards({ cards, picks, hidden: ["d"], started: [] });
  assert.deepEqual(home.map(item => item.id), ["c", "e", "b"]);
  assert.equal(home[0].title, "토스 새 공고");
  assert.equal(home[0].request, "토스 새 공고 알려줘");
  assert.equal(home[0].personalized, true);
  // A reply card sends no request, so a pick's request is not used.
  assert.equal(home[1].request, "e 해줘");
  assert.deepEqual(exploreRecommendedCards({ cards, picks, hidden: [], started: ["c"] }).map(item => item.id), ["e", "d", "b", "a"]);
});

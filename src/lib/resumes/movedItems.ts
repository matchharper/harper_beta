/** Keys that changed their order among the ones both lists have (the fewest that explain the new order). */
export function movedItems<T>(before: readonly T[], after: readonly T[]) {
  const place = new Map(before.map((key, index) => [key, index]));
  const common = after.filter((key) => place.has(key));
  const ranks = common.map((key) => place.get(key)!);
  // The longest run still in its old order stayed put; the rest moved around it.
  const length = ranks.map(() => 1);
  const from = ranks.map(() => -1);
  let best = -1;
  ranks.forEach((rank, index) => {
    for (let earlier = 0; earlier < index; earlier++) {
      if (ranks[earlier] < rank && length[earlier] + 1 > length[index]) {
        length[index] = length[earlier] + 1;
        from[index] = earlier;
      }
    }
    if (best < 0 || length[index] > length[best]) best = index;
  });
  const kept = new Set<T>();
  for (let index = best; index >= 0; index = from[index]) kept.add(common[index]);
  return new Set(common.filter((key) => !kept.has(key)));
}

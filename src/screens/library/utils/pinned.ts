/** Pinned novels first; both groups keep the order they came in. */
export const pinnedFirst = <T extends { id: number }>(
  novels: T[],
  pinnedIds: ReadonlySet<number>,
): T[] => {
  if (!pinnedIds.size) return novels;
  const pinned: T[] = [];
  const rest: T[] = [];
  for (const novel of novels) {
    (pinnedIds.has(novel.id) ? pinned : rest).push(novel);
  }
  return pinned.length ? [...pinned, ...rest] : novels;
};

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

/**
 * The selected novels that are in the category, and whether all of them are
 * already pinned there. Novels selected in other tabs are left out of both, so
 * they cannot flip the pin/unpin choice for the novels that get written.
 */
export const getPinTargets = (
  selectedIds: readonly number[],
  categoryNovelIds: readonly number[],
  pinnedIds: readonly number[],
): { targets: number[]; allPinned: boolean } => {
  const inCategory = new Set(categoryNovelIds);
  const pinned = new Set(pinnedIds);
  const targets = selectedIds.filter(id => inCategory.has(id));
  return {
    targets,
    allPinned: targets.length > 0 && targets.every(id => pinned.has(id)),
  };
};

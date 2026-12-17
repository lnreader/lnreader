import { getPinTargets, pinnedFirst } from '../pinned';

const novels = [1, 2, 3, 4, 5].map(id => ({ id }));

describe('pinnedFirst', () => {
  it('puts pinned novels first and keeps the order inside both groups', () => {
    expect(pinnedFirst(novels, new Set([4, 2])).map(n => n.id)).toEqual([
      2, 4, 1, 3, 5,
    ]);
  });

  it('returns the list unchanged when nothing visible is pinned', () => {
    expect(pinnedFirst(novels, new Set())).toBe(novels);
    expect(pinnedFirst(novels, new Set([99]))).toBe(novels);
  });
});

describe('getPinTargets', () => {
  it('ignores novels selected in other tabs when deciding pin or unpin', () => {
    // 99 is selected in another tab and is not in this category.
    expect(getPinTargets([99, 2], [1, 2, 3], [2])).toEqual({
      targets: [2],
      allPinned: true,
    });
  });

  it('offers to pin when any target is not pinned yet', () => {
    expect(getPinTargets([1, 2], [1, 2, 3], [2])).toEqual({
      targets: [1, 2],
      allPinned: false,
    });
  });

  it('has no targets and nothing to unpin when the selection is elsewhere', () => {
    expect(getPinTargets([99], [1, 2, 3], [2])).toEqual({
      targets: [],
      allPinned: false,
    });
  });
});

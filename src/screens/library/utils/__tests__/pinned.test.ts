import { pinnedFirst } from '../pinned';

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

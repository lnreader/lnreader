import type {
  ChapterListStore,
  ChapterRow,
} from '../specs/ChapterListStore.nitro';
import type {
  GroupedChapterListStore,
  GroupedChapterRow,
} from '../specs/GroupedChapterListStore.nitro';

/**
 * JS stand-ins for the Kotlin hybrid stores
 * JS writes rows as on Android, iOS views re-render on change
 */

type Listener = () => void;

const registry = new Map<string, WeakRef<BaseStore>>();
let nextId = 0;

abstract class BaseStore {
  readonly id = `ln-chapter-list-${++nextId}`;
  /** Bumped on every change, usable as extraData */
  version = 0;
  private listeners = new Set<Listener>();

  constructor(readonly name: string) {
    registry.set(this.id, new WeakRef(this));
  }

  subscribe = (listener: Listener) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getVersion = () => this.version;

  protected changed() {
    this.version++;
    this.listeners.forEach(listener => listener());
  }

  equals(other: unknown) {
    return other === this;
  }

  dispose() {
    registry.delete(this.id);
    this.listeners.clear();
  }

  toString() {
    return `[HybridObject ${this.name}]`;
  }
}

export class JsChapterListStore extends BaseStore implements ChapterListStore {
  /** Unloaded positions stay empty until their batch arrives */
  rows: (ChapterRow | undefined)[] = [];
  selected: ReadonlySet<number> = new Set();
  downloading: ReadonlySet<number> = new Set();
  highlighted?: number;
  /** Changes on reset so views refetch batches */
  generation = 0;
  private positions = new Map<number, number>();

  constructor() {
    super('ChapterListStore');
  }

  reset(totalCount: number) {
    this.rows = new Array(Math.max(0, totalCount));
    this.positions.clear();
    this.generation++;
    this.changed();
  }

  setRows(start: number, rows: ChapterRow[]) {
    const next = this.rows.slice();
    rows.forEach((row, offset) => {
      next[start + offset] = row;
      this.positions.set(row.id, start + offset);
    });
    this.rows = next;
    this.changed();
  }

  updateRows(rows: ChapterRow[]) {
    const next = this.rows.slice();
    for (const row of rows) {
      const position = this.positions.get(row.id);
      if (position !== undefined && next[position]?.id === row.id) {
        next[position] = row;
      }
    }
    this.rows = next;
    this.changed();
  }

  setSelected(ids: number[]) {
    this.selected = new Set(ids);
    this.changed();
  }

  setDownloading(ids: number[]) {
    this.downloading = new Set(ids);
    this.changed();
  }

  setHighlighted(id?: number) {
    this.highlighted = id;
    this.changed();
  }

  positionOf(id: number) {
    return this.positions.get(id);
  }
}

export class JsGroupedChapterListStore
  extends BaseStore
  implements GroupedChapterListStore
{
  rows: GroupedChapterRow[] = [];

  constructor() {
    super('GroupedChapterListStore');
  }

  setRows(rows: GroupedChapterRow[]) {
    this.rows = rows;
    this.changed();
  }
}

export const findStore = <T extends BaseStore>(
  id: string,
  type: abstract new (...args: never[]) => T,
): T | undefined => {
  const store = registry.get(id)?.deref();
  return store instanceof type ? store : undefined;
};

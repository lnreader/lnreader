import type React from 'react';
import type { HostComponent } from 'react-native';
import type { NativeProps as ChapterListNativeProps } from './fabric/ChapterListViewNativeComponent';
import type { NativeProps as GroupedNativeProps } from './fabric/GroupedChapterListViewNativeComponent';
import type { GroupedChapterListStore } from './specs/GroupedChapterListStore.nitro';
import type { ChapterListStore } from './specs/ChapterListStore.nitro';
import ChapterListView, {
  type ChapterListViewHandle,
} from './ios/ChapterListView';
import GroupedChapterListView from './ios/GroupedChapterListView';
import { JsChapterListStore, JsGroupedChapterListStore } from './ios/stores';

// Android uses Kotlin RecyclerViews, iOS uses JS versions
// Same exports, so callers never branch on platform

export const createChapterListStore = (): ChapterListStore =>
  new JsChapterListStore();

export const createGroupedChapterListStore = (): GroupedChapterListStore =>
  new JsGroupedChapterListStore();

type ChapterListViewType = HostComponent<ChapterListNativeProps>;
type ChapterListViewRef = React.ElementRef<ChapterListViewType>;

const handleOf = (ref: ChapterListViewRef) =>
  ref as unknown as ChapterListViewHandle;

export const ChapterListViewCommands = {
  scrollToIndex: (
    ref: ChapterListViewRef,
    index: number,
    animated: boolean,
    viewPosition: number,
  ) => handleOf(ref).scrollToIndex(index, animated, viewPosition),
  scrollToOffset: (
    ref: ChapterListViewRef,
    offset: number,
    animated: boolean,
  ) => handleOf(ref).scrollToOffset(offset, animated),
};

export const ChapterListViewNativeComponent =
  ChapterListView as unknown as ChapterListViewType;

export const GroupedChapterListViewNativeComponent =
  GroupedChapterListView as unknown as HostComponent<GroupedNativeProps>;

export type {
  ChapterIdEvent,
  ChapterListColors,
  ChapterRowFormat,
  ChapterListScrollEvent,
  HighlightedVisibilityChangeEvent,
  ChapterListStrings,
  NativeProps as ChapterListViewNativeProps,
  RequestRangeEvent,
} from './fabric/ChapterListViewNativeComponent';
export type {
  ChapterListStore,
  ChapterRow,
} from './specs/ChapterListStore.nitro';
export type { GroupedRowEvent } from './fabric/GroupedChapterListViewNativeComponent';
export type { GroupedChapterRow } from './specs/GroupedChapterListStore.nitro';

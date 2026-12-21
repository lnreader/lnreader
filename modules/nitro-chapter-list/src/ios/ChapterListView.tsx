import React, {
  Children,
  cloneElement,
  isValidElement,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  ActionSheetIOS,
  FlatList,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  RefreshControl,
  StyleSheet,
  View,
} from 'react-native';
import { getString } from '@i18n/translations';
import type {
  HighlightedVisibilityChangeEvent,
  NativeProps,
} from '../fabric/ChapterListViewNativeComponent';
import type { ChapterRow } from '../specs/ChapterListStore.nitro';
import ChapterRowView, {
  colorFromInt,
  DRAWER_ROW_HEIGHT,
  type DownloadState,
  PlaceholderRow,
  ROW_HEIGHT,
  type RowColors,
} from './ChapterRowView';
import { createChapterRowFormatter } from './chapterRowFormatter';
import { findStore, JsChapterListStore } from './stores';

/**
 * iOS FlatList version of Android's LNChapterListView
 * Same props and commands, rows come from the storeId store
 * Unloaded rows show placeholders and request their batch
 */

export interface ChapterListViewHandle {
  scrollToIndex(index: number, animated: boolean, viewPosition: number): void;
  scrollToOffset(offset: number, animated: boolean): void;
  // Reanimated attaches onScroll worklets to these scroll views
  getNativeScrollRef(): unknown;
  getScrollableNode(): unknown;
}

type Props = NativeProps & {
  ref?: React.Ref<ChapterListViewHandle>;
  children?: React.ReactNode;
};

// FlatList needs scrollToEnd for offsets past the end
const END_OFFSET = 1e9;
const BATCH_RETRY_MS = 3000;
const NO_ROWS: (ChapterRow | undefined)[] = [];
const noopSubscribe = () => () => {};
const zero = () => 0;

const event = <T,>(nativeEvent: T) =>
  ({ nativeEvent }) as NativeSyntheticEvent<T>;

/** The header comes absolutely positioned, FlatList needs it in layout */
export const inFlow = (children: React.ReactNode) =>
  Children.map(children, child =>
    isValidElement<{ style?: unknown }>(child)
      ? cloneElement(child, {
          style: [child.props.style, styles.headerInFlow],
        })
      : child,
  );

const BatchRequest = ({
  index,
  request,
  drawer,
}: {
  index: number;
  request: (index: number) => void;
  drawer: boolean;
}) => {
  useEffect(() => {
    request(index);
  }, [index, request]);
  return <PlaceholderRow drawer={drawer} />;
};

const ChapterListView = ({
  ref,
  storeId,
  colors,
  strings,
  rowFormat,
  variant,
  initialPosition: initialPositionProp,
  isLocal,
  refreshing,
  refreshOffset,
  contentPaddingTop: contentPaddingTopProp,
  contentPaddingBottom,
  batchSize: batchSizeProp,
  onScroll,
  onChapterPress,
  onChapterLongPress,
  onDownloadPress,
  onDeletePress,
  onRefresh,
  onRequestRange,
  onHighlightedVisibilityChange,
  style,
  children,
}: Props) => {
  // Codegen props are nullable, so apply the spec defaults
  const initialPosition = initialPositionProp ?? -1;
  const contentPaddingTop = contentPaddingTopProp ?? 0;
  const batchSize = Math.max(1, batchSizeProp ?? 1000);
  const drawer = variant === 'drawer';
  const rowHeight = drawer ? DRAWER_ROW_HEIGHT : ROW_HEIGHT;
  const listRef = useRef<FlatList<ChapterRow | undefined>>(null);
  const store = findStore(storeId, JsChapterListStore);
  useSyncExternalStore(
    store?.subscribe ?? noopSubscribe,
    store?.getVersion ?? zero,
  );
  const rows = store?.rows ?? NO_ROWS;
  const hasHeader = children !== undefined && children !== null;
  const [headerHeight, setHeaderHeight] = useState(hasHeader ? -1 : 0);
  const listTop = contentPaddingTop + Math.max(headerHeight, 0);

  const rowColors = useMemo<RowColors>(
    () => ({
      onSurface: colorFromInt(colors.onSurface),
      onSurfaceVariant: colorFromInt(colors.onSurfaceVariant),
      outline: colorFromInt(colors.outline),
      primary: colorFromInt(colors.primary),
      rippleColor: colorFromInt(colors.rippleColor),
      selectedBackground: colorFromInt(colors.selectedBackground),
      secondaryContainer: colorFromInt(colors.secondaryContainer),
      onSecondaryContainer: colorFromInt(colors.onSecondaryContainer),
      surfaceVariant: colorFromInt(colors.outlineVariant),
    }),
    [colors],
  );
  const formatter = useMemo(
    () => createChapterRowFormatter(rowFormat),
    [rowFormat],
  );

  // Batches requested this generation, with request times
  const requested = useRef({
    generation: -1,
    batches: new Map<number, number>(),
  });
  const requestBatch = useCallback(
    (index: number) => {
      if (!store || !onRequestRange) return;
      const state = requested.current;
      if (state.generation !== store.generation) {
        state.generation = store.generation;
        state.batches.clear();
      }
      const batch = Math.floor(index / batchSize);
      const now = Date.now();
      const last = state.batches.get(batch);
      if (last !== undefined && now - last < BATCH_RETRY_MS) return;
      state.batches.set(batch, now);
      const start = batch * batchSize;
      onRequestRange(
        event({ start, end: Math.min(start + batchSize, store.rows.length) }),
      );
    },
    [batchSize, onRequestRange, store],
  );

  const scroll = useRef({ offset: 0, viewport: 0 });
  const lastHighlight =
    useRef<HighlightedVisibilityChangeEvent['state']>(undefined);
  const updateHighlightVisibility = useCallback(() => {
    if (!onHighlightedVisibilityChange || store?.highlighted === undefined) {
      return;
    }
    const position = store.positionOf(store.highlighted);
    if (position === undefined || scroll.current.viewport === 0) return;
    const top = listTop + position * rowHeight;
    const { offset, viewport } = scroll.current;
    const state =
      top + rowHeight <= offset
        ? 'above'
        : top >= offset + viewport
          ? 'below'
          : 'visible';
    if (state !== lastHighlight.current) {
      lastHighlight.current = state;
      onHighlightedVisibilityChange(event({ state }));
    }
  }, [listTop, onHighlightedVisibilityChange, rowHeight, store]);

  useEffect(updateHighlightVisibility, [
    updateHighlightVisibility,
    store?.highlighted,
    rows,
  ]);

  const scrollToOffset = useCallback((offset: number, animated: boolean) => {
    if (offset >= END_OFFSET) {
      listRef.current?.scrollToEnd({ animated });
    } else {
      listRef.current?.scrollToOffset({ offset, animated });
    }
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      scrollToIndex: (index, animated, viewPosition) => {
        const count = store?.rows.length ?? 0;
        if (count === 0) return;
        listRef.current?.scrollToIndex({
          index: Math.min(Math.max(index, 0), count - 1),
          animated,
          viewPosition,
        });
      },
      scrollToOffset,
      getNativeScrollRef: () => listRef.current?.getNativeScrollRef(),
      getScrollableNode: () => listRef.current?.getScrollableNode(),
    }),
    [scrollToOffset, store],
  );

  const initialPositionApplied = useRef(initialPosition < 0);
  useEffect(() => {
    if (
      initialPositionApplied.current ||
      rows.length === 0 ||
      headerHeight < 0
    ) {
      return;
    }
    initialPositionApplied.current = true;
    const position = Math.min(initialPosition, rows.length - 1);
    requestAnimationFrame(() =>
      scrollToOffset(listTop + position * rowHeight, false),
    );
  }, [
    headerHeight,
    initialPosition,
    listTop,
    rowHeight,
    rows.length,
    scrollToOffset,
  ]);

  const confirmDelete = useCallback(
    (row: ChapterRow, position: number) => {
      ActionSheetIOS.showActionSheetWithOptions(
        {
          title: formatter.title(row),
          options: [strings.deleteLabel, getString('common.cancel')],
          destructiveButtonIndex: 0,
          cancelButtonIndex: 1,
        },
        index => {
          if (index === 0) {
            onDeletePress?.(event({ id: row.id, position }));
          }
        },
      );
    },
    [formatter, onDeletePress, strings.deleteLabel],
  );

  const renderItem = ({
    item,
    index,
  }: {
    item: ChapterRow | undefined;
    index: number;
  }) => {
    if (!item) {
      return (
        <BatchRequest index={index} request={requestBatch} drawer={drawer} />
      );
    }
    let downloadState: DownloadState = 'hidden';
    if (!drawer && !isLocal) {
      downloadState = store?.downloading.has(item.id)
        ? 'downloading'
        : item.downloaded
          ? 'downloaded'
          : 'download';
    }
    const payload = { id: item.id, position: index };
    return (
      <ChapterRowView
        variant={drawer ? 'drawer' : 'novel'}
        title={drawer ? item.name : formatter.title(item)}
        subtitle={
          drawer ? formatter.releaseLabel(item) : formatter.subtitle(item)
        }
        unread={item.unread}
        bookmarked={item.bookmarked}
        selected={!drawer && !!store?.selected.has(item.id)}
        highlighted={drawer && store?.highlighted === item.id}
        downloadState={downloadState}
        colors={rowColors}
        labels={strings}
        onPress={() => onChapterPress?.(event(payload))}
        onLongPress={
          drawer ? undefined : () => onChapterLongPress?.(event(payload))
        }
        onDownloadPress={() =>
          downloadState === 'downloaded'
            ? confirmDelete(item, index)
            : onDownloadPress?.(event(payload))
        }
      />
    );
  };

  const handleScroll = (
    scrollEvent: NativeSyntheticEvent<NativeScrollEvent>,
  ) => {
    scroll.current = {
      offset: scrollEvent.nativeEvent.contentOffset.y,
      viewport: scrollEvent.nativeEvent.layoutMeasurement.height,
    };
    updateHighlightVisibility();
    if (typeof onScroll === 'function') {
      onScroll(scrollEvent as never);
    }
  };

  const handleLayout = (layoutEvent: LayoutChangeEvent) => {
    scroll.current.viewport = layoutEvent.nativeEvent.layout.height;
    updateHighlightVisibility();
  };

  return (
    <FlatList
      ref={listRef}
      style={[styles.list, style]}
      data={rows}
      extraData={store?.version}
      renderItem={renderItem}
      keyExtractor={(item, index) =>
        item ? String(item.id) : `placeholder-${index}`
      }
      getItemLayout={(_, index) => ({
        length: rowHeight,
        offset: listTop + rowHeight * index,
        index,
      })}
      ListHeaderComponent={
        hasHeader ? (
          <View
            onLayout={({ nativeEvent }) =>
              setHeaderHeight(nativeEvent.layout.height)
            }
          >
            {inFlow(children)}
          </View>
        ) : undefined
      }
      contentContainerStyle={{
        paddingTop: contentPaddingTop,
        paddingBottom: contentPaddingBottom ?? 0,
      }}
      refreshControl={
        onRefresh ? (
          <RefreshControl
            refreshing={!!refreshing}
            onRefresh={() => onRefresh(event({}))}
            tintColor={rowColors.primary}
            progressViewOffset={refreshOffset ?? 0}
          />
        ) : undefined
      }
      onScroll={handleScroll}
      onLayout={handleLayout}
      scrollEventThrottle={16}
      initialNumToRender={20}
      windowSize={11}
    />
  );
};

export default ChapterListView;

const styles = StyleSheet.create({
  headerInFlow: { position: 'relative' },
  list: { flex: 1 },
});

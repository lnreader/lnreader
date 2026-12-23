import React, {
  useCallback,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  ActionSheetIOS,
  ActivityIndicator,
  FlatList,
  type NativeSyntheticEvent,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { getString } from '@i18n/translations';
import type {
  GroupedRowEvent,
  NativeProps,
} from '../fabric/GroupedChapterListViewNativeComponent';
import type { GroupedChapterRow } from '../specs/GroupedChapterListStore.nitro';
import { inFlow } from './ChapterListView';
import ChapterRowView, {
  colorFromInt,
  COMPACT_ROW_HEIGHT,
  type DownloadState,
  ROW_HEIGHT,
  type RowColors,
} from './ChapterRowView';
import { findStore, JsGroupedChapterListStore } from './stores';

/**
 * iOS FlatList version of Android's LNGroupedChapterListView
 * Used by Updates and Downloads with the same props
 */

type Props = NativeProps & { children?: React.ReactNode };

const NO_ROWS: GroupedChapterRow[] = [];
const noopSubscribe = () => () => {};
const zero = () => 0;

const rowEvent = (key: string) =>
  ({ nativeEvent: { key } }) as NativeSyntheticEvent<GroupedRowEvent>;

const rowHeight = (row: GroupedChapterRow) =>
  row.kind === 'label' || row.kind === 'loading'
    ? COMPACT_ROW_HEIGHT
    : ROW_HEIGHT;

const GroupedChapterListView = ({
  storeId,
  colors,
  strings,
  downloadingIds,
  refreshEnabled = false,
  onRefresh,
  onRowPress,
  onCoverPress,
  onDownloadPress,
  onDeletePress,
  style,
  children,
}: Props) => {
  const store = findStore(storeId, JsGroupedChapterListStore);
  useSyncExternalStore(
    store?.subscribe ?? noopSubscribe,
    store?.getVersion ?? zero,
  );
  const rows = store?.rows ?? NO_ROWS;
  const [headerHeight, setHeaderHeight] = useState(0);

  const rowColors = useMemo<RowColors>(
    () => ({
      onSurface: colorFromInt(colors.onSurface),
      onSurfaceVariant: colorFromInt(colors.onSurfaceVariant),
      outline: colorFromInt(colors.outline),
      primary: colorFromInt(colors.primary),
      rippleColor: colorFromInt(colors.rippleColor),
      selectedBackground: colorFromInt(colors.rippleColor),
      secondaryContainer: colorFromInt(colors.surfaceVariant),
      onSecondaryContainer: colorFromInt(colors.onSurface),
      surfaceVariant: colorFromInt(colors.surfaceVariant),
    }),
    [colors],
  );
  const downloading = useMemo(
    () => new Set(downloadingIds ?? []),
    [downloadingIds],
  );

  const offsets = useMemo(() => {
    const result = [0];
    for (const row of rows) {
      result.push(result[result.length - 1] + rowHeight(row));
    }
    return result;
  }, [rows]);

  const confirmDelete = useCallback(
    (row: GroupedChapterRow) => {
      ActionSheetIOS.showActionSheetWithOptions(
        {
          title: row.title,
          options: [strings.deleteLabel, getString('common.cancel')],
          destructiveButtonIndex: 0,
          cancelButtonIndex: 1,
        },
        index => {
          if (index === 0) onDeletePress?.(rowEvent(row.key));
        },
      );
    },
    [onDeletePress, strings.deleteLabel],
  );

  const renderItem = ({ item }: { item: GroupedChapterRow }) => {
    if (item.kind === 'label') {
      return (
        <Text
          accessibilityRole="header"
          numberOfLines={1}
          style={[styles.label, { color: rowColors.onSurface }]}
        >
          {item.title}
        </Text>
      );
    }
    if (item.kind === 'loading') {
      return (
        <View style={styles.loading}>
          <ActivityIndicator size="small" color={rowColors.primary} />
        </View>
      );
    }
    const isGroup = item.kind === 'group';
    let downloadState: DownloadState;
    if (isGroup) {
      downloadState = item.expanded ? 'expanded' : 'collapsed';
    } else if (downloading.has(item.key)) {
      downloadState = 'downloading';
    } else {
      downloadState = item.downloaded ? 'downloaded' : 'download';
    }
    return (
      <ChapterRowView
        variant="grouped"
        title={
          isGroup
            ? item.title
            : strings.chapterTitleTemplate.replace(
                '%{num}',
                item.subtitle ?? '',
              )
        }
        subtitle={isGroup ? item.subtitle : undefined}
        novelTitle={isGroup ? undefined : item.title}
        cover={item.cover}
        unread={isGroup || !!item.unread}
        bookmarked={!isGroup && !!item.bookmarked}
        downloadState={downloadState}
        colors={rowColors}
        labels={strings}
        onPress={() => onRowPress?.(rowEvent(item.key))}
        onCoverPress={() => onCoverPress?.(rowEvent(item.key))}
        onDownloadPress={() =>
          item.downloaded
            ? confirmDelete(item)
            : onDownloadPress?.(rowEvent(item.key))
        }
      />
    );
  };

  return (
    <FlatList
      style={[styles.list, style]}
      data={rows}
      extraData={downloading}
      renderItem={renderItem}
      keyExtractor={item => item.key}
      getItemLayout={(_, index) => ({
        length: offsets[index + 1] - offsets[index],
        offset: headerHeight + offsets[index],
        index,
      })}
      ListHeaderComponent={
        <View
          onLayout={({ nativeEvent }) =>
            setHeaderHeight(nativeEvent.layout.height)
          }
        >
          {inFlow(children)}
        </View>
      }
      refreshControl={
        refreshEnabled && onRefresh ? (
          <RefreshControl
            refreshing={false}
            onRefresh={() =>
              onRefresh({ nativeEvent: {} } as Parameters<typeof onRefresh>[0])
            }
            tintColor={rowColors.primary}
          />
        ) : undefined
      }
    />
  );
};

export default GroupedChapterListView;

const styles = StyleSheet.create({
  label: {
    fontSize: 14,
    height: COMPACT_ROW_HEIGHT,
    lineHeight: COMPACT_ROW_HEIGHT,
    paddingHorizontal: 16,
  },
  list: { flex: 1 },
  loading: {
    alignItems: 'center',
    height: COMPACT_ROW_HEIGHT,
    justifyContent: 'center',
  },
});

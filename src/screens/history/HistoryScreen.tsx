import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { LegendListRenderItemProps } from '@legendapp/list/react-native';
import { AnimatedLegendList } from '@legendapp/list/reanimated';

import {
  EmptyView,
  ErrorScreenV2,
  SafeAreaView,
  SearchbarV2,
} from '@components';
import { FastScrollbar, useFastScrollMetrics } from '@components/FastScrollbar';
import HistoryCard from './components/HistoryCard/HistoryCard';

import { useSearch, useBoolean } from '@hooks';
import { useAppSettings, useTheme, useHistory } from '@hooks/persisted';

import { History } from '@database/types';
import { getString } from '@i18n/translations';
import ClearHistoryDialog from './components/ClearHistoryDialog';
import HistorySkeletonLoading from './components/HistorySkeletonLoading';
import RemoveHistoryDialog from './components/RemoveHistoryDialog';
import { HistoryScreenProps } from '@navigators/types';
import {
  buildHistoryEntries,
  type HistoryEntry,
} from './utils/buildHistoryEntries';

const HistoryScreen = ({ navigation }: HistoryScreenProps) => {
  const theme = useTheme();
  const { dateFormat = 'default', relativeTimestamps = true } =
    useAppSettings();
  const {
    isLoading,
    history,
    clearAllHistory,
    removeChapterFromHistory,
    removeNovelFromHistory,
    error,
  } = useHistory();

  const { searchText, setSearchText, clearSearchbar } = useSearch();
  const [historyToRemove, setHistoryToRemove] = useState<History>();

  const onChangeText = (text: string) => {
    setSearchText(text);
  };

  const displayedHistory = useMemo(
    () =>
      searchText
        ? history.filter(item =>
            item.novelName.toLowerCase().includes(searchText.toLowerCase()),
          )
        : history,
    [history, searchText],
  );

  const entries = useMemo(
    () => buildHistoryEntries(displayedHistory, dateFormat, relativeTimestamps),
    [displayedHistory, dateFormat, relativeTimestamps],
  );

  const renderItem = useCallback(
    ({ item }: LegendListRenderItemProps<HistoryEntry>) =>
      item.type === 'header' ? (
        <Text style={[styles.dateHeader, { color: theme.onSurface }]}>
          {item.title}
        </Text>
      ) : (
        <HistoryCard history={item.history} onRemove={setHistoryToRemove} />
      ),
    [theme],
  );

  const fastScrollMetrics = useFastScrollMetrics();

  const {
    value: clearHistoryDialogVisible,
    setTrue: openClearHistoryDialog,
    setFalse: closeClearHistoryDialog,
  } = useBoolean();

  const removeHistory = async (resetAllChapters: boolean) => {
    if (!historyToRemove) return;

    if (resetAllChapters) {
      await removeNovelFromHistory(historyToRemove.novelId);
    } else {
      await removeChapterFromHistory(historyToRemove.id);
    }
  };

  useEffect(
    () =>
      navigation.addListener('tabPress', e => {
        const lastNovel = history[0];
        if (navigation.isFocused() && lastNovel) {
          e.preventDefault();

          navigation.navigate('ReaderStack', {
            screen: 'Novel',
            params: {
              name: lastNovel.novelName,
              path: lastNovel.novelPath,
              cover: lastNovel.novelCover,
              pluginId: lastNovel.pluginId,
              inLibrary: lastNovel.inLibrary,
            },
          });
        }
      }),
    [navigation, history],
  );

  return (
    <SafeAreaView excludeBottom>
      <SearchbarV2
        searchText={searchText}
        placeholder={getString('historyScreen.searchbar')}
        leftIcon="magnify"
        onChangeText={onChangeText}
        clearSearchbar={clearSearchbar}
        rightIcons={[
          {
            iconName: 'delete-sweep-outline',
            onPress: openClearHistoryDialog,
          },
        ]}
        theme={theme}
      />
      {isLoading ? (
        <HistorySkeletonLoading theme={theme} />
      ) : error ? (
        <ErrorScreenV2 error={error} />
      ) : (
        <>
          <View style={styles.listContainer}>
            <AnimatedLegendList
              contentContainerStyle={
                !entries.length ? styles.emptyList : undefined
              }
              data={entries}
              estimatedItemSize={96}
              // Mounted rows only re-render when the data or extraData changes.
              extraData={theme}
              getItemType={item => item.type}
              keyExtractor={item => item.key}
              ListEmptyComponent={
                <EmptyView
                  icon="(˘･_･˘)"
                  description={getString('historyScreen.nothingReadRecently')}
                  theme={theme}
                />
              }
              recycleItems
              renderItem={renderItem}
              showsVerticalScrollIndicator={false}
              {...fastScrollMetrics.listProps}
            />
            <FastScrollbar
              metrics={fastScrollMetrics}
              itemCount={entries.length}
            />
          </View>
          <ClearHistoryDialog
            visible={clearHistoryDialogVisible}
            onSubmit={clearAllHistory}
            onDismiss={closeClearHistoryDialog}
          />
          <RemoveHistoryDialog
            visible={Boolean(historyToRemove)}
            onSubmit={removeHistory}
            onDismiss={() => setHistoryToRemove(undefined)}
          />
        </>
      )}
    </SafeAreaView>
  );
};

export default HistoryScreen;

const styles = StyleSheet.create({
  dateHeader: {
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  emptyList: {
    flexGrow: 1,
  },
  listContainer: {
    flex: 1,
  },
});

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, FlatListProps, StyleSheet, Text, View } from 'react-native';
import { ProgressBar } from 'react-native-paper';

import {
  Appbar,
  Button,
  Checkbox,
  Dialog,
  RadioButton,
  SafeAreaView,
} from '@components';
import { useFilteredInstalledPlugins, useTheme } from '@hooks/persisted';
import { getString } from '@i18n/translations';
import { MassMigrationScreenProps } from '@navigators/types';
import { getPlugin } from '@plugins/pluginManager';
import { NovelItem, PluginItem } from '@plugins/types';
import { useLibraryNovels } from '@screens/library/hooks/useLibrary';
import {
  backgroundTasks,
  type MigrationNovelOptions,
} from '@services/backgroundTasks';
import { fetchNovel } from '@services/plugin/fetch';
import { getErrorMessage } from '@utils/error';
import { showToast } from '@utils/showToast';

import MigrationReviewDialog from './MigrationReviewDialog';
import MigrationSourceItem from './MigrationSourceItem';
import {
  buildMigrationTasks,
  findTitleMatch,
  isDestinationTaken,
  type MassMigrationRow,
  type MassMigrationSearch,
  proposeDestinations,
  runSequentially,
} from './massMigration';

const SEARCH_DELAY_MS = 1000;

const DEFAULT_MIGRATION_OPTIONS: MigrationNovelOptions = {
  cover: 'destination',
  metadata: 'destination',
  redownloadChapters: true,
};

type ChapterCount =
  | { state: 'loading' }
  | { state: 'loaded'; count: number; hasMorePages: boolean }
  | { state: 'failed' };

const formatChapterCount = (count?: ChapterCount) => {
  if (count?.state !== 'loaded') return undefined;
  return count.hasMorePages
    ? getString('browseScreen.migration.chapterCountMore', {
        count: count.count,
      })
    : getString('browseScreen.migration.chapterCount', { count: count.count });
};

const joinParts = (...parts: (string | undefined)[]) =>
  parts.filter(Boolean).join(' · ');

const MassMigration = ({ navigation, route }: MassMigrationScreenProps) => {
  const { pluginId: sourcePluginId, novels } = route.params;
  const theme = useTheme();
  const { library } = useLibraryNovels();
  const installedPlugins = useFilteredInstalledPlugins();
  const targets = useMemo(
    () => installedPlugins.filter(plugin => plugin.id !== sourcePluginId),
    [installedPlugins, sourcePluginId],
  );

  const [target, setTarget] = useState<PluginItem>();
  const [rows, setRows] = useState<MassMigrationRow[]>(() =>
    novels.map(novel => ({ novel, search: { state: 'pending' } })),
  );
  const [searchDone, setSearchDone] = useState(false);
  const [chapterCounts, setChapterCounts] = useState<
    Record<string, ChapterCount>
  >({});
  const [pickerNovelId, setPickerNovelId] = useState<number>();
  const [reviewVisible, setReviewVisible] = useState(false);
  const [options, setOptions] = useState(DEFAULT_MIGRATION_OPTIONS);

  const isMounted = useRef(true);
  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
    };
  }, []);

  const isInLibrary = useCallback(
    (pluginId: string, path: string) =>
      library.some(novel => novel.pluginId === pluginId && novel.path === path),
    [library],
  );

  const loadChapterCount = useCallback(
    async (pluginId: string, path: string) => {
      setChapterCounts(prev => ({ ...prev, [path]: { state: 'loading' } }));
      let count: ChapterCount;
      try {
        const novel = await fetchNovel(pluginId, path);
        count = {
          state: 'loaded',
          count: novel.chapters?.length ?? 0,
          hasMorePages: (novel.totalPages ?? 0) > 1,
        };
      } catch {
        count = { state: 'failed' };
      }
      if (isMounted.current) {
        setChapterCounts(prev => ({ ...prev, [path]: count }));
      }
    },
    [],
  );

  const startSearch = async (plugin: PluginItem) => {
    setTarget(plugin);
    const source = getPlugin(plugin.id);
    const setSearch = (novelId: number, search: MassMigrationSearch) =>
      setRows(prev =>
        prev.map(row => (row.novel.id === novelId ? { ...row, search } : row)),
      );

    await runSequentially(
      novels,
      async novel => {
        setSearch(novel.id, { state: 'searching' });
        try {
          if (!source) throw new Error(`Unknown plugin: ${plugin.id}`);
          const candidates = await source.searchNovels(novel.name, 1);
          const match = findTitleMatch(novel.name, candidates);
          if (!isMounted.current) return;
          setSearch(novel.id, { state: 'done', candidates, match });
          if (match.kind === 'matched') {
            await loadChapterCount(plugin.id, match.novel.path);
          }
        } catch (error) {
          if (isMounted.current) {
            setSearch(novel.id, {
              state: 'failed',
              error: getErrorMessage(error),
            });
          }
        }
      },
      { delayMs: SEARCH_DELAY_MS, shouldStop: () => !isMounted.current },
    );

    if (!isMounted.current) return;
    setRows(prev =>
      proposeDestinations(prev, path => isInLibrary(plugin.id, path)),
    );
    setSearchDone(true);
  };

  const chooseDestination = (row: MassMigrationRow, novel?: NovelItem) => {
    if (!target) return;
    if (novel) {
      if (isInLibrary(target.id, novel.path)) {
        showToast(getString('browseScreen.migration.novelAlreadyInLibrary'));
        return;
      }
      if (isDestinationTaken(rows, row.novel.id, novel.path)) {
        showToast(getString('browseScreen.migration.destinationTaken'));
        return;
      }
      if (!chapterCounts[novel.path]) {
        loadChapterCount(target.id, novel.path);
      }
    }
    setRows(prev =>
      prev.map(item =>
        item.novel.id === row.novel.id ? { ...item, destination: novel } : item,
      ),
    );
  };

  const confirmedCount = rows.filter(row => row.destination).length;
  const searchedCount = rows.filter(
    row => row.search.state === 'done' || row.search.state === 'failed',
  ).length;

  const migrate = () => {
    if (!target) return;
    const tasks = buildMigrationTasks(target.id, rows, options);
    backgroundTasks.enqueue(tasks);
    setReviewVisible(false);
    showToast(
      getString('browseScreen.migration.migrationsQueued', {
        count: tasks.length,
      }),
    );
    navigation.goBack();
  };

  const describeRow = ({ search, destination }: MassMigrationRow) => {
    switch (search.state) {
      case 'pending':
        return getString('browseScreen.migration.waiting');
      case 'searching':
        return getString('browseScreen.migration.searching');
      case 'failed':
        return getString('browseScreen.migration.searchFailed', {
          error: search.error,
        });
    }
    if (destination) {
      return joinParts(
        getString('browseScreen.migration.migrateTo', {
          name: destination.name,
        }),
        formatChapterCount(chapterCounts[destination.path]),
      );
    }
    switch (search.match.kind) {
      case 'none':
        return getString('browseScreen.migration.noMatch');
      case 'ambiguous':
        return getString('browseScreen.migration.ambiguousMatch');
      case 'matched':
        if (!searchDone) {
          return joinParts(
            getString('browseScreen.migration.migrateTo', {
              name: search.match.novel.name,
            }),
            formatChapterCount(chapterCounts[search.match.novel.path]),
          );
        }
        return target && isInLibrary(target.id, search.match.novel.path)
          ? getString('browseScreen.migration.novelAlreadyInLibrary')
          : getString('browseScreen.migration.notSelected');
    }
  };

  const renderRow: FlatListProps<MassMigrationRow>['renderItem'] = ({
    item,
  }) => (
    <Checkbox
      label={joinParts(
        item.novel.name,
        typeof item.novel.totalChapters === 'number'
          ? getString('browseScreen.migration.chapterCount', {
              count: item.novel.totalChapters,
            })
          : undefined,
      )}
      description={describeRow(item)}
      status={item.destination !== undefined}
      disabled={!searchDone}
      onPress={() => setPickerNovelId(item.novel.id)}
      theme={theme}
    />
  );

  const pickerRow = rows.find(row => row.novel.id === pickerNovelId);
  const pickerCandidates =
    pickerRow?.search.state === 'done' ? pickerRow.search.candidates : [];

  if (!target) {
    return (
      <SafeAreaView excludeTop>
        <Appbar
          title={getString('browseScreen.migration.massTitle', {
            count: novels.length,
          })}
          handleGoBack={navigation.goBack}
          theme={theme}
        />
        <FlatList
          data={targets}
          keyExtractor={item => item.id}
          contentContainerStyle={styles.paddingBottom}
          ListHeaderComponent={
            <Text style={[{ color: theme.onSurfaceVariant }, styles.header]}>
              {getString('browseScreen.migration.selectTarget')}
            </Text>
          }
          renderItem={({ item }) => (
            <MigrationSourceItem
              item={item}
              theme={theme}
              noOfNovels={
                library.filter(novel => novel.pluginId === item.id).length
              }
              onPress={() => startSearch(item)}
            />
          )}
        />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView excludeTop>
      <Appbar
        title={getString('browseScreen.migration.massTitle', {
          count: novels.length,
        })}
        handleGoBack={navigation.goBack}
        theme={theme}
      />
      {searchDone ? null : (
        <ProgressBar
          color={theme.primary}
          progress={searchedCount / Math.max(novels.length, 1)}
        />
      )}
      <FlatList
        data={rows}
        keyExtractor={item => `massMigration${item.novel.id}`}
        renderItem={renderRow}
        extraData={chapterCounts}
        contentContainerStyle={styles.list}
      />
      <View style={styles.footer}>
        <Button
          mode="contained"
          disabled={!searchDone || confirmedCount === 0}
          onPress={() => setReviewVisible(true)}
          title={getString('browseScreen.migration.massTitle', {
            count: confirmedCount,
          })}
        />
      </View>
      {pickerRow ? (
        <Dialog.Root visible onDismiss={() => setPickerNovelId(undefined)}>
          <Dialog.Header>
            <Dialog.Title>
              {getString('browseScreen.migration.chooseDestination')}
            </Dialog.Title>
            <Dialog.Description>{pickerRow.novel.name}</Dialog.Description>
          </Dialog.Header>
          <Dialog.ScrollArea>
            <FlatList
              data={pickerCandidates}
              keyExtractor={(item, index) => index + item.path}
              ListHeaderComponent={
                <RadioButton
                  label={getString('browseScreen.migration.skip')}
                  status={pickerRow.destination === undefined}
                  onPress={() => chooseDestination(pickerRow)}
                  theme={theme}
                />
              }
              ListFooterComponent={
                pickerCandidates.length ? undefined : (
                  <Text
                    style={[{ color: theme.onSurfaceVariant }, styles.empty]}
                  >
                    {getString('sourceScreen.noResultsFound')}
                  </Text>
                )
              }
              renderItem={({ item }) => (
                <RadioButton
                  label={joinParts(
                    item.name,
                    formatChapterCount(chapterCounts[item.path]),
                  )}
                  status={pickerRow.destination?.path === item.path}
                  onPress={() => chooseDestination(pickerRow, item)}
                  theme={theme}
                />
              )}
            />
          </Dialog.ScrollArea>
          <Dialog.Actions>
            <Dialog.Action onPress={() => setPickerNovelId(undefined)}>
              {getString('common.done')}
            </Dialog.Action>
          </Dialog.Actions>
        </Dialog.Root>
      ) : null}
      <MigrationReviewDialog
        destinationName={target.name}
        options={options}
        theme={theme}
        visible={reviewVisible}
        onCancel={() => setReviewVisible(false)}
        onChange={setOptions}
        onMigrate={migrate}
      />
    </SafeAreaView>
  );
};

export default MassMigration;

const styles = StyleSheet.create({
  empty: { paddingVertical: 8 },
  footer: { padding: 16 },
  header: {
    padding: 20,
    paddingBottom: 10,
    textTransform: 'uppercase',
  },
  list: { paddingVertical: 8 },
  paddingBottom: { paddingBottom: 48 },
});

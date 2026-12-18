import { Suspense, useCallback, useMemo, useRef, useState } from 'react';
import { StyleSheet, View, StatusBar } from 'react-native';
import Animated, {
  SlideInUp,
  SlideOutUp,
  useSharedValue,
} from 'react-native-reanimated';

import { Portal, Appbar, Snackbar } from 'react-native-paper';
import { useAppSettings, useTheme } from '@hooks/persisted';
import JumpToChapterModal from './components/JumpToChapterModal';
import { Actionbar } from '../../components/Actionbar/Actionbar';
import EditInfoModal from './components/EditInfoModal';
import DownloadCustomChapterModal from './components/DownloadCustomChapterModal';
import { useBoolean } from '@hooks';
import NovelScreenLoading from './components/LoadingAnimation/NovelScreenLoading';
import { NovelScreenProps } from '@navigators/types';
import { getString } from '@i18n/translations';
import type { ChapterFilterKey } from '@database/constants';
import NovelAppbar from './components/NovelAppbar';
import NovelScreenList from './components/NovelScreenList';
import { ThemeColors } from '@theme/types';
import { ConfirmationDialog, EmptyView, SafeAreaView } from '@components';
import { useNovelActions, useNovelValue } from './NovelContext';
import type { NativeChapterListRef } from '@components/NativeChapterList';
import { useCustomNovelCover } from './hooks/useCustomNovelCover';
import { useChapterSelection } from './hooks/useChapterSelection';
import { useNovelScreenActions } from './hooks/useNovelScreenActions';
import { useNovelRefresh } from './hooks/useNovelRefresh';
import SetCategoryModal from './components/SetCategoriesModal';
import { backgroundTasks } from '@services/backgroundTasks';
import {
  getPageChapterIds,
  getPageChapters,
  getAllNovelChapters,
  getUnreadNovelChapters,
} from '@database/queries/ChapterQueries';
import { clearNovelTranslationCache } from '@services/translate/translationCache';
import { showToast } from '@utils/showToast';

const Novel = ({ route, navigation }: NovelScreenProps) => {
  const novel = useNovelValue('novel');
  const loading = useNovelValue('loading');
  const error = useNovelValue('error');
  const chapters = useNovelValue('chapters');
  const novelSettings = useNovelValue('novelSettings');
  const pageIndex = useNovelValue('pageIndex');
  const pages = useNovelValue('pages');
  const { setNovel, refreshNovel } = useNovelActions();

  const theme = useTheme();
  const {
    defaultChapterSort,
    downloadNewChapters,
    refreshNovelMetadata,
    showPaginatedChaptersAsOneList,
  } = useAppSettings();

  const showNovelError = !novel && !loading && error;

  const getAllChapterIds = useCallback(() => {
    if (!novel) {
      return Promise.resolve([]);
    }

    return getPageChapterIds(
      novel.id,
      novelSettings.filter,
      pages[pageIndex],
      novelSettings.excludedScanlators,
    );
  }, [novel, novelSettings, pageIndex, pages]);

  const getUndownloadedChapters = useCallback(
    async (limit: number, options?: { unreadOnly?: boolean }) => {
      if (!novel) {
        return [];
      }
      const filter: ChapterFilterKey[] = novelSettings.filter.filter(
        key => key !== 'not-downloaded' && key !== 'not-read',
      );
      filter.push('not-downloaded');
      if (options?.unreadOnly || novelSettings.filter.includes('not-read')) {
        filter.push('not-read');
      }
      return getPageChapters(
        novel.id,
        novelSettings.sort ?? defaultChapterSort,
        filter,
        pages[pageIndex],
        undefined,
        limit,
        novelSettings.excludedScanlators,
      );
    },
    [defaultChapterSort, novel, novelSettings, pageIndex, pages],
  );

  const {
    selectedIds: selected,
    selectedChapters,
    setSelectedIds: setSelected,
    clearSelection,
    selectAll,
  } = useChapterSelection(chapters, getAllChapterIds);
  const [editInfoModal, showEditInfoModal] = useState(false);

  const chapterListRef = useRef<NativeChapterListRef | null>(null);

  const deleteDownloadsSnackbar = useBoolean();
  const [clearNovelId, setClearNovelId] = useState<number>();
  const askToClear = useCallback(() => setClearNovelId(novel?.id), [novel?.id]);
  const {
    value: setCategoriesModalVisible,
    setTrue: showSetCategoriesModal,
    setFalse: closeSetCategoriesModal,
  } = useBoolean();

  const headerOpacity = useSharedValue(0);

  const [jumpToChapterModal, showJumpToChapterModal] = useState(false);
  const {
    value: dlChapterModalVisible,
    setTrue: openDlChapterModal,
    setFalse: closeDlChapterModal,
  } = useBoolean();

  const {
    deleteDownloadedChapters,
    downloadAvailableChapters,
    selectionActions,
    shareNovel,
  } = useNovelScreenActions({
    getUndownloadedChapters,
    clearSelection,
    novel,
    selectedIds: selected,
    selectedChapters,
  });
  const downloadNextUnreadChapters = useCallback(
    (amount: number) =>
      void downloadAvailableChapters(amount, { unreadOnly: true }),
    [downloadAvailableChapters],
  );

  const setCustomNovelCover = useCustomNovelCover(novel, setNovel);
  const { updating, refresh: onRefresh } = useNovelRefresh({
    novel,
    downloadNewChapters,
    refreshNovelMetadata,
    showPaginatedChaptersAsOneList,
    reloadNovel: refreshNovel,
    enqueue: backgroundTasks.enqueue,
  });

  const hideJumpToChapterModal = useCallback(
    () => showJumpToChapterModal(false),
    [],
  );
  const hideEditInfoModal = useCallback(() => showEditInfoModal(false), []);

  const translateChapters = useCallback(
    async (amount: 'all' | 'unread') => {
      if (!novel) return;

      // Always query DB for all pages — `chapters` only contains the current page.
      let chapterIds: number[];
      if (amount === 'unread') {
        const allUnread = await getUnreadNovelChapters(novel.id);
        chapterIds = allUnread.map(c => c.id);
      } else {
        const allChapters = await getAllNovelChapters(novel.id);
        chapterIds = allChapters.map(c => c.id);
      }

      if (chapterIds.length > 0) {
        backgroundTasks.enqueue({
          name: 'TRANSLATE_NOVEL',
          data: {
            novelId: novel.id,
            novelName: novel.name,
            chapterIds,
          },
        });
      }
    },
    [novel],
  );

  const clearNovelTranslations = useCallback(async () => {
    if (!novel) return;
    try {
      // The displayed chapter list may be filtered and only contains one page.
      const all = await getAllNovelChapters(novel.id);
      await clearNovelTranslationCache(
        novel,
        all.map(c => c.id),
      );
      showToast(getString('novelScreen.removeTranslationsSuccess'));
    } catch {
      showToast(getString('translation.clearFailed'));
    }
  }, [novel]);
  const snackbarTheme = useMemo(() => ({ colors: theme }), [theme]);
  const titleStyle = useMemo(
    () => ({ color: theme.onSurface }),
    [theme.onSurface],
  );
  const snackbarAction = useMemo(
    () => ({
      label: getString('common.delete'),
      onPress: deleteDownloadedChapters,
    }),
    [deleteDownloadedChapters],
  );

  const styles = useMemo(() => createStyles(theme), [theme]);
  const containerStyle = useMemo(
    () => [styles.container, { backgroundColor: theme.background }],
    [styles.container, theme.background],
  );

  return (
    <Portal.Host>
      <View style={containerStyle}>
        <Portal>
          {selected.length === 0 ? (
            <NovelAppbar
              novel={novel}
              deleteChapters={deleteDownloadedChapters}
              downloadChapters={downloadAvailableChapters}
              translateChapters={translateChapters}
              clearNovelTranslations={askToClear}
              showEditInfoModal={showEditInfoModal}
              setCustomNovelCover={setCustomNovelCover}
              downloadCustomChapterModal={openDlChapterModal}
              showJumpToChapterModal={showJumpToChapterModal}
              shareNovel={shareNovel}
              refreshNovel={onRefresh}
              editCategories={showSetCategoriesModal}
              theme={theme}
              isLocal={novel?.isLocal ?? route.params?.isLocal ?? false}
              goBack={navigation.goBack}
              headerOpacity={headerOpacity}
              hideActions={!!showNovelError}
            />
          ) : (
            <Animated.View
              entering={SlideInUp.duration(250)}
              exiting={SlideOutUp.duration(250)}
              style={styles.appbar}
            >
              <Appbar.Action
                icon="close"
                iconColor={theme.onBackground}
                onPress={clearSelection}
              />
              <Appbar.Content
                title={`${selected.length}`}
                titleStyle={titleStyle}
              />
              <Appbar.Action
                icon="select-all"
                iconColor={theme.onBackground}
                onPress={selectAll}
              />
            </Animated.View>
          )}
        </Portal>
        {novel && clearNovelId === novel.id && (
          <ConfirmationDialog
            visible
            title={getString('novelScreen.removeTranslations')}
            message={
              getString('translation.confirmClearNovel', { name: novel.name }) +
              '\n\n' +
              getString('translation.clearWarning')
            }
            confirmLabel={getString('common.clear')}
            onConfirm={clearNovelTranslations}
            onDismiss={() => setClearNovelId(undefined)}
          />
        )}
        <SafeAreaView excludeTop excludeBottom>
          {showNovelError ? (
            <EmptyView
              icon="Σ(ಠ_ಠ)"
              description={error}
              theme={theme}
              actions={[
                {
                  iconName: 'arrow-left',
                  title: getString('common.back'),
                  onPress: navigation.goBack,
                },
              ]}
            />
          ) : (
            <Suspense fallback={<NovelScreenLoading theme={theme} />}>
              <NovelScreenList
                headerOpacity={headerOpacity}
                listRef={chapterListRef}
                navigation={navigation}
                routeBaseNovel={route.params}
                selected={selected}
                setSelected={setSelected}
                deleteDownloadSnackbar={deleteDownloadsSnackbar}
                onRefresh={onRefresh}
                updating={updating}
              />
            </Suspense>
          )}
        </SafeAreaView>

        {novel && setCategoriesModalVisible ? (
          <SetCategoryModal
            novelIds={[novel.id]}
            closeModal={closeSetCategoriesModal}
            visible
          />
        ) : null}

        <Portal>
          <Actionbar active={selected.length > 0} actions={selectionActions} />
          <Snackbar
            visible={deleteDownloadsSnackbar.value}
            onDismiss={deleteDownloadsSnackbar.setFalse}
            action={snackbarAction}
            theme={snackbarTheme}
            style={styles.snackbar}
          >
            {getString('novelScreen.deleteMessage')}
          </Snackbar>
        </Portal>
        <Portal>
          {novel ? (
            <>
              <JumpToChapterModal
                modalVisible={jumpToChapterModal}
                hideModal={hideJumpToChapterModal}
                novel={novel}
                chapterListRef={chapterListRef}
                navigation={navigation}
              />
              <EditInfoModal
                modalVisible={editInfoModal}
                hideModal={hideEditInfoModal}
                novel={novel}
                setNovel={setNovel}
                theme={theme}
              />
              <DownloadCustomChapterModal
                modalVisible={dlChapterModalVisible}
                hideModal={closeDlChapterModal}
                theme={theme}
                downloadChapters={downloadNextUnreadChapters}
              />
            </>
          ) : null}
        </Portal>
      </View>
    </Portal.Host>
  );
};

export default Novel;

function createStyles(theme: ThemeColors) {
  return StyleSheet.create({
    appbar: {
      alignItems: 'center',
      backgroundColor: theme.surface2,
      boxShadow: '0px 2px 4px rgba(0, 0, 0, 0.1)',
      flexDirection: 'row',
      paddingBottom: 8,
      paddingTop: StatusBar.currentHeight || 0,
      position: 'absolute',
      width: '100%',
    },
    container: { flex: 1 },
    rowBack: {
      alignItems: 'center',
      flex: 1,
      flexDirection: 'row',
      justifyContent: 'space-between',
    },
    snackbar: { marginBottom: 32 },
  });
}

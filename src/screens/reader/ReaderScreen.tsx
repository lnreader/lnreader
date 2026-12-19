import { useRef, useCallback, useState, useEffect, useMemo } from 'react';
import { useChapterGeneralSettings, useTheme } from '@hooks/persisted';

import ReaderAppbar from './components/ReaderAppbar';
import ReaderFooter from './components/ReaderFooter';

import WebViewReader from './components/WebViewReader';
import { buildReaderChromeScript } from './utils/buildReaderChromeScript';
import ReaderBottomSheetV2 from './components/ReaderBottomSheet/ReaderBottomSheet';
import ChapterDrawer from './components/ChapterDrawer';
import ChapterLoadingScreen from './ChapterLoadingScreen/ChapterLoadingScreen';
import { ErrorScreenV2 } from '@components';
import { ChapterScreenProps } from '@navigators/types';
import { getString } from '@i18n/translations';
import { runWhenIdle } from '@utils/runWhenIdle';
import KeepScreenAwake from './components/KeepScreenAwake';
import {
  ChapterContextProvider,
  useChapterContext,
  useReaderChromeHidden,
} from './ChapterContext';
import { BottomSheetRef } from '@components/BottomSheet/BottomSheet';
import { useBackHandler } from '@hooks/index';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Keyboard, Share, StyleSheet, View } from 'react-native';
import { Drawer } from 'react-native-drawer-layout';
import { EMPTY_READER_SEARCH_RESULT, ReaderSearchResult } from './types';
import * as Linking from 'expo-linking';
import { resolveUrl } from '@services/plugin/fetch';

const Chapter = ({ route, navigation }: ChapterScreenProps) => (
  <ChapterContextProvider
    novel={route.params.novel}
    initialChapter={route.params.chapter}
  >
    <ReaderDrawerLayout route={route} navigation={navigation} />
  </ChapterContextProvider>
);

const ReaderDrawerLayout = ({ route, navigation }: ChapterScreenProps) => {
  const theme = useTheme();
  const { loading } = useChapterContext();
  const [open, setOpen] = useState(false);
  /**
   * The drawer renders a list of every chapter in the novel. Mounting it up
   * front competes with the chapter load for the JS thread, so it is deferred
   * until the chapter is on screen -- but it is mounted *before* the drawer is
   * first opened rather than on the tap that opens it. `Drawer` keeps a closed
   * panel laid out (it is only translated off-screen), so the list measures
   * and renders its first rows out of sight instead of during the open
   * animation, which is what left the panel empty on slower devices.
   */
  const [drawerMounted, setDrawerMounted] = useState(false);

  useEffect(() => {
    if (loading || drawerMounted) {
      return;
    }
    return runWhenIdle(() => setDrawerMounted(true));
  }, [drawerMounted, loading]);

  useBackHandler(() => {
    if (open) {
      setOpen(false);
      return true;
    }
    return false;
  });

  const openDrawer = useCallback(() => {
    setDrawerMounted(true);
    setOpen(true);
  }, []);

  const closeDrawer = useCallback(() => setOpen(false), []);

  const renderDrawerContent = useCallback(
    () => (drawerMounted ? <ChapterDrawer onClose={closeDrawer} /> : null),
    [closeDrawer, drawerMounted],
  );

  /**
   * `react-native-drawer-layout` paints the panel white by default and applies
   * `drawerStyle` last, so the panel itself has to carry the drawer's surface
   * colour. Left transparent, the reader showed through the panel for every
   * frame before the content painted.
   */
  const drawerStyle = useMemo(
    () => ({ backgroundColor: theme.surface }),
    [theme.surface],
  );

  return (
    <Drawer
      drawerStyle={drawerStyle}
      open={open}
      onOpen={openDrawer}
      onClose={closeDrawer}
      renderDrawerContent={renderDrawerContent}
    >
      <ChapterContent
        route={route}
        navigation={navigation}
        openDrawer={openDrawer}
      />
    </Drawer>
  );
};

type ChapterContentProps = ChapterScreenProps & {
  openDrawer: () => void;
};

export const ChapterContent = ({
  navigation,
  openDrawer,
}: ChapterContentProps) => {
  const { left, right } = useSafeAreaInsets();
  const {
    novel,
    chapter,
    onUserInteraction,
    loading,
    error,
    webViewRef,
    hiddenRef,
    hideHeader,
    refetch,
    getChapter,
  } = useChapterContext();
  const hidden = useReaderChromeHidden();
  const readerSheetRef = useRef<BottomSheetRef>(null);
  const theme = useTheme();
  const { pageReader = false, keepScreenOn } = useChapterGeneralSettings();
  const [bookmarked, setBookmarked] = useState<boolean>(
    chapter.bookmark ?? false,
  );
  const [searchVisible, setSearchVisible] = useState(false);
  const searchVisibleRef = useRef(searchVisible);
  useEffect(() => {
    searchVisibleRef.current = searchVisible;
  }, [searchVisible]);
  const [searchResult, setSearchResult] = useState<ReaderSearchResult>(
    EMPTY_READER_SEARCH_RESULT,
  );
  const [searchText, setSearchTextState] = useState('');
  const searchTextRef = useRef('');
  /**
   * The settings sheet mounts a tab view (including the TTS engine/voice
   * pickers), which is far too much work to do while the chapter is loading.
   */
  const [readerSheetMounted, setReaderSheetMounted] = useState(false);
  const pendingSheetPresentRef = useRef(false);

  const setSearchText = useCallback((text: string) => {
    searchTextRef.current = text;
    setSearchTextState(text);
  }, []);

  const resetSearchResult = useCallback(() => {
    setSearchResult(EMPTY_READER_SEARCH_RESULT);
  }, []);

  const resetSearch = useCallback(() => {
    setSearchText('');
    resetSearchResult();
  }, [resetSearchResult, setSearchText]);

  const openReaderSheet = useCallback(() => {
    if (readerSheetMounted) {
      readerSheetRef.current?.present();
      return;
    }
    pendingSheetPresentRef.current = true;
    setReaderSheetMounted(true);
  }, [readerSheetMounted]);

  useEffect(() => {
    if (readerSheetMounted && pendingSheetPresentRef.current) {
      pendingSheetPresentRef.current = false;
      readerSheetRef.current?.present();
    }
  }, [readerSheetMounted]);

  useBackHandler(
    useCallback(() => {
      if (searchVisible) {
        setSearchVisible(false);
        return true;
      }

      return false;
    }, [searchVisible]),
  );

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect
    setBookmarked(chapter.bookmark ?? false);
  }, [chapter]);

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect
    setSearchVisible(false);
    resetSearch();
  }, [chapter.id, resetSearch]);

  useEffect(() => {
    if (hidden) {
      // oxlint-disable-next-line react/set-state-in-effect
      setSearchVisible(false);
    }
  }, [hidden]);

  useEffect(() => {
    if (hidden) {
      return;
    }

    webViewRef.current?.injectJavaScript(
      buildReaderChromeScript(false, searchVisible),
    );
  }, [hidden, searchVisible, webViewRef]);

  const scrollToStart = useCallback(() => {
    onUserInteraction();
    requestAnimationFrame(() => {
      webViewRef?.current?.injectJavaScript(
        !pageReader
          ? `(()=>{
                window.scrollTo({top:window.reader?.chapterTop ?? 0,behavior:window.reader?.scrollBehavior?.() ?? 'smooth'})
              })()`
          : `(()=>{
              window.pageReader?.movePage(0);
            })()`,
      );
    });
  }, [onUserInteraction, pageReader, webViewRef]);

  const openDrawerI = useCallback(() => {
    openDrawer();
    hideHeader();
  }, [hideHeader, openDrawer]);

  const handleReaderTouchStart = useCallback(() => {
    if (searchVisible) {
      Keyboard.dismiss();
    }
  }, [searchVisible]);

  const handleReaderPress = useCallback(() => {
    onUserInteraction();
    if (searchVisible) {
      setSearchVisible(false);
      return;
    }
    hideHeader();
  }, [hideHeader, onUserInteraction, searchVisible]);

  const chapterUrl = resolveUrl(novel.pluginId, chapter.path);
  const openChapterInWebView = useCallback(() => {
    navigation.navigate('WebviewScreen', {
      name: novel.name,
      url: chapter.path,
      pluginId: novel.pluginId,
    });
  }, [chapter.path, navigation, novel.name, novel.pluginId]);
  const openChapterInBrowser = useCallback(() => {
    void Linking.openURL(chapterUrl);
  }, [chapterUrl]);
  const shareChapter = useCallback(() => {
    void Share.share({ message: chapterUrl });
  }, [chapterUrl]);

  if (error) {
    return (
      <ErrorScreenV2
        error={error}
        actions={[
          {
            iconName: 'refresh',
            title: getString('common.retry'),
            onPress: refetch,
          },
          {
            iconName: 'earth',
            title: 'WebView',
            onPress: () =>
              navigation.navigate('WebviewScreen', {
                name: novel.name,
                url: chapter.path,
                pluginId: novel.pluginId,
              }),
          },
        ]}
      />
    );
  }
  return (
    <View style={[{ paddingStart: left, paddingEnd: right }, styles.container]}>
      {keepScreenOn ? <KeepScreenAwake /> : null}
      {loading ? (
        <ChapterLoadingScreen />
      ) : (
        <WebViewReader
          hiddenRef={hiddenRef}
          searchVisibleRef={searchVisibleRef}
          onPress={handleReaderPress}
          onTouchStart={handleReaderTouchStart}
          onSearchResult={setSearchResult}
          searchTextRef={searchTextRef}
        />
      )}
      {readerSheetMounted ? (
        <ReaderBottomSheetV2
          bottomSheetRef={readerSheetRef}
          novel={novel}
          chapterId={chapter?.id}
          getChapter={getChapter}
        />
      ) : null}
      {!hidden ? (
        <>
          <ReaderAppbar
            goBack={navigation.goBack}
            theme={theme}
            bookmarked={bookmarked}
            setBookmarked={setBookmarked}
            searchVisible={searchVisible}
            setSearchVisible={setSearchVisible}
            searchText={searchText}
            setSearchText={setSearchText}
            searchResult={searchResult}
            resetSearchResult={resetSearchResult}
            resetSearch={resetSearch}
            openInWebView={openChapterInWebView}
            openInBrowser={openChapterInBrowser}
            shareChapter={shareChapter}
          />
          {!searchVisible ? (
            <ReaderFooter
              openReaderSheet={openReaderSheet}
              scrollToStart={scrollToStart}
              openDrawer={openDrawerI}
            />
          ) : null}
        </>
      ) : null}
    </View>
  );
};

export default Chapter;

const styles = StyleSheet.create({
  container: { flex: 1 },
});

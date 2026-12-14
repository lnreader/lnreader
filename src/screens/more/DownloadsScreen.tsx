import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { Appbar as MaterialAppbar } from 'react-native-paper';

import EmptyView from '@components/EmptyView';
import { Appbar, ErrorScreenV2, List, SafeAreaView } from '@components';
import {
  deleteChapter,
  deleteDownloads,
  getDownloadedChapters,
  getDownloadsOverview,
} from '@database/queries/ChapterQueries';

import { useTheme } from '@hooks/persisted';

import RemoveDownloadsDialog from './components/RemoveDownloadsDialog';
import DownloadsSkeletonLoading from './components/DownloadsSkeletonLoading';
import GroupedChapterList, {
  type ChapterGroup,
  toggleChapterGroup,
} from '@components/GroupedChapterList/GroupedChapterList';
import { getString } from '@i18n/translations';
import { DownloadsScreenProps } from '@navigators/types';
import { DownloadedChapter } from '@database/types';
import { showToast } from '@utils/showToast';

type DownloadsOverview = Awaited<ReturnType<typeof getDownloadsOverview>>;
type DownloadsResult = { overview: DownloadsOverview } | { error: unknown };

const Downloads = ({ navigation }: DownloadsScreenProps) => {
  const theme = useTheme();
  const [result, setResult] = useState<DownloadsResult>();
  const overviewRequest = useRef({ id: 0 });
  const [details, setDetails] = useState<{
    overview: DownloadsOverview;
    chaptersByNovel: Map<number, DownloadedChapter[]>;
  }>();
  const overview = result && 'overview' in result ? result.overview : undefined;

  /**
   * Confirm Clear downloads Dialog
   */
  const [visible, setVisible] = useState(false);
  const showDialog = () => setVisible(true);
  const hideDialog = () => setVisible(false);

  const [expanded, setExpanded] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const sections = useMemo(() => {
    const chaptersByNovel =
      details?.overview === overview ? details?.chaptersByNovel : undefined;
    const groups: ChapterGroup[] = (overview ?? []).map(
      ({ novel, count, chapter }) => ({
        key: String(novel.id),
        novel,
        count,
        chapters: chapter
          ? [
              {
                ...chapter,
                pluginId: novel.pluginId,
                novelName: novel.name,
                novelPath: novel.path,
                novelCover: novel.cover,
              },
            ]
          : chaptersByNovel?.get(novel.id),
      }),
    );
    return [{ key: 'downloads', groups }];
  }, [details, overview]);

  const loadOverview = useCallback(() => {
    const requestState = overviewRequest.current;
    const requestId = ++requestState.id;
    return getDownloadsOverview().then(
      nextOverview => {
        if (requestId === requestState.id) {
          setResult({ overview: nextOverview });
        }
      },
      error => {
        if (requestId === requestState.id) {
          setResult({ error });
        }
      },
    );
  }, []);

  useEffect(() => {
    const requestState = overviewRequest.current;
    void loadOverview();
    return () => {
      requestState.id++;
    };
  }, [loadOverview]);

  useEffect(() => {
    const novelIds = overview?.flatMap(({ novel, count }) =>
      count > 1 && expanded.has(String(novel.id)) ? [novel.id] : [],
    );
    if (!overview || !novelIds?.length) {
      return;
    }

    let active = true;
    void getDownloadedChapters(novelIds).then(
      chapters => {
        if (!active) {
          return;
        }
        const chaptersByNovel = new Map<number, DownloadedChapter[]>(
          novelIds.map(id => [id, []]),
        );
        for (const chapter of chapters) {
          chaptersByNovel.get(chapter.novelId)?.push(chapter);
        }
        setDetails({ overview, chaptersByNovel });
      },
      error => {
        if (active) {
          showToast(error instanceof Error ? error.message : String(error));
          setExpanded(new Set());
        }
      },
    );
    return () => {
      active = false;
    };
  }, [expanded, overview]);

  const onDeleteChapter = useCallback(
    async (chapter: DownloadedChapter) => {
      try {
        await deleteChapter(chapter.pluginId, chapter.novelId, chapter.id);
        showToast(`${getString('common.delete')} ${chapter.name}`);
      } catch (error) {
        showToast(
          error instanceof Error
            ? error.message
            : getString('novelScreen.deleteChapterError'),
        );
      } finally {
        await loadOverview();
      }
    },
    [loadOverview],
  );

  return (
    <SafeAreaView excludeTop>
      <Appbar
        title={getString('common.downloads')}
        handleGoBack={navigation.goBack}
        theme={theme}
      >
        {overview?.length ? (
          <MaterialAppbar.Action
            icon="delete-sweep"
            iconColor={theme.onSurface}
            onPress={showDialog}
          />
        ) : null}
      </Appbar>

      <List.InfoItem
        title={getString('downloadScreen.storageInfo')}
        theme={theme}
      />
      {!result ? (
        <DownloadsSkeletonLoading theme={theme} />
      ) : 'error' in result ? (
        <ErrorScreenV2
          error={result.error}
          actions={[
            {
              iconName: 'reload',
              title: getString('common.retry'),
              onPress: () => {
                setResult(undefined);
                void loadOverview();
              },
            },
          ]}
        />
      ) : (
        <GroupedChapterList
          sections={sections}
          theme={theme}
          expanded={expanded}
          onToggleGroup={key =>
            setExpanded(previous => toggleChapterGroup(previous, key))
          }
          countLabel={getString('downloadScreen.downloadsLower')}
          onDeleteChapter={onDeleteChapter}
          empty={
            <EmptyView
              icon="(˘･_･˘)"
              description={getString('downloadScreen.noDownloads')}
            />
          }
        />
      )}
      <RemoveDownloadsDialog
        dialogVisible={visible}
        hideDialog={hideDialog}
        onSubmit={async () => {
          try {
            await deleteDownloads();
            setExpanded(new Set());
          } catch (error) {
            showToast(
              error instanceof Error
                ? error.message
                : getString('novelScreen.deleteChapterError'),
            );
          } finally {
            await loadOverview();
            hideDialog();
          }
        }}
      />
    </SafeAreaView>
  );
};

export default Downloads;

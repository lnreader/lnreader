import { ChapterInfo, NovelInfo } from '@database/types';
import { backgroundTasks } from '@services/backgroundTasks';
import { getFollowingChapters } from '@database/queries/ChapterQueries';
import { useDownloadIndex } from './useBackgroundTasks';

export const DOWNLOAD_QUEUE = 'DOWNLOAD';
export const CHAPTER_DOWNLOADING = 'CHAPTER_DOWNLOADING';

const enqueueChapterDownloads = (
  novel: NovelInfo,
  chapters: Pick<ChapterInfo, 'id' | 'name'>[],
) =>
  backgroundTasks.enqueue({
    name: 'DOWNLOAD_CHAPTER',
    data: {
      novelName: novel.name,
      novelId: novel.id,
      pluginId: novel.pluginId,
      chapters: chapters.map(chapter => ({
        chapterId: chapter.id,
        chapterName: chapter.name,
      })),
    },
  });

/**
 * Queues the chapters following `chapter` for download, so reading stays
 * uninterrupted when the source is slow or the device is offline.
 *
 * A plain function rather than part of the hook below, so the reader does not
 * subscribe to the download queue just to call it.
 */
export const downloadChaptersAhead = async (
  novel: NovelInfo,
  chapter: Pick<ChapterInfo, 'position' | 'page'>,
  count: number,
  excludedScanlators?: string[],
) => {
  const following = await getFollowingChapters(
    novel.id,
    chapter.position!,
    chapter.page ?? '',
    count,
    excludedScanlators,
  );

  // Reading moves faster than downloading on a slow source, so consecutive
  // calls overlap; skip chapters an earlier call has already queued.
  const { chapterIds: queuedIds } = backgroundTasks.getDownloadIndex();
  const chapters = following.filter(
    c => !c.isDownloaded && !queuedIds.has(c.id),
  );

  if (chapters.length) {
    enqueueChapterDownloads(novel, chapters);
  }
};

export default function useDownload() {
  const { chapterIds: downloadingChapterIds, novelIds: downloadingNovelIds } =
    useDownloadIndex();

  const downloadChapter = (novel: NovelInfo, chapter: ChapterInfo) =>
    backgroundTasks.enqueue({
      name: 'DOWNLOAD_CHAPTER',
      data: {
        novelName: novel.name,
        novelId: novel.id,
        pluginId: novel.pluginId,
        chapters: [{ chapterId: chapter.id, chapterName: chapter.name }],
      },
    });
  const downloadChapters = enqueueChapterDownloads;
  const resumeDownload = () => backgroundTasks.resumeAll();

  const pauseDownload = () => backgroundTasks.pauseAll();

  const cancelDownload = () => backgroundTasks.cancelByType('DOWNLOAD_CHAPTER');

  return {
    downloadingChapterIds,
    downloadingNovelIds,
    resumeDownload,
    downloadChapter,
    downloadChapters,
    pauseDownload,
    cancelDownload,
    enqueueTasks: backgroundTasks.enqueue,
  };
}

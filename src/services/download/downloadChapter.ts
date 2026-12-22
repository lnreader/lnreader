import * as cheerio from 'cheerio';
import { NOVEL_STORAGE } from '@utils/Storages';
import { Plugin, PluginError } from '@plugins/types';
import { downloadFile } from '@plugins/helpers/fetch';
import { getPlugin } from '@plugins/pluginManager';
import { fetchPluginChapter } from '@services/plugin/fetch';
import { getString } from '@i18n/translations';
import { getChapter } from '@database/queries/ChapterQueries';
import { backgroundDelay as sleep } from '@utils/backgroundDelay';
import { getChapterDownloadCooldownMs } from '@hooks/persisted/useSettings';
import { getNovelById } from '@database/queries/NovelQueries';
import { dbManager } from '@database/db';
import { chapterSchema } from '@database/schema';
import type {
  BackgroundTaskExecutionContext,
  DownloadChapterTask,
  TaskProgressUpdater,
} from '@services/backgroundTasks/contracts';
import NativeFile from '@modules/native-file';
import { eq } from 'drizzle-orm';
import { throwIfOffline } from '@services/backgroundTasks/connectivity';
import {
  checkRunning,
  isRateLimitError,
  runDownloadBatch,
} from './downloadBatch';

const createChapterFolder = async (
  path: string,
  data: {
    pluginId: string;
    novelId: number;
    chapterId: number;
  },
): Promise<string> => {
  const { pluginId, novelId, chapterId } = data;
  const chapterFolder = `${path}/${pluginId}/${novelId}/${chapterId}`;
  await NativeFile.mkdir(chapterFolder);
  const nomediaPath = chapterFolder + '/.nomedia';
  await NativeFile.writeFile(nomediaPath, ',');
  return chapterFolder;
};

const downloadFiles = async (
  html: string,
  plugin: Plugin,
  novelId: number,
  chapterId: number,
  signal: AbortSignal,
): Promise<void> => {
  const folder = await createChapterFolder(NOVEL_STORAGE, {
    pluginId: plugin.id,
    novelId,
    chapterId,
  });
  const loadedCheerio = cheerio.load(html);
  const imgs = loadedCheerio('img').toArray();
  for (let i = 0; i < imgs.length; i++) {
    checkRunning(signal);
    const elem = loadedCheerio(imgs[i]);
    const url = elem.attr('src');
    if (url) {
      const fileurl = `${folder}/${i}.b64.png`;
      try {
        const absoluteURL = new URL(url, plugin.site).href;
        await downloadFile(absoluteURL, fileurl, plugin.imageRequestInit);
        elem.attr('src', 'file://' + fileurl).removeAttr('srcset');
      } catch (e) {
        checkRunning(signal);
        await throwIfOffline();
        if (!elem.attr('alt')) elem.attr('alt', String(e));
      }
    }
  }
  checkRunning(signal);
  await NativeFile.writeFile(folder + '/index.html', loadedCheerio.html());
};

const downloadChapter = async (chapterId: number, signal: AbortSignal) => {
  const chapter = await getChapter(chapterId);
  if (!chapter) {
    throw new Error('Chapter not found with id: ' + chapterId);
  }
  if (chapter.isDownloaded) return 0;
  checkRunning(signal);
  const novel = await getNovelById(chapter.novelId);
  if (!novel) {
    throw new Error('Novel not found for chapter: ' + chapter.name);
  }
  const plugin =
    novel.pluginId === 'local' ? undefined : getPlugin(novel.pluginId);

  let chapterText = '';

  if (novel.pluginId === 'local') {
    const filePath = `${NOVEL_STORAGE}/${novel.pluginId}/${novel.id}/${chapter.id}/index.html`;
    if (await NativeFile.exists(filePath)) {
      chapterText = await NativeFile.readFile(filePath);
    }
  } else {
    if (!plugin) {
      throw new Error(getString('downloadScreen.pluginNotFound'));
    }
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        checkRunning(signal);
        chapterText = await fetchPluginChapter(plugin, chapter.path, signal);
        if (chapterText) break;
      } catch (e) {
        checkRunning(signal);
        // Rate limits are retried once by the batch, with its pause check and backoff.
        if (isRateLimitError(e)) throw e;
        await throwIfOffline();
        const networkError =
          e &&
          typeof e === 'object' &&
          'code' in e &&
          e.code === PluginError.NetworkError;
        if (attempt === 3 || !networkError) throw e;
        await sleep(1000 * attempt, signal);
      }
    }
    if (!chapterText) await throwIfOffline();
  }

  checkRunning(signal);
  if (chapterText && chapterText.length) {
    // Imported files are already available to the translation worker.
    // Only a successful source download should change the download flag.
    if (!plugin) return 0;
    await downloadFiles(chapterText, plugin, novel.id, chapter.id, signal);

    await dbManager.write(async tx => {
      tx.update(chapterSchema)
        .set({ isDownloaded: true })
        .where(eq(chapterSchema.id, chapter.id))
        .run();
    });
  } else {
    throw new Error(getString('downloadScreen.chapterEmptyOrScrapeError'));
  }

  return getChapterDownloadCooldownMs();
};

export const downloadChapters = (
  data: DownloadChapterTask['data'],
  setMeta: TaskProgressUpdater,
  context: BackgroundTaskExecutionContext,
) => runDownloadBatch(data, setMeta, context, downloadChapter);

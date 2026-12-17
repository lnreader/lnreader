import * as cheerio from 'cheerio';
import { NOVEL_STORAGE } from '@utils/Storages';
import { Plugin } from '@plugins/types';
import { downloadFile } from '@plugins/helpers/fetch';
import { getPlugin } from '@plugins/pluginManager';
import { getString } from '@i18n/translations';
import { getChapter } from '@database/queries/ChapterQueries';
import { sleep } from '@utils/sleep';
import { getChapterDownloadCooldownMs } from '@hooks/persisted/useSettings';
import { getNovelById } from '@database/queries/NovelQueries';
import { dbManager } from '@database/db';
import { chapterSchema } from '@database/schema';
import type {
  BackgroundTaskExecutionContext,
  TaskProgressUpdater,
} from '@services/backgroundTasks/contracts';
import NativeFile from '@modules/native-file';
import { eq } from 'drizzle-orm';
import { getMMKVObject } from '@utils/mmkv/mmkv';
import { parseDownloadCheckpoint } from './downloadCheckpoint';
import {
  TRANSLATE_SETTINGS,
  TranslateSettings,
  initialTranslateSettings,
  getProviderApiKey,
} from '@hooks/persisted/useTranslateSettings';
import {
  translateHtml,
  saveTranslationToCache,
  getCachedTranslation,
  TranslateProviderConfig,
  chapterTranslationSemaphore,
} from '@utils/translate';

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
): Promise<string> => {
  const folder = await createChapterFolder(NOVEL_STORAGE, {
    pluginId: plugin.id,
    novelId,
    chapterId,
  });
  const loadedCheerio = cheerio.load(html);
  const imgs = loadedCheerio('img').toArray();
  for (let i = 0; i < imgs.length; i++) {
    const elem = loadedCheerio(imgs[i]);
    const url = elem.attr('src');
    if (url) {
      const fileurl = `${folder}/${i}.b64.png`;
      elem.attr('src', 'file://' + fileurl);
      try {
        const absoluteURL = new URL(url, plugin.site).href;
        await downloadFile(absoluteURL, fileurl, plugin.imageRequestInit);
      } catch (e) {
        elem.attr('alt', String(e));
      }
    }
  }
  const offlineHtml = loadedCheerio.html();
  await NativeFile.writeFile(folder + '/index.html', offlineHtml);
  return offlineHtml;
};

const downloadChapter = async (
  chapterId: number,
  failures?: string[],
  onStateChange?: (state: string) => void,
) => {
  const chapter = await getChapter(chapterId);
  if (!chapter) {
    throw new Error('Chapter not found with id: ' + chapterId);
  }
  const translateSettings =
    getMMKVObject<TranslateSettings>(TRANSLATE_SETTINGS) ??
    initialTranslateSettings;

  let needsTranslation = false;
  if (translateSettings.translateEnabled) {
    const cached = await getCachedTranslation(
      chapter.id,
      translateSettings.translateTargetLanguage,
    );
    needsTranslation = !cached;
  }

  if (chapter.isDownloaded && !needsTranslation) {
    return;
  }
  const novel = await getNovelById(chapter.novelId);
  if (!novel) {
    throw new Error('Novel not found for chapter: ' + chapter.name);
  }
  const plugin = getPlugin(novel.pluginId);

  let chapterText = '';

  // Download Chapter HTML (if not already downloaded)
  if (!chapter.isDownloaded) {
    if (onStateChange) onStateChange('Downloading');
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
          chapterText = await plugin.parseChapter(chapter.path);
          if (chapterText) break;
        } catch (e) {
          if (attempt === 3) throw e;
          await sleep(1000 * attempt);
        }
      }
    }

    if (chapterText && chapterText.length) {
      if (plugin) {
        await downloadFiles(chapterText, plugin, novel.id, chapter.id);
      }

      await dbManager.write(async tx => {
        tx.update(chapterSchema)
          .set({ isDownloaded: true })
          .where(eq(chapterSchema.id, chapter.id))
          .run();
      });
    } else {
      throw new Error(getString('downloadScreen.chapterEmptyOrScrapeError'));
    }
  } else {
    // Already downloaded but needs translation
    const filePath = `${NOVEL_STORAGE}/${novel.pluginId}/${novel.id}/${chapter.id}/index.html`;
    if (await NativeFile.exists(filePath)) {
      chapterText = await NativeFile.readFile(filePath);
    }
  }

  // Translation phase
  if (chapterText && chapterText.length) {
    if (needsTranslation) {
      const providerId = translateSettings.translateProvider ?? 'gtx';

      const isFreeTier = providerId === 'gtx';
      chapterTranslationSemaphore.setMax(isFreeTier ? 1 : 4);

      if (onStateChange) onStateChange('Translating');
      const release = await chapterTranslationSemaphore.lock();
      try {
        const apiKey = getProviderApiKey(providerId);
        const extra: Record<string, string> = {};
        if (providerId === 'deepl') {
          extra.plan = translateSettings.deeplPlan ?? 'free';
        } else if (
          providerId === 'microsoft' &&
          translateSettings.microsoftRegion
        ) {
          extra.region = translateSettings.microsoftRegion;
        }
        const providerConfig: TranslateProviderConfig = {
          providerId,
          apiKey,
          extra,
        };

        let success = false;
        let lastError = null;

        for (let attempt = 1; attempt <= 3; attempt++) {
          try {
            const translatedHtml = await translateHtml(
              chapterText,
              translateSettings.translateTargetLanguage,
              providerConfig,
            );
            await saveTranslationToCache(
              chapter.id,
              translateSettings.translateTargetLanguage,
              translatedHtml,
            );
            success = true;
            break;
          } catch (err) {
            lastError = err;
            if (attempt < 3) {
              await sleep(1000 * attempt);
            }
          }
        }

        if (!success && failures) {
          failures.push(
            `Translation failed for ${chapter.name}: ${
              lastError instanceof Error ? lastError.message : String(lastError)
            }`,
          );
        }
      } finally {
        release();
      }
    }

    await sleep(getChapterDownloadCooldownMs());
  }
};

export const downloadChapters = async (
  {
    chapters,
  }: {
    novelName: string;
    chapters: { chapterId: number; chapterName: string }[];
  },
  setMeta: TaskProgressUpdater,
  context: BackgroundTaskExecutionContext,
) => {
  if (!chapters.length) return;

  const checkpoint = parseDownloadCheckpoint(
    context.checkpoint,
    chapters.length,
  );
  const failures = [...checkpoint.failures];

  for (let index = checkpoint.nextIndex; index < chapters.length; index++) {
    const chapter = chapters[index];
    setMeta(meta => ({
      ...meta,
      isRunning: true,
      progress: index / chapters.length,
      progressText: `${index + 1}/${chapters.length} · ${chapter.chapterName}`,
    }));

    try {
      await downloadChapter(chapter.chapterId, failures, state => {
        setMeta(meta => ({
          ...meta,
          progressText: `${index + 1}/${chapters.length} · [${state}] ${
            chapter.chapterName
          }`,
        }));
      });
    } catch (error) {
      failures.push(
        `${chapter.chapterName}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }

    await context.updateCheckpoint(
      JSON.stringify({ nextIndex: index + 1, failures }),
    );
  }

  // Always reset the semaphore so no stale locks block future tasks
  chapterTranslationSemaphore.reset();

  setMeta(meta => ({
    ...meta,
    progress: 1,
    isRunning: false,
  }));

  if (failures.length) {
    throw new Error(
      `${failures.length} of ${
        chapters.length
      } chapters failed: ${failures.join('; ')}`,
    );
  }
};

import { useCallback, useState } from 'react';
import { ConfirmationDialog } from '@components';
import {
  getAllNovelChapters,
  getUnreadNovelChapters,
} from '@database/queries/ChapterQueries';
import type { NovelInfo } from '@database/types';
import { getString } from '@i18n/translations';
import { backgroundTasks } from '@services/backgroundTasks';
import { clearNovelTranslationCache } from '@services/translate/translationCache';
import { showToast } from '@utils/showToast';

export function useNovelTranslations(novel: NovelInfo | undefined) {
  const [clearNovelId, setClearNovelId] = useState<number>();
  const askToClear = useCallback(() => setClearNovelId(novel?.id), [novel?.id]);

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

  const clearDialog = novel && clearNovelId === novel.id && (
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
  );

  return { translateChapters, askToClear, clearDialog };
}

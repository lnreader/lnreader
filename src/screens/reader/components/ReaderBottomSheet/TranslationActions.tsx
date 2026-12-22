import { useState } from 'react';
import { ConfirmationDialog, List } from '@components';
import { useTheme } from '@hooks/persisted';
import { getString } from '@i18n/translations';
import {
  clearChapterTranslationCache,
  clearTranslationCache,
} from '@services/translate/translationCache';
import { showToast } from '@utils/showToast';

interface Props {
  novel: { id: number; pluginId: string };
  chapterId?: number;
  enabled: boolean;
  getChapter: () => Promise<unknown>;
}

export function TranslationActions({
  novel,
  chapterId,
  enabled,
  getChapter,
}: Props) {
  const theme = useTheme();
  const [scope, setScope] = useState<'chapter' | 'all'>();
  const [loading, setLoading] = useState(false);

  async function loadTranslation() {
    if (loading || !chapterId || !enabled) return;
    setLoading(true);
    try {
      await getChapter();
    } catch {
      showToast(getString('translation.failed'));
    } finally {
      setLoading(false);
    }
  }

  async function clearSaved() {
    try {
      if (scope === 'chapter' && chapterId) {
        await clearChapterTranslationCache({
          novelId: novel.id,
          pluginId: novel.pluginId,
          chapterId,
        });
        showToast(getString('translation.chapterCleared'));
      } else if (scope === 'all') {
        await clearTranslationCache();
        showToast(getString('translation.allCleared'));
      }
    } catch {
      showToast(getString('translation.clearFailed'));
    }
  }

  const chapterTitle = getString('translation.clearChapterTranslation');
  const allTitle = getString('translation.clearTranslationCache');
  return (
    <>
      <List.SubHeader theme={theme}>
        {getString('translation.advanced')}
      </List.SubHeader>
      {enabled && (
        <List.Item
          theme={theme}
          title={
            loading
              ? getString('translation.loadingChapter')
              : getString('translation.loadChapter')
          }
          description={getString('translation.loadChapterHint')}
          disabled={!chapterId || loading}
          onPress={loadTranslation}
        />
      )}
      <List.Item
        theme={theme}
        title={chapterTitle}
        disabled={!chapterId || loading}
        onPress={() => setScope('chapter')}
      />
      <List.Item
        theme={theme}
        title={allTitle}
        disabled={loading}
        onPress={() => setScope('all')}
      />
      {scope && (
        <ConfirmationDialog
          visible
          title={scope === 'chapter' ? chapterTitle : allTitle}
          message={
            (scope === 'chapter'
              ? getString('translation.confirmClearChapter')
              : getString('translation.confirmClearAll')) +
            '\n\n' +
            getString('translation.clearWarning')
          }
          confirmLabel={getString('common.clear')}
          onDismiss={() => setScope(undefined)}
          onConfirm={clearSaved}
        />
      )}
    </>
  );
}

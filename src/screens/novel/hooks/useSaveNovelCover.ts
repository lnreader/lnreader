import { useCallback } from 'react';

import { NovelInfo } from '@database/types';
import { getString } from '@i18n/translations';
import { saveImage, sanitizeFileName } from '@utils/saveImage';
import { showToast } from '@utils/showToast';

export const useSaveNovelCover = (novel: NovelInfo | undefined) =>
  useCallback(async () => {
    if (!novel?.cover) {
      showToast(
        getString(
          novel ? 'novelScreen.noCoverFound' : 'novelScreen.coverNotSaved',
        ),
      );
      return;
    }

    try {
      const saved = await saveImage({
        uri: novel.cover,
        baseName: `${sanitizeFileName(novel.name)}_${novel.id}`,
      });
      showToast(
        getString(
          saved ? 'novelScreen.coverSaved' : 'novelScreen.coverNotSaved',
        ),
      );
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error));
    }
  }, [novel]);

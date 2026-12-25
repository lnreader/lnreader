import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { useNavigation } from '@react-navigation/native';

import { Dialog, RadioButton } from '@components';
import { getChaptersByIds } from '@database/queries/ChapterQueries';
import type { ChapterInfo, NovelInfo } from '@database/types';
import { useTheme } from '@hooks/persisted';
import { useNovelTranslationSettings } from '@hooks/persisted/useNovelTranslationSettings';
import { useTranslationSettings } from '@hooks/persisted/useTranslationSettings';
import { getString } from '@i18n/translations';
import NativeFile from '@modules/native-file';
import type { NovelScreenProps } from '@navigators/types';
import { isEmptyChapterHtml } from '@screens/reader/utils/emptyChapter';
import { sanitizeChapterText } from '@screens/reader/utils/sanitizeChapterText';
import { PROVIDER_LABELS } from '@screens/settings/SettingsTranslationScreen/providerMeta';
import { backgroundTasks } from '@services/backgroundTasks';
import {
  chapterFolderPath,
  configForOrigin,
  hasTranslatedChapter,
  languageLabel,
  providerOrigin,
  segmentHtml,
  translationProblem,
  type TranslationOrigin,
} from '@services/translation';
import { getErrorMessage } from '@utils/error';
import { showToast } from '@utils/showToast';

const ORIGINS: TranslationOrigin[] = ['offline', 'online'];

const inReadingOrder = (chapters: ChapterInfo[]) =>
  [...chapters].sort(
    (a, b) =>
      (Number(a.page) || 0) - (Number(b.page) || 0) ||
      (a.position ?? 0) - (b.position ?? 0),
  );

/**
 * The chapter on the device to check an offline run with: the first that still
 * needs translating, or the first of all when every one is translated already.
 */
const findSampleChapter = async (
  novel: NovelInfo,
  chapters: ChapterInfo[],
  targetLang: string,
): Promise<ChapterInfo | undefined> => {
  let pending = false;
  for (const chapter of chapters) {
    const translated = await hasTranslatedChapter(
      { pluginId: novel.pluginId, novelId: novel.id, chapterId: chapter.id },
      targetLang,
      'offline',
    );
    if (!translated) {
      if (chapter.isDownloaded) {
        return chapter;
      }
      pending = true;
    }
  }
  return pending
    ? undefined
    : chapters.find(({ isDownloaded }) => isDownloaded);
};

/** Its paragraphs, as the translation job would see them. */
const readSample = async (
  novel: NovelInfo,
  chapters: ChapterInfo[],
  targetLang: string,
): Promise<string[] | undefined> => {
  const chapter = await findSampleChapter(novel, chapters, targetLang);
  if (!chapter) {
    return undefined;
  }
  try {
    const raw = await NativeFile.readFile(
      `${chapterFolderPath({
        pluginId: novel.pluginId,
        novelId: novel.id,
        chapterId: chapter.id,
      })}/index.html`,
    );
    const html = sanitizeChapterText(
      novel.pluginId,
      novel.name,
      chapter.name,
      raw,
    );
    return isEmptyChapterHtml(html) ? undefined : segmentHtml(html).segments;
  } catch {
    return undefined;
  }
};

interface TranslateChaptersModalProps {
  novel: NovelInfo;
  chapterIds: number[];
  hideModal: () => void;
  /** Called once the job is queued, to leave selection mode. */
  onQueued: () => void;
}

/** Asks how to translate the selected chapters, then queues them as one job. */
const TranslateChaptersModal = ({
  novel,
  chapterIds,
  hideModal,
  onQueued,
}: TranslateChaptersModalProps) => {
  const theme = useTheme();
  const { navigate } = useNavigation<NovelScreenProps['navigation']>();
  const {
    config,
    onlineConfig,
    targetLang: globalTargetLang,
  } = useTranslationSettings();
  const { targetLang: novelTargetLang } = useNovelTranslationSettings(novel.id);
  const targetLang = novelTargetLang ?? globalTargetLang;

  const [origin, setOrigin] = useState(() => providerOrigin(config.provider));
  /** The last finished check; it only counts for the option it was made for. */
  const [checked, setChecked] = useState<{
    origin: TranslationOrigin;
    problem?: string;
  }>();
  const [queueing, setQueueing] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const check = async () => {
      const sample =
        origin === 'offline'
          ? await readSample(
              novel,
              inReadingOrder(await getChaptersByIds(chapterIds)),
              targetLang,
            )
          : undefined;
      return translationProblem(
        origin,
        { config, onlineConfig },
        targetLang,
        sample,
      );
    };
    check()
      .catch(getErrorMessage)
      .then(problem => {
        if (!cancelled) {
          setChecked({ origin, problem });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [origin, novel, chapterIds, config, onlineConfig, targetLang]);

  const checking = checked?.origin !== origin;
  const problem = checking ? undefined : checked.problem;

  const queue = async () => {
    setQueueing(true);
    try {
      const chapters = inReadingOrder(await getChaptersByIds(chapterIds));
      backgroundTasks.enqueue({
        name: 'TRANSLATE_NOVEL',
        data: {
          novelId: novel.id,
          novelName: novel.name,
          pluginId: novel.pluginId,
          targetLang,
          origin,
          chapters: chapters.map(chapter => ({
            chapterId: chapter.id,
            chapterName: chapter.name,
            chapterPath: chapter.path,
          })),
        },
      });
      showToast(
        getString('novelTranslation.queued', { count: chapters.length }),
      );
      onQueued();
    } catch (error) {
      showToast(getErrorMessage(error));
      setQueueing(false);
    }
  };

  const openSettings = useCallback(() => {
    hideModal();
    navigate('MoreStack', {
      screen: 'SettingsStack',
      params: {
        screen:
          origin === 'offline' ? 'TranslationModels' : 'TranslationSettings',
      },
    });
  }, [hideModal, navigate, origin]);

  const online = configForOrigin({ config, onlineConfig }, 'online');
  const optionLabel: Record<TranslationOrigin, string> = {
    offline: `${getString('translateChapters.offline')}\n${getString(
      'translateChapters.offlineDesc',
    )}`,
    online: online
      ? `${getString('translateChapters.online')}\n${getString(
          'translateChapters.onlineDesc',
          { provider: PROVIDER_LABELS[online.provider] },
        )}`
      : getString('translateChapters.online'),
  };

  return (
    <Dialog.Root visible onDismiss={hideModal}>
      <Dialog.Header>
        <Dialog.Title>{getString('translateChapters.title')}</Dialog.Title>
        <Dialog.Description>
          {getString('translateChapters.description', {
            count: chapterIds.length,
            language: languageLabel(targetLang),
          })}
        </Dialog.Description>
      </Dialog.Header>
      <Dialog.Content>
        {ORIGINS.map(value => (
          <RadioButton
            key={value}
            label={optionLabel[value]}
            status={origin === value}
            onPress={() => setOrigin(value)}
            theme={theme}
          />
        ))}
        <Text
          style={[
            styles.note,
            { color: problem ? theme.error : theme.onSurfaceVariant },
          ]}
        >
          {problem ?? getString('translateChapters.skipsExisting')}
        </Text>
      </Dialog.Content>
      <Dialog.Actions>
        <Dialog.Action onPress={hideModal}>
          {getString('common.cancel')}
        </Dialog.Action>
        {problem ? (
          <Dialog.Action onPress={openSettings}>
            {getString('translateChapters.openSettings')}
          </Dialog.Action>
        ) : (
          <Dialog.Action
            onPress={() => void queue()}
            disabled={checking || queueing}
          >
            {getString(
              // The label Google asks for on a button that uses its engine.
              origin === 'offline'
                ? 'translateChapters.startOffline'
                : 'translateChapters.start',
            )}
          </Dialog.Action>
        )}
      </Dialog.Actions>
    </Dialog.Root>
  );
};

export default TranslateChaptersModal;

const styles = StyleSheet.create({
  note: {
    fontSize: 13,
    lineHeight: 18,
    paddingHorizontal: 16,
    paddingTop: 8,
  },
});

import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { useNavigation } from '@react-navigation/native';

import { Dialog } from '@components';
import { getChaptersByIds } from '@database/queries/ChapterQueries';
import type { ChapterInfo, NovelInfo } from '@database/types';
import { useTheme } from '@hooks/persisted';
import { useNovelTranslationSettings } from '@hooks/persisted/useNovelTranslationSettings';
import { useTranslationSettings } from '@hooks/persisted/useTranslationSettings';
import { getString } from '@i18n/translations';
import type { NovelScreenProps } from '@navigators/types';
import { PROVIDER_LABELS } from '@screens/settings/SettingsTranslationScreen/providerMeta';
import { backgroundTasks } from '@services/backgroundTasks';
import { languageLabel, translationProblem } from '@services/translation';
import { getErrorMessage } from '@utils/error';
import { showToast } from '@utils/showToast';

const inReadingOrder = (chapters: ChapterInfo[]) =>
  [...chapters].sort(
    (a, b) =>
      (Number(a.page) || 0) - (Number(b.page) || 0) ||
      (a.position ?? 0) - (b.position ?? 0),
  );

interface TranslateChaptersModalProps {
  novel: NovelInfo;
  chapterIds: number[];
  hideModal: () => void;
  /** Called once the job is queued, to leave selection mode. */
  onQueued: () => void;
}

/** Confirms translating the selected chapters, then queues them as one job. */
const TranslateChaptersModal = ({
  novel,
  chapterIds,
  hideModal,
  onQueued,
}: TranslateChaptersModalProps) => {
  const theme = useTheme();
  const { navigate } = useNavigation<NovelScreenProps['navigation']>();
  const { config, targetLang: globalTargetLang } = useTranslationSettings();
  const { targetLang: novelTargetLang } = useNovelTranslationSettings(novel.id);
  const targetLang = novelTargetLang ?? globalTargetLang;

  /** The answer of the last finished check. */
  const [checked, setChecked] = useState<{ problem?: string }>();
  const [queueing, setQueueing] = useState(false);

  useEffect(() => {
    let cancelled = false;
    translationProblem(config)
      .catch(getErrorMessage)
      .then(problem => {
        if (!cancelled) {
          setChecked({ problem });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [config]);

  const problem = checked?.problem;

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
      params: { screen: 'TranslationSettings' },
    });
  }, [hideModal, navigate]);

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
        <Text style={[styles.note, { color: theme.onSurface }]}>
          {getString('translateChapters.onlineDesc', {
            provider: PROVIDER_LABELS[config.provider],
          })}
        </Text>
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
            disabled={!checked || queueing}
          >
            {getString('translateChapters.start')}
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

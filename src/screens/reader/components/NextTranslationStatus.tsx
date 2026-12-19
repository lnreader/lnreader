import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { Icon } from 'react-native-paper';
import type { ChapterInfo, NovelInfo } from '@database/types';
import { useTheme, useTranslateSettings } from '@hooks/persisted';
import { useBackgroundTasks } from '@hooks/persisted/useBackgroundTasks';
import { useOffline } from '@hooks/useOffline';
import { getString } from '@i18n/translations';
import { backgroundTasks } from '@services/backgroundTasks/backgroundTasks';
import {
  findChapterTask,
  getProcessedChapterCount,
} from '@services/backgroundTasks/taskDefinitions';
import {
  findCachedTranslation,
  observeChapterTranslation,
  translationKey,
} from '@services/translate/translationCache';

export default function NextTranslationStatus({
  novel,
  chapter,
}: {
  novel: Pick<NovelInfo, 'id' | 'name' | 'pluginId'>;
  chapter: Pick<ChapterInfo, 'id' | 'name' | 'isDownloaded'>;
}) {
  const theme = useTheme();
  const offline = useOffline();
  const { translateTargetLanguage, translateProvider } = useTranslateSettings();
  const [ready, setReady] = useState<boolean>();
  const state = useBackgroundTasks(tasks => {
    const item = findChapterTask(
      tasks,
      chapter.id,
      !!chapter.isDownloaded || novel.pluginId === 'local',
    );
    if (!item) {
      return tasks.some(task => task.state === 'paused')
        ? 'nextPaused'
        : undefined;
    }
    if (item.state === 'paused') return 'nextPaused';
    if (item.state !== 'running') return 'nextQueued';
    if (
      item.task.name === 'DOWNLOAD_CHAPTER' &&
      item.task.data.chapters.findIndex(
        entry => entry.chapterId === chapter.id,
      ) >= getProcessedChapterCount(item)
    ) {
      return 'nextDownloading';
    }
    return 'nextTranslating';
  });

  useEffect(() => {
    let request = 0;
    const key = translationKey(novel, chapter.id, {
      translateTargetLanguage,
      translateProvider,
    });
    const refresh = () => {
      const current = ++request;
      void findCachedTranslation(key).then(hit => {
        if (current === request) setReady(!!hit);
      });
    };
    const unsubscribe = observeChapterTranslation(chapter.id, refresh);
    refresh();
    return () => {
      request++;
      unsubscribe();
    };
  }, [novel, chapter.id, translateTargetLanguage, translateProvider]);

  if (ready === undefined && !state) return null;
  const retry = !ready && !state;
  const label = ready
    ? 'nextReady'
    : offline && state && state !== 'nextPaused'
      ? 'waitingForConnection'
      : (state ?? 'nextRetry');
  const color = ready || retry ? theme.primary : theme.onSurfaceVariant;
  return (
    <Pressable
      disabled={!retry}
      accessibilityRole={retry ? 'button' : 'text'}
      style={styles.status}
      onPress={() =>
        void backgroundTasks
          .enqueueNextTranslation(novel, chapter)
          .catch(() => {})
      }
    >
      <Icon
        source={
          ready ? 'check-circle-outline' : retry ? 'refresh' : 'translate'
        }
        color={color}
        size={18}
      />
      <Text style={[styles.text, { color }]}>
        {getString(`translation.${label}`)}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  status: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    gap: 8,
  },
  text: { flexShrink: 1, fontSize: 14, fontWeight: '500' },
});

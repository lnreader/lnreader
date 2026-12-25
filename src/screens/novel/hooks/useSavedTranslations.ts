import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';

import type { ChapterInfo, NovelInfo } from '@database/types';
import { useBackgroundTasks } from '@hooks/persisted/useBackgroundTasks';
import { useNovelTranslationSettings } from '@hooks/persisted/useNovelTranslationSettings';
import { useTranslationSettings } from '@hooks/persisted/useTranslationSettings';
import { getTranslationProgressKey } from '@services/backgroundTasks/taskDefinitions';
import {
  listSavedTranslations,
  type TranslationOrigin,
} from '@services/translation';

type SavedTranslations = ReadonlyMap<number, TranslationOrigin[]>;

const NO_TRANSLATIONS: SavedTranslations = new Map();
const NO_NOVEL_ID = -1;

const sameTranslations = (a: SavedTranslations, b: SavedTranslations) => {
  if (a.size !== b.size) {
    return false;
  }
  for (const [id, origins] of b) {
    if (a.get(id)?.join() !== origins.join()) {
      return false;
    }
  }
  return true;
};

/**
 * Which chapters of the novel have a saved translation into its target
 * language. The files are the only record, so this reads them again whenever
 * they may have changed: on focus, as a translation task progresses, and when
 * downloads (whose folders hold the translations) are deleted.
 *
 * Does nothing while translation is off. The same map is returned until its
 * contents change.
 */
export const useSavedTranslations = (
  novel: Pick<NovelInfo, 'id' | 'pluginId'> | undefined,
  chapters: readonly ChapterInfo[],
): SavedTranslations => {
  const novelId = novel?.id ?? NO_NOVEL_ID;
  const pluginId = novel?.pluginId;
  const { enabled, targetLang: defaultTargetLang } = useTranslationSettings();
  const { targetLang = defaultTargetLang } =
    useNovelTranslationSettings(novelId);
  const progressKey = useBackgroundTasks(tasks =>
    enabled ? getTranslationProgressKey(tasks, novelId) : '',
  );

  // What a scan was made for, so one novel or language never shows another's.
  const scope =
    enabled && pluginId ? `${pluginId}/${novelId}/${targetLang}` : undefined;
  const [saved, setSaved] = useState({
    scope,
    translations: NO_TRANSLATIONS,
  });

  const focused = useRef(false);
  const scan = useRef<() => void>(() => {});

  useEffect(() => {
    if (!scope || !pluginId) {
      return;
    }
    let active = true;
    let running = false;
    let again = false;
    // One scan at a time: a task can progress faster than a long novel is
    // scanned, and only the latest state of the disk matters.
    const run = async () => {
      if (!focused.current) {
        return;
      }
      if (running) {
        again = true;
        return;
      }
      running = true;
      do {
        again = false;
        try {
          const translations = await listSavedTranslations(
            pluginId,
            novelId,
            targetLang,
          );
          if (active) {
            setSaved(previous =>
              previous.scope === scope &&
              sameTranslations(previous.translations, translations)
                ? previous
                : { scope, translations },
            );
          }
        } catch {
          // The marks are informational; keep the last ones that could be read.
        }
      } while (active && again);
      running = false;
    };
    scan.current = run;
    void run();
    return () => {
      active = false;
      scan.current = () => {};
    };
  }, [scope, pluginId, novelId, targetLang]);

  useEffect(() => {
    scan.current();
  }, [progressKey]);

  const downloadedIds = useRef<ReadonlySet<number>>(new Set());
  useEffect(() => {
    if (!scope) {
      return;
    }
    const previous = downloadedIds.current;
    const current = new Set<number>();
    for (const chapter of chapters) {
      if (chapter.isDownloaded) {
        current.add(chapter.id);
      }
    }
    downloadedIds.current = current;
    for (const id of previous) {
      if (!current.has(id)) {
        scan.current();
        return;
      }
    }
  }, [scope, chapters]);

  // Last, so that the first scan is the one focus asks for.
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      scan.current();
      return () => {
        focused.current = false;
      };
    }, []),
  );

  return scope !== undefined && saved.scope === scope
    ? saved.translations
    : NO_TRANSLATIONS;
};

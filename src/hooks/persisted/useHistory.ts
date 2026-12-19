import { useCallback, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';

import { History } from '@database/types';

import {
  deleteAllHistory,
  deleteChapterHistory,
  deleteNovelHistory,
  getHistoryFromDb,
} from '@database/queries/HistoryQueries';
import { parseChapterNumber } from '@utils/parseChapterNumber';

const useHistory = ({
  enabled = true,
  limit,
}: { enabled?: boolean; limit?: number } = {}) => {
  const [isLoading, setIsLoading] = useState(true);
  const [history, setHistory] = useState<History[]>([]);
  const [error, setError] = useState<string>();

  const getHistory = useCallback(
    (shouldApply: () => boolean = () => true) =>
      getHistoryFromDb(limit)
        .then(res => {
          if (!shouldApply()) return;
          setError(undefined);
          setHistory(
            res.map(localHistory => {
              return {
                ...localHistory,
                chapterNumber: localHistory.chapterNumber
                  ? localHistory.chapterNumber
                  : parseChapterNumber(
                      localHistory.novelName,
                      localHistory.name,
                    ),
              };
            }),
          );
        })
        .catch((err: Error) => {
          if (shouldApply()) setError(err.message);
        })
        .finally(() => {
          if (shouldApply()) setIsLoading(false);
        }),
    [limit],
  );

  const clearAllHistory = async () => {
    await deleteAllHistory();
    await getHistory();
  };

  const removeChapterFromHistory = async (chapterId: number) => {
    await deleteChapterHistory(chapterId);
    await getHistory();
  };

  const removeNovelFromHistory = async (novelId: number) => {
    await deleteNovelHistory(novelId);
    await getHistory();
  };

  useFocusEffect(
    useCallback(() => {
      if (!enabled) return;
      let active = true;
      if (limit !== undefined) setIsLoading(true);
      void getHistory(() => active);
      return () => {
        active = false;
      };
    }, [enabled, getHistory, limit]),
  );

  return {
    isLoading: enabled && isLoading,
    history,
    error,
    removeChapterFromHistory,
    removeNovelFromHistory,
    clearAllHistory,
  };
};

export default useHistory;

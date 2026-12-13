import { useCallback, useState } from 'react';
import { getUpdatedOverviewFromDb } from '@database/queries/ChapterQueries';

import { UpdateOverview } from '@database/types';
import { useMMKVBoolean, useMMKVString } from 'react-native-mmkv';
import dayjs from 'dayjs';

export const SHOW_LAST_UPDATE_TIME = 'SHOW_LAST_UPDATE_TIME';
export const LAST_UPDATE_TIME = 'LAST_UPDATE_TIME';

export const useLastUpdate = () => {
  const [showLastUpdateTime = true, setShowLastUpdateTime] = useMMKVBoolean(
    SHOW_LAST_UPDATE_TIME,
  );
  const [lastUpdateTime, setLastUpdateTime] = useMMKVString(LAST_UPDATE_TIME);
  return {
    lastUpdateTime,
    showLastUpdateTime,
    setLastUpdateTime,
    setShowLastUpdateTime,
  };
};

export const useUpdates = () => {
  const [updatesOverview, setUpdatesOverview] = useState<UpdateOverview[]>([]);

  const { lastUpdateTime, showLastUpdateTime, setLastUpdateTime } =
    useLastUpdate();
  const [error, setError] = useState('');

  const getUpdates = useCallback(async () => {
    try {
      const result = await getUpdatedOverviewFromDb();
      setUpdatesOverview(result);
      setError('');

      if (result.length) {
        if (
          !lastUpdateTime ||
          dayjs(lastUpdateTime).isBefore(dayjs(result[0].updateDate))
        ) {
          setLastUpdateTime(result[0].updateDate);
        }
      }
    } catch (updateError) {
      setError(
        updateError instanceof Error
          ? updateError.message
          : String(updateError),
      );
    }
  }, [lastUpdateTime, setLastUpdateTime]);

  return {
    updatesOverview,
    getUpdates,
    lastUpdateTime,
    showLastUpdateTime,
    error,
  };
};

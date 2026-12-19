import { useCallback, useRef, useState } from 'react';
import { getErrorMessage } from '@utils/error';
import { showToast } from '@utils/showToast';
import {
  useLibraryActions,
  useNovelInLibrary,
} from '@components/Context/LibraryContext';

export const useLibraryToggle = (pluginId: string) => {
  const novelInLibrary = useNovelInLibrary();
  const { switchNovelToLibrary } = useLibraryActions();
  const pending = useRef(new Set<string>());
  const [pendingPaths, setPendingPaths] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  const toggleNovel = async (path: string) => {
    const key = JSON.stringify([pluginId, path]);
    if (pending.current.has(key)) return;
    pending.current.add(key);
    setPendingPaths(new Set(pending.current));

    try {
      await switchNovelToLibrary(path, pluginId);
    } catch (error) {
      showToast(getErrorMessage(error));
    } finally {
      pending.current.delete(key);
      setPendingPaths(new Set(pending.current));
    }
  };

  const isPending = useCallback(
    (path: string) => pendingPaths.has(JSON.stringify([pluginId, path])),
    [pendingPaths, pluginId],
  );
  return { novelInLibrary, isPending, toggleNovel };
};

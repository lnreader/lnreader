import { backgroundTasks } from '@services/backgroundTasks';
import { DocumentPickerResult } from 'expo-document-picker';
import { useCallback } from 'react';

export default function useImport() {
  const importNovel = useCallback((pickedNovel: DocumentPickerResult) => {
    if (pickedNovel.canceled) return;
    backgroundTasks.enqueue({
      name: 'IMPORT_EPUB',
      data: {
        files: pickedNovel.assets.map(asset => ({
          filename: asset.name,
          uri: asset.uri,
        })),
      },
    });
  }, []);
  const resumeImport = () => backgroundTasks.resumeAll();

  const pauseImport = () => backgroundTasks.pauseAll();

  const cancelImport = () => backgroundTasks.cancelByType('IMPORT_EPUB');

  return {
    importNovel,
    resumeImport,
    pauseImport,
    cancelImport,
  };
}

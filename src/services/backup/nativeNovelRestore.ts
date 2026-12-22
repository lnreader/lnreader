import NativeBackupRestore, {
  type RestoredNovelFile,
} from '@modules/native-backup-restore';
import { db, dbManager } from '@database/db';
import {
  getNativeRestorePlan,
  notifyNovelsRestored,
} from '@database/queries/NovelQueries';
import type { BackupSource } from './backupSource';

export type CoverFile = {
  /** Relative to the backup's root. */
  path: string;
  destination: string;
};

export type NativeNovelRestore = {
  /** Restores the next files, in order; empty when none are left. */
  next(): Promise<RestoredNovelFile[]>;
  /** Puts covers in place and resolves to how many failed. */
  takeCovers(covers: CoverFile[]): Promise<number>;
  close(): Promise<void>;
};

/**
 * Starts restoring a backup's novel files in native code, which reads, parses
 * and writes them without passing chapters through JavaScript. Resolves to
 * undefined, with nothing written, where that is not possible; the caller then
 * restores them itself.
 */
export const openNativeNovelRestore = async (
  { location }: BackupSource,
  files: string[],
  withChapterIds: boolean,
): Promise<NativeNovelRestore | undefined> => {
  if (!NativeBackupRestore) {
    return undefined;
  }
  let handle: number;
  try {
    const databasePath = db.getDbPath();
    const plan = JSON.stringify(getNativeRestorePlan());
    handle =
      'archive' in location
        ? await NativeBackupRestore.openFromArchive(
            location.archive,
            files,
            databasePath,
            plan,
            withChapterIds,
          )
        : await NativeBackupRestore.openFromFolder(
            location.folder,
            files,
            databasePath,
            plan,
            withChapterIds,
          );
  } catch {
    return undefined;
  }
  return {
    next: () =>
      dbManager.runExclusive(() => NativeBackupRestore!.restoreNext(handle)),
    takeCovers: async covers =>
      (
        await NativeBackupRestore!.takeCovers(
          handle,
          covers.map(({ path }) => path),
          covers.map(({ destination }) => destination),
        )
      ).length,
    close: async () => {
      await NativeBackupRestore!.close(handle);
      // The novels are in place whether or not open screens hear about them.
      await notifyNovelsRestored().catch(() => {});
    },
  };
};

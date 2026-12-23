import { requireOptionalNativeModule } from 'expo-modules-core';

/** What became of one novel file of a backup. */
export type RestoredNovelFile = {
  /** Null when the file could not be read or is not a novel. */
  pluginId: string | null;
  path: string | null;
  backupNovelId: number | null;
  /** Null when the novel failed; it was then rolled back alone. */
  restoredNovelId: number | null;
  hasStoredCover: boolean;
  hasReadTime: boolean;
  /** Both only when asked for with `withChapterIds`, in the same order. */
  backupChapterIds: number[] | null;
  restoredChapterIds: number[] | null;
};

type NativeBackupRestoreModule = {
  /**
   * Prepares restoring `files` of an archive opened with
   * NativeZipArchive.openArchive into the database at `databasePath`.
   * `plan` comes from getNativeRestorePlan.
   */
  openFromArchive(
    archive: number,
    files: string[],
    databasePath: string,
    plan: string,
    withChapterIds: boolean,
  ): Promise<number>;
  openFromFolder(
    folder: string,
    files: string[],
    databasePath: string,
    plan: string,
    withChapterIds: boolean,
  ): Promise<number>;
  /**
   * Restores the next files in one transaction, in order. Resolves to an
   * empty list when none are left. The caller must keep the app from writing
   * to the database meanwhile.
   */
  restoreNext(handle: number): Promise<RestoredNovelFile[]>;
  /**
   * Puts the files at `paths` in the backup at `destinations`, and resolves to
   * the indexes of those that failed. Files the backup does not have are
   * skipped. Of several with one destination, the last one wins.
   */
  takeCovers(
    handle: number,
    paths: string[],
    destinations: string[],
  ): Promise<number[]>;
  close(handle: number): Promise<void>;
};

/** Null where there is no native implementation (iOS). */
export default requireOptionalNativeModule<NativeBackupRestoreModule>(
  'NativeBackupRestore',
);

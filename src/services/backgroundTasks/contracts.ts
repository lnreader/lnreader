import type { TranslationKey } from '@services/translate/translationCache';
import type { DriveFile } from '@api/drive/types';
import type { NovelInfo } from '@database/types';
import type { NativeBackgroundTaskRecord } from '@modules/native-background-tasks';
import type {
  EpubExportChapter,
  EpubExportMetadata,
} from '@modules/nitro-epub';
import type { BackupOptions } from '@services/backup/options';

export type SelfHostData = {
  host: string;
  backupFolder: string;
  options?: BackupOptions;
};

export type WebDavBackupData = {
  backupName: string;
  options?: BackupOptions;
  configVersion: number;
};

export type WebDavRestoreData = {
  remotePath: string;
  configVersion: number;
};

export type S3BackupData = {
  backupName: string;
  options?: BackupOptions;
  configVersion: number;
};

export type S3RestoreData = {
  objectKey: string;
  configVersion: number;
};

export type DriveBackupData =
  | DriveFile
  | {
      backupFolder: DriveFile;
      options?: BackupOptions;
    };

export type MigrationNovelPreference = 'current' | 'destination';

export type MigrationNovelOptions = {
  cover: MigrationNovelPreference;
  metadata: MigrationNovelPreference;
  redownloadChapters: boolean;
};

export type MigrateNovelData = {
  pluginId: string;
  fromNovel: NovelInfo;
  toNovelPath: string;
  /**
   * Optional for compatibility with migration tasks queued before review
   * options were introduced.
   */
  options?: MigrationNovelOptions;
};

export type EpubImportFile = {
  filename: string;
  uri: string;
};

export type EpubExportData = {
  novelName: string;
  metadata: EpubExportMetadata;
  chapters: EpubExportChapter[];
  translation?: Pick<TranslationKey, 'pluginId' | 'language' | 'provider'> & {
    mode?: 'dual' | 'translated';
  };
  destinationUri: string;
  fileName: string;
};

export type ChapterDownload = {
  chapterId: number;
  chapterName: string;
  novelId?: number;
};

export type BackgroundTask =
  | { name: 'IMPORT_EPUB'; data: { files: EpubImportFile[] } }
  | { name: 'EXPORT_EPUB'; data: EpubExportData }
  | {
      name: 'UPDATE_LIBRARY';
      data?: { categoryId?: number; categoryName?: string };
    }
  | { name: 'DRIVE_BACKUP'; data: DriveBackupData }
  | { name: 'DRIVE_RESTORE'; data: DriveFile }
  | { name: 'SELF_HOST_BACKUP'; data: SelfHostData }
  | { name: 'SELF_HOST_RESTORE'; data: SelfHostData }
  | { name: 'WEBDAV_BACKUP'; data: WebDavBackupData }
  | { name: 'WEBDAV_RESTORE'; data: WebDavRestoreData }
  | { name: 'S3_BACKUP'; data: S3BackupData }
  | { name: 'S3_RESTORE'; data: S3RestoreData }
  | {
      name: 'LOCAL_BACKUP';
      data: {
        destinationUri: string;
        options?: BackupOptions;
        automatic?: boolean;
      };
    }
  | { name: 'LOCAL_RESTORE'; data: { sourceUri: string } }
  | { name: 'MIGRATE_NOVEL'; data: MigrateNovelData }
  | {
      name: 'TRANSLATE_NOVEL';
      data: {
        novelId: number;
        novelName: string;
        chapterIds: number[];
      };
    }
  | DownloadChapterTask;

export type DownloadChapterTask = {
  name: 'DOWNLOAD_CHAPTER';
  data: {
    novelName: string;
    readAhead?: boolean;
    /**
     * Optional for compatibility with download tasks queued before
     * per-plugin execution lanes were introduced.
     */
    pluginId?: string;
    /**
     * Optional for compatibility with download tasks persisted before the
     * per-novel queue identity was introduced.
     */
    novelId?: number;
    chapters: ChapterDownload[];
  };
};

export type BackgroundTaskMetadata = {
  name: string;
  isRunning: boolean;
  progress: number | undefined;
  progressText: string | undefined;
  completionText?: string;
  downloadedCount?: number;
};

export type TaskProgressUpdater = (
  transformer: (meta: BackgroundTaskMetadata) => BackgroundTaskMetadata,
) => void;

export type BackgroundTaskExecutionContext = {
  signal?: AbortSignal;
  checkpoint?: string;
  updateCheckpoint: (checkpoint: string) => Promise<void>;
  postWarning: (title: string, message: string) => Promise<void>;
};

export type BackgroundTaskEnqueuer = (
  tasks: BackgroundTask | BackgroundTask[],
) => void;

export type QueuedBackgroundTask = {
  task: BackgroundTask;
  meta: BackgroundTaskMetadata;
  id: string;
  state?: NativeBackgroundTaskRecord['state'];
};

export type HeadlessBackgroundTaskData = {
  taskId: string;
  attempt: number;
};

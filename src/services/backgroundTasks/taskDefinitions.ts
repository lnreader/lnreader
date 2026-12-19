import { parseDownloadCheckpoint } from '../download/downloadCheckpoint';
import type { NativeBackgroundTaskRecord } from '@modules/native-background-tasks';
import { getString } from '@i18n/translations';
import type {
  BackgroundTask,
  BackgroundTaskMetadata,
  QueuedBackgroundTask,
} from './contracts';

export const ACTIVE_BACKGROUND_TASK_STATES = new Set([
  'queued',
  'running',
  'paused',
]);

const MULTIPLICABLE_TASKS: BackgroundTask['name'][] = [
  'DOWNLOAD_CHAPTER',
  'IMPORT_EPUB',
  'EXPORT_EPUB',
  'MIGRATE_NOVEL',
  'TRANSLATE_NOVEL',
];

const BACKGROUND_TASK_QUEUE_PREFIX = 'lnreader-background-task';
const MAX_CONCURRENT_DOWNLOADS = 3;

// Local and remote backup/restore jobs use separate WorkManager queues so a
// remote job waiting for network does not block local backups. Mutual exclusion
// on CACHE_DIR_PATH and database state is enforced at claim time in SQLite.
const LOCAL_BACKUP_QUEUE = `${BACKGROUND_TASK_QUEUE_PREFIX}:backup:local`;
const REMOTE_BACKUP_QUEUE = `${BACKGROUND_TASK_QUEUE_PREFIX}:backup:remote`;

const LOCAL_BACKUP_TASKS = new Set<BackgroundTask['name']>([
  'LOCAL_BACKUP',
  'LOCAL_RESTORE',
]);

const REMOTE_BACKUP_TASKS = new Set<BackgroundTask['name']>([
  'DRIVE_BACKUP',
  'DRIVE_RESTORE',
  'SELF_HOST_BACKUP',
  'SELF_HOST_RESTORE',
  'WEBDAV_BACKUP',
  'WEBDAV_RESTORE',
  'S3_BACKUP',
  'S3_RESTORE',
]);

const isBackupOrRestoreTask = (name: BackgroundTask['name']) =>
  LOCAL_BACKUP_TASKS.has(name) || REMOTE_BACKUP_TASKS.has(name);

const isRestoreTask = (name: BackgroundTask['name']) =>
  name.endsWith('_RESTORE');

export const allowsDuplicateTask = (task: BackgroundTask) =>
  MULTIPLICABLE_TASKS.includes(task.name);

// A download can still be translating after it leaves the download index.
// Bulk translation jobs also list undownloaded chapters, but skip those.
export const findChapterTask = (
  tasks: QueuedBackgroundTask[],
  chapterId: number,
  downloaded: boolean,
) =>
  tasks.find(({ task }) =>
    task.name === 'DOWNLOAD_CHAPTER'
      ? task.data.chapters.some(chapter => chapter.chapterId === chapterId)
      : downloaded &&
        task.name === 'TRANSLATE_NOVEL' &&
        task.data.chapterIds.includes(chapterId),
  );

export const getDownloadProgressKey = (
  tasks: (QueuedBackgroundTask | BackgroundTask)[] | undefined,
  novelId?: number,
) =>
  (tasks ?? [])
    .filter((task): task is QueuedBackgroundTask => 'task' in task)
    .filter(
      task =>
        task.task.name === 'DOWNLOAD_CHAPTER' &&
        (novelId === undefined ||
          task.task.data.novelId === novelId ||
          task.task.data.chapters.some(chapter => chapter.novelId === novelId)),
    )
    .map(
      task =>
        `${task.id}:${task.state ?? 'queued'}:${
          task.meta.downloadedCount ?? task.meta.progress ?? 'pending'
        }`,
    )
    .join('|');

export type DownloadIndex = {
  chapterIds: Set<number>;
  novelIds: Set<number>;
};

/** Keep source availability independent of combined translation progress. */
export const getProcessedChapterCount = ({
  task,
  meta,
}: QueuedBackgroundTask) => {
  if (task?.name !== 'DOWNLOAD_CHAPTER') return 0;
  if (meta?.downloadedCount !== undefined) return meta.downloadedCount;
  if (!meta?.progress) return 0;
  const total = task.data.chapters.length;
  return Math.min(Math.max(Math.round(meta.progress * total), 0), total);
};

export const getDownloadIndex = (
  tasks: QueuedBackgroundTask[],
): DownloadIndex => {
  const chapterIds = new Set<number>();
  const novelIds = new Set<number>();

  for (const queued of tasks) {
    const { task } = queued;
    if (task?.name !== 'DOWNLOAD_CHAPTER') continue;
    if (task.data.novelId !== undefined) {
      novelIds.add(task.data.novelId);
    }
    // Novels stay indexed until the task ends so the novel screen keeps
    // reconciling downloaded flags; only finished chapters drop out.
    const processed = getProcessedChapterCount(queued);
    task.data.chapters.forEach((chapter, index) => {
      if (index >= processed) {
        chapterIds.add(chapter.chapterId);
      }
      if (chapter.novelId !== undefined) {
        novelIds.add(chapter.novelId);
      }
    });
  }

  return { chapterIds, novelIds };
};

export const getBackgroundTaskQueueName = (task: BackgroundTask) => {
  if (task.name === 'DOWNLOAD_CHAPTER') {
    return `${BACKGROUND_TASK_QUEUE_PREFIX}:download:${
      task.data.pluginId || 'legacy'
    }`;
  }
  if (LOCAL_BACKUP_TASKS.has(task.name)) {
    return LOCAL_BACKUP_QUEUE;
  }
  if (REMOTE_BACKUP_TASKS.has(task.name)) {
    return REMOTE_BACKUP_QUEUE;
  }
  return `${BACKGROUND_TASK_QUEUE_PREFIX}:task:${task.name}`;
};

export const willTaskWaitInQueue = (
  task: BackgroundTask,
  activeTasks: QueuedBackgroundTask[],
) => {
  const queueName = getBackgroundTaskQueueName(task);
  if (
    activeTasks.some(
      activeTask => getBackgroundTaskQueueName(activeTask.task) === queueName,
    )
  ) {
    return true;
  }

  if (isBackupOrRestoreTask(task.name)) {
    if (isRestoreTask(task.name)) {
      return activeTasks.some(activeTask =>
        isBackupOrRestoreTask(activeTask.task.name),
      );
    }
    return activeTasks.some(
      activeTask =>
        isBackupOrRestoreTask(activeTask.task.name) &&
        activeTask.state === 'running',
    );
  }

  if (task.name !== 'DOWNLOAD_CHAPTER') {
    return false;
  }

  const activeDownloadLanes = new Set(
    activeTasks
      .filter(
        activeTask =>
          activeTask.task.name === 'DOWNLOAD_CHAPTER' &&
          activeTask.state !== 'paused',
      )
      .map(activeTask => getBackgroundTaskQueueName(activeTask.task)),
  );
  return activeDownloadLanes.size >= MAX_CONCURRENT_DOWNLOADS;
};

export const getBackgroundTaskTitle = (task: BackgroundTask) => {
  switch (task.name) {
    case 'DOWNLOAD_CHAPTER':
      return `${getString('notifications.DOWNLOAD_CHAPTER')}: ${
        task.data.novelName
      }`;
    case 'IMPORT_EPUB':
      return task.data.files.length === 1
        ? `${getString('notifications.IMPORT_EPUB')}: ${
            task.data.files[0].filename
          }`
        : `${getString('notifications.IMPORT_EPUB')} (${
            task.data.files.length
          })`;
    case 'EXPORT_EPUB':
      return `${getString('notifications.EXPORT_EPUB')}: ${
        task.data.novelName
      }`;
    case 'MIGRATE_NOVEL':
      return `${getString('notifications.MIGRATE_NOVEL')}: ${
        task.data.fromNovel.name
      }`;
    case 'UPDATE_LIBRARY':
      return task.data?.categoryName
        ? `${getString('notifications.UPDATE_LIBRARY')}: ${
            task.data.categoryName
          }`
        : getString('notifications.UPDATE_LIBRARY');
    case 'TRANSLATE_NOVEL':
      return `${getString('notifications.TRANSLATE_NOVEL')}: ${
        task.data.novelName
      }`;
    default:
      return getString(`notifications.${task.name}`);
  }
};

const initialTranslationProgress = (task: BackgroundTask) =>
  task.name === 'TRANSLATE_NOVEL'
    ? `${getString('common.chapters')} (${task.data.chapterIds.length})`
    : undefined;

export const createBackgroundTaskMetadata = (
  task: BackgroundTask,
  isRunning: boolean,
): BackgroundTaskMetadata => ({
  name: getBackgroundTaskTitle(task),
  isRunning,
  progress: undefined,
  progressText:
    task.name === 'DOWNLOAD_CHAPTER'
      ? task.data.chapters[0]?.chapterName
      : task.name === 'IMPORT_EPUB'
        ? task.data.files[0]?.filename
        : task.name === 'EXPORT_EPUB'
          ? getString('novelScreen.epub.preparingExport')
          : initialTranslationProgress(task),
});

export const fromNativeTaskRecord = (
  record: NativeBackgroundTaskRecord,
): QueuedBackgroundTask => {
  const task = JSON.parse(record.payload) as BackgroundTask;
  return {
    id: record.id,
    task,
    state: record.state,
    meta: {
      name: record.title,
      isRunning: record.state === 'running',
      progress: record.progress,
      ...(task.name === 'DOWNLOAD_CHAPTER' &&
        record.checkpoint && {
          downloadedCount: parseDownloadCheckpoint(
            record.checkpoint,
            task.data.chapters.length,
          ).nextIndex,
        }),
      progressText: record.progressText || initialTranslationProgress(task),
    },
  };
};

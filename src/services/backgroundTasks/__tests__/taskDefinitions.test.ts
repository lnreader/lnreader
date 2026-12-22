import type { NativeBackgroundTaskRecord } from '@modules/native-background-tasks';
import type { BackgroundTask, QueuedBackgroundTask } from '../contracts';
import {
  allowsDuplicateTask,
  createBackgroundTaskMetadata,
  fromNativeTaskRecord,
  getBackgroundTaskQueueName,
  getBackgroundTaskTitle,
  getDownloadProgressKey,
  getDownloadIndex,
  willTaskWaitInQueue,
} from '../taskDefinitions';

jest.mock('@i18n/translations', () => ({
  getString: (key: string) => key,
}));

describe('background task definitions', () => {
  it.each<BackgroundTask['name']>([
    'DOWNLOAD_CHAPTER',
    'IMPORT_EPUB',
    'MIGRATE_NOVEL',
  ])('allows duplicate %s tasks', name => {
    expect(allowsDuplicateTask({ name } as BackgroundTask)).toBe(true);
  });

  it('prevents duplicate singleton task types', () => {
    expect(
      allowsDuplicateTask({ name: 'UPDATE_LIBRARY' } as BackgroundTask),
    ).toBe(false);
  });

  it('derives user-facing download metadata', () => {
    const task: BackgroundTask = {
      name: 'DOWNLOAD_CHAPTER',
      data: {
        novelName: 'Example Novel',
        novelId: 42,
        pluginId: 'source-a',
        chapters: [{ chapterId: 42, chapterName: 'Chapter 7' }],
      },
    };

    expect(getBackgroundTaskTitle(task)).toBe(
      'notifications.DOWNLOAD_CHAPTER: Example Novel',
    );
    expect(createBackgroundTaskMetadata(task, false)).toEqual({
      name: 'notifications.DOWNLOAD_CHAPTER: Example Novel',
      isRunning: false,
      progress: undefined,
      progressText: 'Chapter 7',
    });
  });

  it('shows the translation chapter count until progress is available, including after restore', () => {
    const task: BackgroundTask = {
      name: 'TRANSLATE_NOVEL',
      data: { novelId: 42, novelName: 'Book', chapterIds: [1, 2, 3] },
    };
    const meta = createBackgroundTaskMetadata(task, false);
    expect(meta.name).toContain('Book');
    expect(meta.progressText).toBe('common.chapters (3)');
    const record: NativeBackgroundTaskRecord = {
      id: 'translation-1',
      type: task.name,
      title: meta.name,
      payload: JSON.stringify(task),
      state: 'queued',
      progressText: '',
      attempt: 1,
      createdAt: 1,
      updatedAt: 2,
    };
    expect(fromNativeTaskRecord(record).meta.progressText).toBe(
      meta.progressText,
    );
    record.progressText = 'Translating chapter 2 of 3';
    expect(fromNativeTaskRecord(record).meta.progressText).toBe(
      record.progressText,
    );
  });

  it('serializes downloads from one plugin but separates other plugin lanes', () => {
    const createDownload = (pluginId: string): BackgroundTask => ({
      name: 'DOWNLOAD_CHAPTER',
      data: {
        novelName: 'Example Novel',
        novelId: 42,
        pluginId,
        chapters: [{ chapterId: 42, chapterName: 'Chapter 7' }],
      },
    });

    expect(getBackgroundTaskQueueName(createDownload('source-a'))).toBe(
      getBackgroundTaskQueueName(createDownload('source-a')),
    );
    expect(getBackgroundTaskQueueName(createDownload('source-a'))).not.toBe(
      getBackgroundTaskQueueName(createDownload('source-b')),
    );
  });

  it('uses independent lanes for different non-download task types', () => {
    expect(getBackgroundTaskQueueName({ name: 'UPDATE_LIBRARY' })).not.toBe(
      getBackgroundTaskQueueName({
        name: 'LOCAL_RESTORE',
        data: { sourceUri: 'file://backup.zip' },
      }),
    );
  });

  it('separates local and remote backup queues while reporting cross-queue waits accurately', () => {
    const s3Backup: BackgroundTask = {
      name: 'S3_BACKUP',
      data: { backupName: 'a', configVersion: 1 },
    };
    const webDavBackup: BackgroundTask = {
      name: 'WEBDAV_BACKUP',
      data: { backupName: 'b', configVersion: 1 },
    };
    const localBackup: BackgroundTask = {
      name: 'LOCAL_BACKUP',
      data: { destinationUri: 'file://out.zip' },
    };
    const localRestore: BackgroundTask = {
      name: 'LOCAL_RESTORE',
      data: { sourceUri: 'file://in.zip' },
    };
    const s3Restore: BackgroundTask = {
      name: 'S3_RESTORE',
      data: { objectKey: 'LNReader/a.zip', configVersion: 1 },
    };

    const remoteQueue = getBackgroundTaskQueueName(s3Backup);
    const localQueue = getBackgroundTaskQueueName(localBackup);
    expect(remoteQueue).not.toBe(localQueue);
    expect(getBackgroundTaskQueueName(webDavBackup)).toBe(remoteQueue);
    expect(getBackgroundTaskQueueName(s3Restore)).toBe(remoteQueue);
    expect(getBackgroundTaskQueueName(localRestore)).toBe(localQueue);

    const queuedS3: QueuedBackgroundTask = {
      id: 's3-1',
      task: s3Backup,
      state: 'queued',
      meta: createBackgroundTaskMetadata(s3Backup, false),
    };
    const runningS3: QueuedBackgroundTask = {
      id: 's3-1',
      task: s3Backup,
      state: 'running',
      meta: createBackgroundTaskMetadata(s3Backup, true),
    };

    // Another remote job waits on the same queue.
    expect(willTaskWaitInQueue(webDavBackup, [queuedS3])).toBe(true);
    // A local backup can overtake a queued (e.g. offline) remote job,
    // but waits if a remote job is actively running.
    expect(willTaskWaitInQueue(localBackup, [queuedS3])).toBe(false);
    expect(willTaskWaitInQueue(localBackup, [runningS3])).toBe(true);
    // A local restore waits for any earlier backup/restore, even if queued.
    expect(willTaskWaitInQueue(localRestore, [queuedS3])).toBe(true);
    expect(willTaskWaitInQueue(localRestore, [runningS3])).toBe(true);
  });

  it('only reports queueing when a lane or the global limit blocks a task', () => {
    const createDownload = (pluginId: string): BackgroundTask => ({
      name: 'DOWNLOAD_CHAPTER',
      data: {
        novelName: pluginId,
        pluginId,
        chapters: [{ chapterId: 42, chapterName: 'Chapter 7' }],
      },
    });
    const queuedDownload = (pluginId: string) => ({
      id: pluginId,
      task: createDownload(pluginId),
      state: 'queued' as const,
      meta: createBackgroundTaskMetadata(createDownload(pluginId), false),
    });

    expect(willTaskWaitInQueue(createDownload('source-a'), [])).toBe(false);
    expect(
      willTaskWaitInQueue(createDownload('source-a'), [
        queuedDownload('source-a'),
      ]),
    ).toBe(true);
    expect(
      willTaskWaitInQueue(createDownload('source-d'), [
        queuedDownload('source-a'),
        queuedDownload('source-b'),
        queuedDownload('source-c'),
      ]),
    ).toBe(true);
  });

  it('derives metadata for a multi-file EPUB import', () => {
    const task: BackgroundTask = {
      name: 'IMPORT_EPUB',
      data: {
        files: [
          { filename: 'First.epub', uri: 'file://first' },
          { filename: 'Second.epub', uri: 'file://second' },
        ],
      },
    };

    expect(getBackgroundTaskTitle(task)).toBe('notifications.IMPORT_EPUB (2)');
    expect(createBackgroundTaskMetadata(task, false).progressText).toBe(
      'First.epub',
    );
  });

  it('maps a native record into the reactive queue projection', () => {
    const task: BackgroundTask = { name: 'UPDATE_LIBRARY' };
    const record: NativeBackgroundTaskRecord = {
      id: 'task-1',
      type: task.name,
      payload: JSON.stringify(task),
      title: 'Update library',
      state: 'running',
      progress: 0.5,
      progressText: 'Example Novel',
      attempt: 1,
      createdAt: 1,
      updatedAt: 2,
    };

    expect(fromNativeTaskRecord(record)).toEqual({
      id: 'task-1',
      task,
      state: 'running',
      meta: {
        name: 'Update library',
        isRunning: true,
        progress: 0.5,
        progressText: 'Example Novel',
      },
    });
  });

  it('restores the original download count even when translation is behind', () => {
    const task: BackgroundTask = {
      name: 'DOWNLOAD_CHAPTER',
      data: {
        novelName: 'Example',
        novelId: 42,
        pluginId: 'source-a',
        chapters: [1, 2, 3, 4].map(chapterId => ({
          chapterId,
          chapterName: String(chapterId),
        })),
      },
    };
    const restored = fromNativeTaskRecord({
      id: 'task-2',
      type: task.name,
      title: 'Download',
      payload: JSON.stringify(task),
      state: 'running',
      progress: 0.375,
      checkpoint: JSON.stringify({
        nextIndex: 3,
        translationIndex: 0,
        failures: [],
      }),
      attempt: 2,
      createdAt: 1,
      updatedAt: 2,
    });
    expect(getDownloadProgressKey([restored], 42)).toBe('task-2:running:3');
    expect([...getDownloadIndex([restored]).chapterIds]).toEqual([4]);
  });

  it('derives progress keys from task-level or chapter-level novel ids', () => {
    const createDownload = (
      id: string,
      taskNovelId?: number,
      chapterNovelId?: number,
      progress?: number,
    ) => ({
      id,
      task: {
        name: 'DOWNLOAD_CHAPTER' as const,
        data: {
          novelName: `Novel ${taskNovelId ?? chapterNovelId}`,
          ...(taskNovelId === undefined ? {} : { novelId: taskNovelId }),
          chapters: [
            {
              chapterId: taskNovelId ?? chapterNovelId ?? 0,
              chapterName: 'Chapter 1',
              ...(chapterNovelId === undefined
                ? {}
                : { novelId: chapterNovelId }),
            },
          ],
        },
      },
      state: 'running' as const,
      meta: {
        name: `Novel ${taskNovelId ?? chapterNovelId}`,
        isRunning: true,
        progress,
        progressText: 'Chapter 1',
      },
    });
    const tasks: (QueuedBackgroundTask | BackgroundTask)[] = [
      { name: 'UPDATE_LIBRARY' },
      createDownload('legacy', 1, undefined, 0.5),
      createDownload('task-level', 2),
      createDownload('chapter-level', undefined, 3),
    ];

    expect(getDownloadProgressKey(tasks, 1)).toBe('legacy:running:0.5');
    expect(getDownloadProgressKey(tasks, 2)).toBe('task-level:running:pending');
    expect(getDownloadProgressKey(tasks, 3)).toBe(
      'chapter-level:running:pending',
    );
  });
});

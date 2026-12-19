import { DeviceEventEmitter } from 'react-native';

import NativeBackgroundTasks from '@modules/native-background-tasks';
import { getString } from '@i18n/translations';
import { askForPostNotificationsPermission } from '@utils/askForPostNoftificationsPermission';
import { getMMKVObject, setMMKVObject } from '@utils/mmkv/mmkv';
import { showToast } from '@utils/showToast';
import type {
  BackgroundTask,
  BackgroundTaskMetadata,
  QueuedBackgroundTask,
} from './contracts';
import { executeBackgroundTask } from './executeTask';
import {
  ACTIVE_BACKGROUND_TASK_STATES,
  allowsDuplicateTask,
  createBackgroundTaskMetadata,
  type DownloadIndex,
  findChapterTask,
  fromNativeTaskRecord,
  getDownloadIndex,
  getProcessedChapterCount,
  getBackgroundTaskQueueName,
  willTaskWaitInQueue,
} from './taskDefinitions';
import { BACKGROUND_TASKS_STORE_KEY } from './constants';
import { OfflineError } from './connectivity';

const makeTemporaryId = () =>
  `pending-${Date.now()}-${Math.random().toString(36).slice(2)}`;

export class BackgroundTaskQueue {
  private interruptedTasks = new Map<string, 'pause' | 'cancel' | 'retry'>();
  private attempts = new Map<string, number>();
  private translationControllers = new Map<string, AbortController>();
  private notificationPermissionRequest?: Promise<boolean>;
  /**
   * The queue lives in memory and MMKV is only its persistence. Subscribers
   * used to observe the MMKV key instead, which made every one of them
   * re-parse the whole queue (including each download's full chapter list) on
   * every progress update.
   */
  private tasks?: QueuedBackgroundTask[];
  private downloadIndex?: DownloadIndex;
  private listeners = new Set<() => void>();

  constructor() {
    DeviceEventEmitter.addListener(
      'LNReaderTaskInterrupted',
      ({
        taskId,
        action,
        attempt,
      }: {
        taskId: string;
        action: 'pause' | 'cancel' | 'retry';
        attempt?: number;
      }) => {
        if (attempt !== undefined && this.attempts.get(taskId) !== attempt) {
          return;
        }
        this.interrupt(taskId, action);
      },
    );
  }

  private interrupt(taskId: string, action: 'pause' | 'cancel' | 'retry') {
    if (action === 'retry' && this.interruptedTasks.has(taskId)) return;
    this.interruptedTasks.set(taskId, action);
    this.translationControllers.get(taskId)?.abort();
  }

  get isRunning() {
    return this.getSnapshot().some(
      task => task.state === 'running' || task.state === 'queued',
    );
  }

  /**
   * Returns the same array until the queue changes, so it can back
   * `useSyncExternalStore`. Treat it as immutable.
   */
  getSnapshot = () => {
    this.tasks ??=
      getMMKVObject<QueuedBackgroundTask[]>(BACKGROUND_TASKS_STORE_KEY) || [];
    return this.tasks;
  };

  /**
   * Which chapters and novels have a download queued or in progress. Keeps
   * its identity across progress updates that finish no chapter.
   */
  getDownloadIndex = () => {
    this.downloadIndex ??= getDownloadIndex(this.getSnapshot());
    return this.downloadIndex;
  };

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  async refresh() {
    const before = this.getSnapshot();
    const summaries = await NativeBackgroundTasks.getTasks();
    const queue: QueuedBackgroundTask[] = [];

    for (const summary of summaries) {
      const record = await NativeBackgroundTasks.getTask(summary.id);
      if (
        record &&
        ACTIVE_BACKGROUND_TASK_STATES.has(record.state) &&
        record.payload
      ) {
        queue.push(fromNativeTaskRecord(record));
      }
    }

    // Never overwrite a newer progress update or drop a not-yet-persisted enqueue.
    if (this.getSnapshot() !== before) return this.getSnapshot();
    queue.push(...before.filter(item => item.id.startsWith('pending-')));
    this.store(queue);
    return queue;
  }

  enqueue = (tasks: BackgroundTask | BackgroundTask[]) => {
    for (const task of Array.isArray(tasks) ? tasks : [tasks]) {
      this.enqueueOne(task, true).catch(() => undefined);
    }
  };

  enqueueNextTranslation = (
    novel: { id: number; pluginId: string; name: string },
    chapter: { id: number; name: string; isDownloaded?: boolean | null },
  ) => {
    const downloaded = !!chapter.isDownloaded || novel.pluginId === 'local';
    return this.enqueueOne(
      {
        name: 'DOWNLOAD_CHAPTER',
        data: {
          readAhead: true,
          novelId: novel.id,
          novelName: novel.name,
          pluginId: novel.pluginId,
          chapters: [{ chapterId: chapter.id, chapterName: chapter.name }],
        },
      },
      false,
      downloaded,
    );
  };

  private enqueueSilently = (tasks: BackgroundTask | BackgroundTask[]) => {
    for (const task of Array.isArray(tasks) ? tasks : [tasks]) {
      this.enqueueOne(task, false).catch(() => undefined);
    }
  };

  async pauseAll() {
    const tasks = this.getSnapshot().filter(
      task => task.state === 'running' || task.state === 'queued',
    );
    tasks.forEach(task => this.interrupt(task.id, 'pause'));
    await Promise.all(tasks.map(task => NativeBackgroundTasks.pause(task.id)));
    await this.refresh();
  }

  async resumeAll() {
    const tasks = this.getSnapshot().filter(task => task.state === 'paused');
    const results = await Promise.allSettled(
      tasks.map(task => NativeBackgroundTasks.resume(task.id)),
    );
    results.forEach((result, index) => {
      if (result.status === 'fulfilled') {
        this.interruptedTasks.delete(tasks[index].id);
      }
    });
    await this.refresh();
  }

  async cancelByType(name: BackgroundTask['name']) {
    const tasks = this.getSnapshot().filter(task => task.task.name === name);
    await Promise.all(tasks.map(task => this.cancel(task.id)));
    await this.refresh();
  }

  async cancel(taskId: string) {
    const task = this.getSnapshot().find(item => item.id === taskId);
    if (!task) return;

    if (taskId.startsWith('pending-')) {
      this.interrupt(taskId, 'cancel');
      this.store(this.getSnapshot().filter(item => item.id !== taskId));
      return;
    }

    if (task.state === 'running') {
      this.interrupt(taskId, 'cancel');
    }
    await NativeBackgroundTasks.cancel(taskId);
    this.store(this.getSnapshot().filter(item => item.id !== taskId));
  }

  async cancelAll() {
    const tasks = this.getSnapshot();
    await Promise.all(tasks.map(task => this.cancel(task.id)));
    this.store([]);
  }

  async run(
    taskId: string,
    task: BackgroundTask,
    checkpoint?: string,
    attempt = 0,
  ) {
    const previous = this.attempts.get(taskId);
    if (previous !== undefined) {
      if (previous >= attempt) return;
      this.translationControllers.get(taskId)?.abort();
      this.interruptedTasks.delete(taskId);
    }
    this.attempts.set(taskId, attempt);
    const ownsTask = () => this.attempts.get(taskId) === attempt;
    const queue = this.getSnapshot();
    if (!queue.some(item => item.id === taskId)) {
      this.store([
        ...queue,
        {
          id: taskId,
          task,
          state: 'running',
          meta: createBackgroundTaskMetadata(task, true),
        },
      ]);
    }

    const controller =
      task.name === 'TRANSLATE_NOVEL' || task.name === 'DOWNLOAD_CHAPTER'
        ? new AbortController()
        : undefined;
    if (controller) {
      this.translationControllers.set(taskId, controller);
      if (this.interruptedTasks.has(taskId)) controller.abort();
    }
    try {
      await executeBackgroundTask(
        task,
        transformer => {
          if (!ownsTask()) throw new Error('Superseded background task');
          this.updateProgress(taskId, transformer, attempt);
        },
        this.enqueueSilently,
        {
          signal: controller?.signal,
          checkpoint,
          postWarning: async (title, message) => {
            if (!ownsTask() || controller?.signal.aborted) return;
            try {
              await NativeBackgroundTasks.postWarning(taskId, title, message);
            } catch {
              // Notification delivery must not interrupt background work.
            }
          },
          updateCheckpoint: value => {
            if (!ownsTask()) throw new Error('Superseded background task');
            this.throwIfInterrupted(taskId);
            return NativeBackgroundTasks.updateCheckpoint(
              taskId,
              value,
              attempt,
            );
          },
        },
      );
      if (!ownsTask()) return;
      this.throwIfInterrupted(taskId);
      const completedTask = this.getSnapshot().find(item => item.id === taskId);
      await NativeBackgroundTasks.complete(
        taskId,
        completedTask?.meta.completionText ??
          getString('notifications.taskCompleted'),
        attempt,
      );
    } catch (error) {
      if (!ownsTask() || this.interruptedTasks.get(taskId) === 'retry') return;
      if (error instanceof OfflineError && !this.interruptedTasks.has(taskId)) {
        this.interrupt(taskId, 'retry');
        await NativeBackgroundTasks.fail(
          taskId,
          getString('translation.waitingForConnection'),
          true,
          attempt,
        );
        return;
      }
      await NativeBackgroundTasks.fail(
        taskId,
        getString('notifications.taskFailed', {
          error: error instanceof Error ? error.message : String(error),
        }),
        false,
        attempt,
      );
      if (!this.interruptedTasks.has(taskId)) {
        throw error;
      }
    } finally {
      if (ownsTask()) {
        this.attempts.delete(taskId);
        this.translationControllers.delete(taskId);
        this.finishLocalExecution(taskId);
      }
    }
  }

  private async enqueueOne(
    task: BackgroundTask,
    showQueuedToast: boolean,
    alreadyDownloaded = false,
  ) {
    this.notificationPermissionRequest ??= askForPostNotificationsPermission();
    await this.notificationPermissionRequest;

    const current = this.getSnapshot();
    if (task.name === 'DOWNLOAD_CHAPTER' && task.data.readAhead) {
      if (
        current.some(item => item.state === 'paused') ||
        findChapterTask(
          current,
          task.data.chapters[0].chapterId,
          alreadyDownloaded,
        )
      ) {
        return;
      }
    }
    if (
      !allowsDuplicateTask(task) &&
      current.some(item => item.task.name === task.name)
    ) {
      return;
    }

    const pending: QueuedBackgroundTask = {
      id: makeTemporaryId(),
      task,
      state: 'queued',
      meta: createBackgroundTaskMetadata(task, false),
    };
    const shouldShowQueuedToast =
      showQueuedToast && willTaskWaitInQueue(task, current);
    this.store([...current, pending]);

    try {
      const id = await NativeBackgroundTasks.enqueue(
        task.name,
        JSON.stringify(task),
        pending.meta.name,
        pending.meta.progressText || getString('common.preparing'),
        allowsDuplicateTask(task),
        getBackgroundTaskQueueName(task),
      );
      if (this.interruptedTasks.get(pending.id) === 'cancel') {
        this.interruptedTasks.delete(pending.id);
        await NativeBackgroundTasks.cancel(id);
        return;
      }
      const latest = this.getSnapshot().filter(item => item.id !== pending.id);
      if (!latest.some(item => item.id === id)) {
        latest.push({ ...pending, id });
      }
      this.store(latest);
      if (shouldShowQueuedToast) {
        showToast(
          getString('notifications.taskQueued', { task: pending.meta.name }),
        );
      }
    } catch (error) {
      this.store(this.getSnapshot().filter(item => item.id !== pending.id));
      showToast(
        `${pending.meta.name}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  private updateProgress(
    taskId: string,
    transformer: (meta: BackgroundTaskMetadata) => BackgroundTaskMetadata,
    attempt: number,
  ) {
    this.throwIfInterrupted(taskId);

    const queue = [...this.getSnapshot()];
    const index = queue.findIndex(task => task.id === taskId);
    if (index < 0) return;
    const meta = transformer(queue[index].meta);
    queue[index] = { ...queue[index], meta, state: 'running' };
    // Progress is not persisted: it would serialise the whole queue once per
    // downloaded chapter, and after a restart it is read back from the native
    // task records by refresh() anyway.
    this.store(queue, false);
    NativeBackgroundTasks.updateProgress(
      taskId,
      meta.progress ?? -1,
      meta.progressText ?? '',
      attempt,
    ).catch(() => undefined);
  }

  private throwIfInterrupted(taskId: string) {
    const interruption = this.interruptedTasks.get(taskId);
    if (interruption) throw new Error(`Background task ${interruption}`);
  }

  private finishLocalExecution(taskId: string) {
    const interruption = this.interruptedTasks.get(taskId);
    if (interruption === 'pause' || interruption === 'retry') {
      this.store(
        this.getSnapshot().map(item =>
          item.id === taskId
            ? {
                ...item,
                state: interruption === 'pause' ? 'paused' : 'queued',
                meta: {
                  ...item.meta,
                  isRunning: false,
                  progressText:
                    interruption === 'retry'
                      ? getString('translation.retryPending')
                      : item.meta.progressText,
                },
              }
            : item,
        ),
      );
    } else {
      this.store(this.getSnapshot().filter(item => item.id !== taskId));
    }
    this.interruptedTasks.delete(taskId);
  }

  private store(tasks: QueuedBackgroundTask[], persist = true) {
    const previous = this.getSnapshot();
    if (
      tasks.length !== previous.length ||
      tasks.some(
        (item, index) =>
          item.task !== previous[index].task ||
          getProcessedChapterCount(item) !==
            getProcessedChapterCount(previous[index]),
      )
    ) {
      this.downloadIndex = undefined;
    }
    this.tasks = tasks;
    if (persist) {
      setMMKVObject(BACKGROUND_TASKS_STORE_KEY, tasks);
    }
    this.listeners.forEach(listener => listener());
  }
}

import { AppState, DeviceEventEmitter } from 'react-native';
import { createMMKV } from 'react-native-mmkv';
import NativeFile from '../../native-file';
import type {
  NativeBackgroundTaskRecord,
  NativeBackgroundTasksModule,
  NativeBackgroundTaskSummary,
} from './NativeBackgroundTasksModule';

/**
 * Runs background tasks in the JS runtime on iOS
 * Keeps the native contract: queues, limits, pause, checkpoints
 * Tasks only progress while the app runs
 * Missed periodic jobs run on next launch or foreground
 */

// Finished tasks are deleted, so there are no done states
type TaskState = 'queued' | 'running' | 'paused' | 'cancelled';

type StoredTask = Omit<NativeBackgroundTaskRecord, 'payload'> & {
  state: TaskState;
  queueName: string;
};

type PeriodicSchedule = {
  intervalHours: number;
  title: string;
  description: string;
  directoryUri?: string;
  nextRunAt: number;
};

export type InProcessTaskRunner = (data: {
  taskId: string;
  attempt: number;
}) => Promise<void>;

const RETRY_DELAY_MS = 30 * 1000;
const MAX_CONCURRENT_DOWNLOADS = 3;
const HOUR_MS = 60 * 60 * 1000;
const DOWNLOAD = 'DOWNLOAD_CHAPTER';
const LIBRARY_UPDATE = 'UPDATE_LIBRARY';
const LOCAL_BACKUP = 'LOCAL_BACKUP';
const LIBRARY_UPDATE_INTERVALS = new Set([12, 24, 48, 72, 168]);

const TASK_PREFIX = 'task:';
const PAYLOAD_PREFIX = 'payload:';
const SCHEDULE_PREFIX = 'schedule:';

const queueNameFor = (type: string) => `lnreader-background-task:task:${type}`;

const toSummary = ({
  queueName: _queueName,
  checkpoint: _checkpoint,
  ...summary
}: StoredTask): NativeBackgroundTaskSummary => summary;

export class InProcessBackgroundTasks implements NativeBackgroundTasksModule {
  private readonly storage = createMMKV({ id: 'lnreader-background-tasks' });
  private readonly tasks = new Map<string, StoredTask>();
  /** Settles a running task, true means retry */
  private readonly executions = new Map<string, (retry: boolean) => void>();
  private runner?: InProcessTaskRunner;
  private schedulePending = false;

  constructor() {
    for (const key of this.storage.getAllKeys()) {
      const raw = key.startsWith(TASK_PREFIX) && this.storage.getString(key);
      if (!raw) continue;
      const task = JSON.parse(raw) as StoredTask;
      // The last launch ended mid-run or mid-cancel
      if (task.state === 'cancelled') {
        this.remove(task.id);
        continue;
      }
      this.tasks.set(task.id, task);
      if (task.state === 'running') this.update(task, { state: 'queued' });
    }
  }

  /** Starts running tasks, they only queue before this */
  setRunner(runner: InProcessTaskRunner) {
    this.runner = runner;
    const resume = () => {
      void this.enqueueDuePeriodicTasks();
      this.schedule();
    };
    resume();
    AppState.addEventListener('change', state => {
      if (state === 'active') resume();
    });
  }

  async getTasks() {
    return this.activeTasks().map(toSummary);
  }

  async getTask(taskId: string): Promise<NativeBackgroundTaskRecord | null> {
    const task = this.tasks.get(taskId);
    if (!task) return null;
    return {
      ...toSummary(task),
      payload: this.storage.getString(PAYLOAD_PREFIX + taskId) ?? '',
      checkpoint: task.checkpoint,
    };
  }

  async enqueue(
    type: string,
    payload: string,
    title: string,
    description: string,
    allowsDuplicates: boolean,
    queueName: string,
  ) {
    const existing =
      !allowsDuplicates && this.activeTasks().find(task => task.type === type);
    return existing
      ? existing.id
      : this.insert(type, payload, title, description, queueName);
  }

  async pause(taskId: string) {
    const task = this.require(taskId);
    if (task.state === 'queued' || task.state === 'running') {
      this.update(task, { state: 'paused' });
      if (this.executions.has(taskId)) this.interrupt(taskId, 'pause');
    }
  }

  async resume(taskId: string) {
    const task = this.require(taskId);
    if (this.executions.has(taskId)) {
      throw new Error('Task is still pausing; try resuming again shortly');
    }
    if (task.state === 'paused') {
      this.update(task, { state: 'queued' });
      this.schedule();
    }
  }

  async cancel(taskId: string) {
    const task = this.require(taskId);
    if (task.state === 'cancelled') return;
    if (this.executions.has(taskId)) {
      // Removed once its run stops
      this.update(task, { state: 'cancelled' });
      this.interrupt(taskId, 'cancel');
    } else {
      this.remove(taskId);
    }
  }

  async updateProgress(taskId: string, progress: number, progressText: string) {
    const task = this.tasks.get(taskId);
    if (task?.state !== 'running') return;
    // Not persisted, a rerun reports progress again
    task.progress = progress < 0 ? undefined : progress;
    task.progressText = progressText || undefined;
    task.updatedAt = Date.now();
  }

  async updateCheckpoint(taskId: string, checkpoint: string) {
    const task = this.require(taskId);
    if (task.state === 'running') this.update(task, { checkpoint });
  }

  async postWarning() {
    // No notifications here, tasks report in their UI
  }

  async complete(taskId: string) {
    this.settle(taskId, false);
  }

  async fail(taskId: string, error: string, shouldRetry: boolean) {
    const task = this.tasks.get(taskId);
    if (task?.state === 'running') {
      this.update(task, { progress: undefined, progressText: error });
    }
    this.settle(taskId, shouldRetry);
  }

  async scheduleLibraryUpdates(
    intervalHours: number,
    title: string,
    description: string,
  ) {
    if (!LIBRARY_UPDATE_INTERVALS.has(intervalHours)) {
      throw new Error(
        `Unsupported automatic library update interval: ${intervalHours}`,
      );
    }
    this.setSchedule(LIBRARY_UPDATE, { intervalHours, title, description });
  }

  async cancelLibraryUpdates() {
    this.storage.remove(SCHEDULE_PREFIX + LIBRARY_UPDATE);
  }

  async scheduleAutomaticBackups(
    intervalHours: number,
    title: string,
    description: string,
    directoryUri: string,
  ) {
    if (!(intervalHours > 0)) {
      throw new Error(
        `Unsupported automatic backup interval: ${intervalHours}`,
      );
    }
    this.setSchedule(LOCAL_BACKUP, {
      intervalHours,
      title,
      description,
      directoryUri: directoryUri || undefined,
    });
  }

  async cancelAutomaticBackups() {
    this.storage.remove(SCHEDULE_PREFIX + LOCAL_BACKUP);
  }

  private async enqueueDuePeriodicTasks() {
    const libraryUpdate = this.takeDueSchedule(LIBRARY_UPDATE);
    if (libraryUpdate) {
      this.insertPeriodic(LIBRARY_UPDATE, libraryUpdate, {
        name: LIBRARY_UPDATE,
      });
    }

    const backup = this.takeDueSchedule(LOCAL_BACKUP);
    if (backup) {
      let directory = backup.directoryUri?.replace(/\/+$/, '');
      try {
        if (!directory) {
          directory = `${NativeFile.ExternalDirectoryPath}/Backups`;
          await NativeFile.mkdir(directory);
        }
      } catch {
        return; // Retried at the next interval
      }
      this.insertPeriodic(LOCAL_BACKUP, backup, {
        name: LOCAL_BACKUP,
        data: {
          destinationUri: `${directory}/lnreader_backup_${Date.now()}.zip`,
          automatic: true,
        },
      });
    }
  }

  private insertPeriodic(
    type: string,
    { title, description }: PeriodicSchedule,
    payload: object,
  ) {
    if (this.activeTasks().some(task => task.type === type)) return;
    this.insert(
      type,
      JSON.stringify(payload),
      title,
      description,
      queueNameFor(type),
    );
  }

  private insert(
    type: string,
    payload: string,
    title: string,
    description: string,
    queueName: string,
  ) {
    const now = Date.now();
    const task: StoredTask = {
      id: `${now.toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
      type,
      title,
      description,
      queueName,
      state: 'queued',
      attempt: 0,
      createdAt: now,
      updatedAt: now,
    };
    this.storage.set(PAYLOAD_PREFIX + task.id, payload);
    this.tasks.set(task.id, task);
    this.persist(task);
    this.schedule();
    return task.id;
  }

  private schedule() {
    if (!this.runner || this.schedulePending) return;
    this.schedulePending = true;
    setTimeout(() => {
      this.schedulePending = false;
      this.startRunnableTasks();
    }, 0);
  }

  private startRunnableTasks() {
    // Includes tasks winding down after pause or cancel
    const running = [...this.tasks.values()].filter(task =>
      this.executions.has(task.id),
    );
    const busyQueues = new Set(running.map(task => task.queueName));
    let downloads = running.filter(task => task.type === DOWNLOAD).length;

    for (const task of this.activeTasks()) {
      if (task.state !== 'queued' || busyQueues.has(task.queueName)) continue;
      if (task.type === DOWNLOAD) {
        if (downloads >= MAX_CONCURRENT_DOWNLOADS) continue;
        downloads++;
      }
      busyQueues.add(task.queueName);
      void this.execute(task);
    }
  }

  private async execute(task: StoredTask) {
    const runner = this.runner;
    if (!runner) return;
    this.update(task, { state: 'running', attempt: task.attempt + 1 });

    const retry = await new Promise<boolean>(resolve => {
      this.executions.set(task.id, resolve);
      // Catches runners that end without complete() or fail()
      runner({ taskId: task.id, attempt: task.attempt }).then(
        () => this.settle(task.id, false),
        () => this.settle(task.id, false),
      );
    });

    // Paused tasks stay for resume, others are removed
    if (task.state === 'running' && retry) {
      this.update(task, { state: 'queued' });
      setTimeout(() => this.schedule(), RETRY_DELAY_MS);
    } else if (task.state !== 'paused') {
      this.remove(task.id);
    }
    this.schedule();
  }

  private settle(taskId: string, retry: boolean) {
    const resolve = this.executions.get(taskId);
    this.executions.delete(taskId);
    resolve?.(retry);
  }

  /** Queued, running and paused tasks, oldest first */
  private activeTasks() {
    return [...this.tasks.values()]
      .filter(task => task.state !== 'cancelled')
      .sort((a, b) => a.createdAt - b.createdAt);
  }

  private require(taskId: string) {
    const task = this.tasks.get(taskId);
    if (!task) throw new Error(`Unknown background task: ${taskId}`);
    return task;
  }

  private update(task: StoredTask, changes: Partial<StoredTask>) {
    Object.assign(task, changes, { updatedAt: Date.now() });
    this.persist(task);
  }

  private persist(task: StoredTask) {
    this.storage.set(TASK_PREFIX + task.id, JSON.stringify(task));
  }

  private remove(taskId: string) {
    this.tasks.delete(taskId);
    this.storage.remove(TASK_PREFIX + taskId);
    this.storage.remove(PAYLOAD_PREFIX + taskId);
  }

  private setSchedule(
    type: string,
    schedule: Omit<PeriodicSchedule, 'nextRunAt'>,
  ) {
    const nextRunAt = Date.now() + schedule.intervalHours * HOUR_MS;
    this.storage.set(
      SCHEDULE_PREFIX + type,
      JSON.stringify({ ...schedule, nextRunAt }),
    );
  }

  /** Returns a due schedule and moves it to its next run */
  private takeDueSchedule(type: string) {
    const raw = this.storage.getString(SCHEDULE_PREFIX + type);
    if (!raw) return undefined;
    const schedule = JSON.parse(raw) as PeriodicSchedule;
    if (Date.now() < schedule.nextRunAt) return undefined;
    this.setSchedule(type, schedule);
    return schedule;
  }

  private interrupt(taskId: string, action: 'pause' | 'cancel') {
    DeviceEventEmitter.emit('LNReaderTaskInterrupted', { taskId, action });
  }
}

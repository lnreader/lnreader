import { requireOptionalNativeModule } from 'expo-modules-core';
import {
  InProcessBackgroundTasks,
  type InProcessTaskRunner,
} from './InProcessBackgroundTasks';

export type NativeBackgroundTaskSummary = {
  id: string;
  type: string;
  title: string;
  description?: string;
  state: string;
  progress?: number;
  progressText?: string;
  attempt: number;
  createdAt: number;
  updatedAt: number;
};

export type NativeBackgroundTaskRecord = NativeBackgroundTaskSummary & {
  payload: string;
  checkpoint?: string;
};

export type NativeBackgroundTasksModule = {
  getTasks(): Promise<NativeBackgroundTaskSummary[]>;
  getTask(taskId: string): Promise<NativeBackgroundTaskRecord | null>;

  // Only the Android WorkManager module provides connection events.
  isInternetAvailable?(): Promise<boolean>;
  addListener?(
    event: 'InternetChanged',
    listener: (event: { available: boolean }) => void,
  ): { remove(): void };

  enqueue(
    type: string,
    payload: string,
    title: string,
    description: string,
    allowsDuplicates: boolean,
    queueName: string,
  ): Promise<string>;
  pause(taskId: string): Promise<void>;
  resume(taskId: string): Promise<void>;
  cancel(taskId: string): Promise<void>;
  updateProgress(
    taskId: string,
    progress: number,
    progressText: string,
    attempt: number,
  ): Promise<void>;
  updateCheckpoint(
    taskId: string,
    checkpoint: string,
    attempt: number,
  ): Promise<void>;
  postWarning(taskId: string, title: string, message: string): Promise<void>;
  complete(
    taskId: string,
    completionText: string,
    attempt: number,
  ): Promise<void>;
  fail(
    taskId: string,
    error: string,
    shouldRetry: boolean,
    attempt: number,
  ): Promise<void>;
  scheduleLibraryUpdates(
    intervalHours: number,
    title: string,
    description: string,
  ): Promise<void>;
  cancelLibraryUpdates(): Promise<void>;
  scheduleAutomaticBackups(
    intervalHours: number,
    title: string,
    description: string,
    directoryUri: string,
  ): Promise<void>;
  cancelAutomaticBackups(): Promise<void>;
};

const nativeModule = requireOptionalNativeModule<NativeBackgroundTasksModule>(
  'NativeBackgroundTasks',
);

// Only Android has the WorkManager module
// iOS runs tasks in the app process
const inProcessTasks = nativeModule ? null : new InProcessBackgroundTasks();

/** Registers the in-process task runner, a no-op on Android */
export const registerInProcessTaskRunner = (runner: InProcessTaskRunner) => {
  inProcessTasks?.setRunner(runner);
};

export default (nativeModule ?? inProcessTasks) as NativeBackgroundTasksModule;

import NativeBackgroundTasks from '@modules/native-background-tasks';
import { initializeDatabase } from '@database/db';
import { initializeInstalledPlugins } from '@plugins/pluginManager';
import type { BackgroundTask, HeadlessBackgroundTaskData } from './contracts';
import { backgroundTasks } from './backgroundTasks';

export const runHeadlessBackgroundTask = async ({
  taskId,
  attempt,
}: HeadlessBackgroundTaskData) => {
  let task: BackgroundTask;
  let checkpoint: string | undefined;

  try {
    const record = await NativeBackgroundTasks.getTask(taskId);
    if (!record) {
      throw new Error(`Unknown background task: ${taskId}`);
    }
    if (record.attempt !== attempt) return;
    if (record.state !== 'running') {
      await NativeBackgroundTasks.fail(
        taskId,
        'Task interrupted',
        false,
        attempt,
      );
      return;
    }

    task = JSON.parse(record.payload) as BackgroundTask;
    checkpoint = record.checkpoint;
    await initializeDatabase();
    await initializeInstalledPlugins();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await NativeBackgroundTasks.fail(taskId, message, false, attempt);
    throw error;
  }

  await backgroundTasks.run(taskId, task, checkpoint, attempt);
};

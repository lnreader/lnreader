import NativeBackgroundTasks, {
  type NativeBackgroundTaskRecord,
} from '@modules/native-background-tasks';
import { initializeDatabase } from '@database/db';
import { InProcessBackgroundTasks } from '@modules/native-background-tasks/src/InProcessBackgroundTasks';
import { initializeInstalledPlugins } from '@plugins/pluginManager';
import { backgroundTasks } from '../backgroundTasks';
import { runHeadlessBackgroundTask } from '../headlessTask';

jest.mock('@modules/native-background-tasks', () => ({
  __esModule: true,
  default: {
    fail: jest.fn().mockResolvedValue(undefined),
    getTask: jest.fn(),
  },
}));

jest.mock('react-native-mmkv', () => ({
  createMMKV: () => {
    const data = new Map<string, string>();
    return {
      getAllKeys: () => [...data.keys()],
      getString: (key: string) => data.get(key),
      set: (key: string, value: string) => data.set(key, value),
      remove: (key: string) => data.delete(key),
    };
  },
}));

jest.mock('@database/db', () => ({
  initializeDatabase: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('@plugins/pluginManager', () => ({
  initializeInstalledPlugins: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../backgroundTasks', () => ({
  backgroundTasks: {
    run: jest.fn().mockResolvedValue(undefined),
  },
}));

const createRecord = (
  payload: string,
  checkpoint?: string,
): NativeBackgroundTaskRecord => ({
  id: 'task-1',
  type: 'EXPORT_EPUB',
  payload,
  title: 'Exporting EPUB',
  state: 'running',
  checkpoint,
  attempt: 1,
  createdAt: 1,
  updatedAt: 1,
});

describe('runHeadlessBackgroundTask', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('passes the current attempt from the in-process runner to the shared worker', async () => {
    jest.useFakeTimers();
    try {
      const queue = new InProcessBackgroundTasks();
      jest
        .mocked(NativeBackgroundTasks.getTask)
        .mockImplementationOnce(id => queue.getTask(id));
      const task = {
        name: 'TRANSLATE_NOVEL',
        data: { novelId: 1, novelName: 'Book', chapterIds: [2] },
      };
      queue.setRunner(runHeadlessBackgroundTask);
      const id = await queue.enqueue(
        task.name,
        JSON.stringify(task),
        'Book',
        '',
        true,
        'translation',
      );
      await jest.advanceTimersByTimeAsync(1);
      expect(backgroundTasks.run).toHaveBeenCalledWith(id, task, undefined, 1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('loads the persisted task using its ID and attempt', async () => {
    const task = {
      name: 'LOCAL_RESTORE' as const,
      data: { sourceUri: 'file://backup.zip' },
    };
    jest
      .mocked(NativeBackgroundTasks.getTask)
      .mockResolvedValue(createRecord(JSON.stringify(task), 'checkpoint-1'));

    await runHeadlessBackgroundTask({ attempt: 1, taskId: 'task-1' });

    expect(NativeBackgroundTasks.getTask).toHaveBeenCalledWith('task-1');
    expect(initializeDatabase).toHaveBeenCalledTimes(1);
    expect(initializeInstalledPlugins).toHaveBeenCalledTimes(1);
    expect(backgroundTasks.run).toHaveBeenCalledWith(
      'task-1',
      task,
      'checkpoint-1',
      1,
    );
  });

  it('loads payloads larger than the Binder transaction limit from storage', async () => {
    const task = {
      name: 'EXPORT_EPUB' as const,
      data: {
        novelName: 'Large Novel',
        chapters: [
          {
            title: 'Chapter',
            htmlPath: 'x'.repeat(1024 * 1024),
            novelId: '1',
            chapterId: '1',
          },
        ],
      },
    };
    const payload = JSON.stringify(task);
    expect(payload.length).toBeGreaterThan(1024 * 1024);
    jest
      .mocked(NativeBackgroundTasks.getTask)
      .mockResolvedValue(createRecord(payload));

    await runHeadlessBackgroundTask({ attempt: 1, taskId: 'task-1' });

    expect(backgroundTasks.run).toHaveBeenCalledWith(
      'task-1',
      task,
      undefined,
      1,
    );
  });

  it('ignores a redelivered Android intent from a previous attempt', async () => {
    jest
      .mocked(NativeBackgroundTasks.getTask)
      .mockResolvedValue({ ...createRecord('{}'), attempt: 2 });
    await runHeadlessBackgroundTask({ taskId: 'task-1', attempt: 1 });
    expect(backgroundTasks.run).not.toHaveBeenCalled();
    expect(NativeBackgroundTasks.fail).not.toHaveBeenCalled();
  });

  it('fails the native execution when task preparation fails', async () => {
    jest.mocked(NativeBackgroundTasks.getTask).mockResolvedValue(null);

    await expect(
      runHeadlessBackgroundTask({ attempt: 1, taskId: 'missing-task' }),
    ).rejects.toThrow('Unknown background task: missing-task');

    expect(NativeBackgroundTasks.fail).toHaveBeenCalledWith(
      'missing-task',
      'Unknown background task: missing-task',
      false,
      1,
    );
    expect(backgroundTasks.run).not.toHaveBeenCalled();
  });
});

import { renderHook } from '@testing-library/react-native';

import type { NovelInfo } from '@database/types';
import { backgroundTasks } from '@services/backgroundTasks';

import useDownload from '../useDownload';

jest.mock('@services/backgroundTasks', () => ({
  backgroundTasks: { enqueue: jest.fn() },
}));

jest.mock('../useBackgroundTasks', () => ({
  useDownloadIndex: () => ({ chapterIds: new Set(), novelIds: new Set() }),
}));

const novel = { id: 1, name: 'Novel', pluginId: 'plugin' } as NovelInfo;

const queuedNames = (
  chapters: { name: string; page: string; position: number }[],
) => {
  const { result } = renderHook(() => useDownload());
  result.current.downloadChapters(
    novel,
    chapters.map((chapter, id) => ({ id, ...chapter })),
  );
  const [task] = jest.mocked(backgroundTasks.enqueue).mock.lastCall as [
    { data: { chapters: { chapterName: string }[] } },
  ];
  return task.data.chapters.map(chapter => chapter.chapterName);
};

describe('useDownload.downloadChapters', () => {
  it('queues chapters in reading order across pages', () => {
    expect(
      queuedNames([
        { name: 'Ch 21', page: '10', position: 0 },
        { name: 'Ch 12', page: '2', position: 1 },
        { name: 'Ch 11', page: '2', position: 0 },
      ]),
    ).toEqual(['Ch 11', 'Ch 12', 'Ch 21']);
  });

  it('uses the position when pages are not numbered', () => {
    expect(
      queuedNames([
        { name: 'Ch 2', page: 'Volume 1', position: 1 },
        { name: 'Ch 1', page: 'Volume 1', position: 0 },
      ]),
    ).toEqual(['Ch 1', 'Ch 2']);
  });
});

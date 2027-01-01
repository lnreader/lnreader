import { fetchNovel, fetchPage } from '@services/plugin/fetch';
import { getPlugin } from '@plugins/pluginManager';
import { insertChapters } from '@database/queries/ChapterQueries';
import { updateNovelTotalPages } from '@database/queries/NovelQueries';
import { suppressSiteCheckForPlugin } from '@plugins/helpers/challengeVerification';
import { updateNovel, type UpdateNovelOptions } from '../LibraryUpdateQueries';
import { updateNovelSchedule } from '../novelSchedule';
import { markNovelRefreshed } from '../novelRefreshCooldown';

const mockGet = jest.fn();
const mockAll = jest.fn();

jest.mock('@services/plugin/fetch', () => ({
  fetchNovel: jest.fn(),
  fetchPage: jest.fn(),
}));

jest.mock('@plugins/pluginManager', () => ({
  LOCAL_PLUGIN_ID: 'local',
  getPlugin: jest.fn(),
}));

jest.mock('@database/db', () => ({
  dbManager: {
    select: jest.fn(() => ({
      from: jest.fn(() => ({
        where: jest.fn(() => ({
          get: mockGet,
          all: mockAll,
        })),
      })),
    })),
    write: jest.fn(async (cb: (tx: unknown) => Promise<void>) =>
      cb({
        update: jest.fn(() => ({
          set: jest.fn(() => ({
            where: jest.fn(() => ({
              run: jest.fn(),
            })),
          })),
        })),
      }),
    ),
  },
}));

jest.mock('@database/queries/ChapterQueries', () => ({
  insertChapters: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../novelSchedule', () => ({
  updateNovelSchedule: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../novelRefreshCooldown', () => ({
  markNovelRefreshed: jest.fn(),
}));

jest.mock('@plugins/helpers/challengeVerification', () => ({
  suppressSiteCheckForPlugin: jest.fn(() => jest.fn()),
}));

const mockFetchNovel = jest.mocked(fetchNovel);
const mockFetchPage = jest.mocked(fetchPage);
const mockGetPlugin = jest.mocked(getPlugin);
const mockInsertChapters = jest.mocked(insertChapters);
const mockUpdateNovelTotalPages = jest.mocked(updateNovelTotalPages);
const mockUpdateNovelSchedule = jest.mocked(updateNovelSchedule);
const mockMarkNovelRefreshed = jest.mocked(markNovelRefreshed);
const mockSuppressSiteCheck = jest.mocked(suppressSiteCheckForPlugin);

describe('LibraryUpdateQueries.updateNovel', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGet.mockReturnValue({ totalPages: 1, totalChapters: 5 });
    mockAll.mockReturnValue([]);
    mockGetPlugin.mockReturnValue(undefined);
    mockFetchNovel.mockResolvedValue({
      id: undefined,
      name: 'Novel',
      path: '/novel',
      chapters: [],
    });
    mockFetchPage.mockResolvedValue({ chapters: [] });
  });

  it('suppresses site checks during skipSiteCheck updates and always releases in finally', async () => {
    const release = jest.fn();
    mockSuppressSiteCheck.mockReturnValue(release);

    await updateNovel('plugin-a', '/novel', 1, {
      manual: false,
      skipSiteCheck: true,
    });

    expect(mockSuppressSiteCheck).toHaveBeenCalledWith('plugin-a');
    expect(mockFetchNovel).toHaveBeenCalledWith('plugin-a', '/novel', {
      skipSiteCheck: true,
    });
    expect(release).toHaveBeenCalledTimes(1);
    expect(mockMarkNovelRefreshed).toHaveBeenCalledWith('plugin-a', '/novel');

    release.mockClear();
    mockFetchNovel.mockRejectedValueOnce(new Error('network error'));

    await expect(
      updateNovel('plugin-a', '/novel', 1, {
        manual: false,
        skipSiteCheck: true,
      }),
    ).rejects.toThrow('network error');

    expect(release).toHaveBeenCalledTimes(1);
    expect(mockGet).toHaveBeenCalledTimes(1);
  });

  it('skips updateNovelTotalPages when the stored page count is unchanged', async () => {
    mockGet.mockReturnValue({ totalPages: 2, totalChapters: 5 });
    mockFetchNovel.mockResolvedValue({
      id: undefined,
      name: 'Novel',
      path: '/novel',
      totalPages: 2,
      chapters: [],
    });

    await updateNovel('plugin-a', '/novel', 1, { manual: true });
    expect(mockUpdateNovelTotalPages).not.toHaveBeenCalled();

    mockFetchNovel.mockResolvedValue({
      id: undefined,
      name: 'Novel',
      path: '/novel',
      totalPages: 3,
      chapters: [],
    });

    await updateNovel('plugin-a', '/novel', 1, { manual: true });
    expect(mockUpdateNovelTotalPages).toHaveBeenCalledWith(1, 3);
  });

  it('stops skipping site checks on subsequent page fetches after options.skipSiteCheck flips to false', async () => {
    mockGet.mockReturnValue({ totalPages: 2, totalChapters: 5 });
    mockGetPlugin.mockReturnValue({ parsePage: jest.fn() } as never);
    const options: UpdateNovelOptions = {
      manual: false,
      skipSiteCheck: true,
    };
    mockFetchNovel.mockImplementationOnce(async () => {
      options.manual = true;
      options.skipSiteCheck = false;
      return {
        id: undefined,
        name: 'Novel',
        path: '/novel',
        totalPages: 3,
        chapters: [],
      };
    });

    await updateNovel('plugin-a', '/novel', 1, options);

    expect(mockFetchNovel).toHaveBeenCalledWith('plugin-a', '/novel', {
      skipSiteCheck: true,
    });
    expect(mockFetchPage).toHaveBeenNthCalledWith(
      1,
      'plugin-a',
      '/novel',
      '2',
      undefined,
    );
    expect(mockFetchPage).toHaveBeenNthCalledWith(
      2,
      'plugin-a',
      '/novel',
      '3',
      undefined,
    );
  });

  it('runs a follow-up manual schedule recalculation if options.manual flips while updateNovelSchedule is awaiting with no new chapters', async () => {
    const options: UpdateNovelOptions = { manual: false };
    let resolveSchedule!: () => void;
    mockUpdateNovelSchedule.mockImplementationOnce(
      () =>
        new Promise<void>(resolve => {
          resolveSchedule = resolve;
        }),
    );

    const pending = updateNovel('plugin-a', '/novel', 1, options);

    await new Promise(resolve => setImmediate(resolve));
    expect(mockUpdateNovelSchedule).toHaveBeenCalledTimes(1);
    expect(mockUpdateNovelSchedule).toHaveBeenNthCalledWith(1, 1, {
      foundRelease: false,
      manual: false,
    });

    // Manual pull-to-refresh coalesces while updateNovelSchedule is awaiting
    options.manual = true;
    resolveSchedule();
    await pending;

    expect(mockUpdateNovelSchedule).toHaveBeenCalledTimes(2);
    expect(mockUpdateNovelSchedule).toHaveBeenNthCalledWith(2, 1, {
      foundRelease: false,
      manual: true,
    });
  });

  it('does not re-run updateNovelSchedule when foundRelease was already true', async () => {
    mockFetchNovel.mockResolvedValue({
      id: undefined,
      name: 'Novel',
      path: '/novel',
      chapters: [{ name: 'Ch 6', path: '/ch/6', releaseTime: '2026-01-01' }],
    });
    mockAll.mockReturnValue([]);

    const options: UpdateNovelOptions = { manual: false };
    let resolveSchedule!: () => void;
    mockUpdateNovelSchedule.mockImplementationOnce(
      () =>
        new Promise<void>(resolve => {
          resolveSchedule = resolve;
        }),
    );

    const pending = updateNovel('plugin-a', '/novel', 1, options);

    await new Promise(resolve => setImmediate(resolve));
    expect(mockInsertChapters).toHaveBeenCalledTimes(1);
    expect(mockUpdateNovelSchedule).toHaveBeenCalledTimes(1);
    expect(mockUpdateNovelSchedule).toHaveBeenNthCalledWith(1, 1, {
      foundRelease: true,
      manual: false,
    });

    options.manual = true;
    resolveSchedule();
    await pending;

    expect(mockUpdateNovelSchedule).toHaveBeenCalledTimes(1);
  });

  it('skips marking novel refreshed when a paged chapter fetch fails and marks when all pages succeed', async () => {
    mockGet.mockReturnValue({ totalPages: 2, totalChapters: 5 });
    mockGetPlugin.mockReturnValue({ parsePage: jest.fn() } as never);
    mockFetchNovel.mockResolvedValue({
      id: undefined,
      name: 'Novel',
      path: '/novel',
      totalPages: 3,
      chapters: [],
    });

    // Fail re-fetching oldTotalPages (page 2)
    mockFetchPage
      .mockRejectedValueOnce(new Error('page 2 failed'))
      .mockResolvedValueOnce({ chapters: [] });
    await updateNovel('plugin-a', '/novel', 1, { manual: false });
    expect(mockMarkNovelRefreshed).not.toHaveBeenCalled();

    // Fail fetching newly added page (page 3)
    mockFetchPage
      .mockResolvedValueOnce({ chapters: [] })
      .mockRejectedValueOnce(new Error('page 3 failed'));
    await updateNovel('plugin-a', '/novel', 1, { manual: false });
    expect(mockMarkNovelRefreshed).not.toHaveBeenCalled();

    // Succeed on all pages
    mockFetchPage
      .mockResolvedValueOnce({ chapters: [] })
      .mockResolvedValueOnce({ chapters: [] });
    await updateNovel('plugin-a', '/novel', 1, { manual: false });
    expect(mockMarkNovelRefreshed).toHaveBeenCalledTimes(1);
    expect(mockMarkNovelRefreshed).toHaveBeenCalledWith('plugin-a', '/novel');
  });

  it('enqueues deferred downloads if options.downloadNewChapters flips to true mid-flight', async () => {
    const enqueue = jest.fn();
    const newChapter = {
      name: 'Ch 6',
      path: '/ch/6',
      releaseTime: '2026-01-01',
    };
    mockFetchNovel.mockResolvedValue({
      id: undefined,
      name: 'Novel',
      path: '/novel',
      chapters: [newChapter],
    });
    // First select returns no existing chapters; second select returns inserted row.
    mockAll
      .mockReturnValueOnce([])
      .mockReturnValueOnce([{ id: 60, path: '/ch/6', name: 'Ch 6' }]);

    const options: UpdateNovelOptions = {
      manual: false,
      downloadNewChapters: false,
      enqueue,
    };
    let resolveSchedule!: () => void;
    mockUpdateNovelSchedule.mockImplementationOnce(
      () =>
        new Promise<void>(resolve => {
          resolveSchedule = resolve;
        }),
    );

    const pending = updateNovel('plugin-a', '/novel', 1, options);

    await new Promise(resolve => setImmediate(resolve));
    expect(enqueue).not.toHaveBeenCalled();

    options.manual = true;
    options.downloadNewChapters = true;
    resolveSchedule();
    await pending;

    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(enqueue).toHaveBeenCalledWith({
      name: 'DOWNLOAD_CHAPTER',
      data: {
        novelName: 'Novel',
        novelId: 1,
        pluginId: 'plugin-a',
        chapters: [{ chapterId: 60, chapterName: 'Ch 6' }],
      },
    });
  });

  it('does not enqueue downloads when options.downloadNewChapters stays false', async () => {
    const enqueue = jest.fn();
    mockFetchNovel.mockResolvedValue({
      id: undefined,
      name: 'Novel',
      path: '/novel',
      chapters: [{ name: 'Ch 6', path: '/ch/6', releaseTime: '2026-01-01' }],
    });
    mockAll.mockReturnValue([]);

    await updateNovel('plugin-a', '/novel', 1, {
      manual: false,
      downloadNewChapters: false,
      enqueue,
    });

    expect(enqueue).not.toHaveBeenCalled();
  });
});

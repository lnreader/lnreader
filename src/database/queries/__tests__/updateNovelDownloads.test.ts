/** Checks a Library Update refresh against a real in-memory database. */

import './mockDb';
import { setupTestDatabase, getTestDb, teardownTestDatabase } from './setup';
import { insertTestNovel } from './testData';
import { fetchNovel } from '@services/plugin/fetch';
import { updateNovel } from '@services/updates/LibraryUpdateQueries';

jest.mock('@hooks/persisted/useSettings', () => ({
  getLibraryDefaultCategoryId: () => undefined,
}));

const SQLITE_MAX_VARIABLES = 32766;

describe('updateNovel', () => {
  beforeEach(() => {
    setupTestDatabase();
  });

  afterAll(() => {
    teardownTestDatabase();
  });

  it('requests downloads for more new chapters than SQLite has variables', async () => {
    const novelId = await insertTestNovel(getTestDb());
    const chapters = Array.from(
      { length: SQLITE_MAX_VARIABLES },
      (_, index) => ({
        path: `/chapter/${index}`,
        name: `Chapter ${index}`,
      }),
    );
    jest.mocked(fetchNovel).mockResolvedValue({
      id: undefined,
      path: '/novel',
      name: 'Novel',
      chapters,
    });
    const enqueue = jest.fn();

    await updateNovel('test-plugin', '/novel', novelId, {
      downloadNewChapters: true,
      enqueue,
    });

    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(enqueue.mock.calls[0][0].data.chapters).toHaveLength(
      SQLITE_MAX_VARIABLES,
    );
  });
});

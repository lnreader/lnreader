import CookieManager from '@preeternal/react-native-cookie-manager';
import { fetchApi } from '@plugins/helpers/fetch';
import {
  novelUpdatesTracker,
  parseNotesResponse,
  parseReadingListState,
  parseSearchResults,
  parseSeriesId,
  SESSION_EXPIRED_MESSAGE,
  writeProgressToNotes,
} from '../novelUpdates';

jest.mock('@preeternal/react-native-cookie-manager', () => ({
  __esModule: true,
  default: { get: jest.fn() },
}));
jest.mock('@plugins/helpers/fetch', () => ({ fetchApi: jest.fn() }));

const mockFetch = fetchApi as jest.MockedFunction<typeof fetchApi>;
const mockGetCookies = CookieManager.get as jest.MockedFunction<
  typeof CookieManager.get
>;

const auth = { accessToken: 'wordpress_logged_in_abc', expiresAt: new Date() };

const respond = (body: string) =>
  ({ ok: true, status: 200, text: async () => body }) as Response;

/* Markup trimmed to the parts the parsers read, following novelupdates.com's pages. */
const listedPage = (listId: number) => `
  <div class="sticon">
    <img src="/wp-content/themes/ndupdates-child/js/selected.png">
    <span class="sttitle"><a href="https://www.novelupdates.com/reading-list/?list=${listId}">List</a></span>
  </div>`;
const unlistedPage = `
  <div class="sticon"><img src="/wp-content/themes/ndupdates-child/js/addme.png"></div>`;

const logIn = () =>
  mockGetCookies.mockResolvedValue({
    wordpress_logged_in_abc: {
      name: 'wordpress_logged_in_abc',
      value: 'user|token',
    },
  });

describe('NovelUpdates parsers', () => {
  it('reads search results, falling back to the slug without a numeric ID', () => {
    const html = `
      <div class="search_main_box_nu">
        <div class="search_img_nu"><img src="/img/cover1.jpg"></div>
        <div class="search_title">
          <a href="https://www.novelupdates.com/series/a-novel/">A Novel</a>
          <span id="sid1234"></span>
        </div>
      </div>
      <div class="search_main_box_nu">
        <div class="search_img_nu"><img src="https://cdn.novelupdates.com/c2.jpg"></div>
        <div class="search_title">
          <a href="https://www.novelupdates.com/series/other-novel/">Other Novel</a>
        </div>
      </div>`;

    expect(parseSearchResults(html)).toEqual([
      {
        id: 1234,
        title: 'A Novel',
        coverImage: 'https://www.novelupdates.com/img/cover1.jpg',
      },
      {
        id: 'other-novel',
        title: 'Other Novel',
        coverImage: 'https://cdn.novelupdates.com/c2.jpg',
      },
    ]);
  });

  it('finds the series ID from any of the places the page shows it', () => {
    expect(
      parseSeriesId(
        '<link rel="shortlink" href="https://www.novelupdates.com/?p=42">',
      ),
    ).toBe(42);
    expect(
      parseSeriesId('<a href="/activity-stats/?seriesid=43">Stats</a>'),
    ).toBe(43);
    expect(parseSeriesId('<input id="mypostid" value="44">')).toBe(44);
    expect(parseSeriesId('<div></div>')).toBeUndefined();
  });

  it('reads the reading list, and treats a page without the list widget as logged out', () => {
    expect(parseReadingListState(listedPage(3))).toEqual({ listId: 3 });
    expect(parseReadingListState(unlistedPage)).toBeNull();
    expect(() => parseReadingListState('<div></div>')).toThrow(
      SESSION_EXPIRED_MESSAGE,
    );
  });

  it('parses notes with quotes and a trailing admin-ajax "0"', () => {
    expect(
      parseNotesResponse(
        '{"notes":"Said \\"wow\\"<br/>total chapters read: 5","tags":"fav"}0',
      ),
    ).toEqual({
      notes: 'Said "wow"<br/>total chapters read: 5',
      tags: 'fav',
    });
    expect(() => parseNotesResponse('0')).toThrow(SESSION_EXPIRED_MESSAGE);
    expect(() => parseNotesResponse('<html>')).toThrow();
  });

  it('changes only the progress line of the notes', () => {
    expect(writeProgressToNotes('', 3)).toBe('total chapters read: 3');
    expect(writeProgressToNotes('Said "wow"', 3)).toBe(
      'Said "wow"<br/>total chapters read: 3',
    );
    expect(writeProgressToNotes('a<br/>Total Chapters Read: 2<br/>b', 7)).toBe(
      'a<br/>total chapters read: 7<br/>b',
    );
  });
});

describe('NovelUpdates tracker', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    logIn();
  });

  it('adds an unlisted series to the Reading list when it is linked', async () => {
    mockFetch
      .mockResolvedValueOnce(respond(unlistedPage))
      .mockResolvedValueOnce(respond(''));

    await expect(
      novelUpdatesTracker.getUserListEntry(42, auth),
    ).resolves.toEqual({ status: 'CURRENT', progress: 0, score: 0 });

    expect(mockFetch).toHaveBeenLastCalledWith(
      'https://www.novelupdates.com/updatelist.php?sid=42&lid=0&act=move',
      expect.anything(),
    );
  });

  it('reads status and progress of a listed series', async () => {
    mockFetch
      .mockResolvedValueOnce(respond(listedPage(1)))
      .mockResolvedValueOnce(
        respond('{"notes":"total chapters read: 12","tags":""}'),
      );

    await expect(
      novelUpdatesTracker.getUserListEntry(42, auth),
    ).resolves.toEqual({ status: 'COMPLETED', progress: 12, score: 0 });
  });

  it('saves progress without losing the rest of the notes or the tags', async () => {
    mockFetch
      .mockResolvedValueOnce(respond(listedPage(0)))
      .mockResolvedValueOnce(
        respond(
          '{"notes":"Said \\"wow\\"<br/>total chapters read: 4","tags":"fav"}0',
        ),
      )
      .mockResolvedValueOnce(respond(''));

    await expect(
      novelUpdatesTracker.updateUserListEntry(42, { progress: 9 }, auth),
    ).resolves.toEqual({ status: 'CURRENT', progress: 9, score: 0 });

    const [url, init] = mockFetch.mock.calls[2];
    expect(url).toBe('https://www.novelupdates.com/wp-admin/admin-ajax.php');
    expect(
      Object.fromEntries(new URLSearchParams(init!.body as string)),
    ).toEqual({
      action: 'wi_rlnotes',
      strSID: '42',
      strNotes: 'Said "wow"<br/>total chapters read: 9',
      strTags: 'fav',
    });
  });

  it('does not write notes it could not read', async () => {
    mockFetch
      .mockResolvedValueOnce(respond(listedPage(0)))
      .mockResolvedValueOnce(respond('<html>error</html>'));

    await expect(
      novelUpdatesTracker.updateUserListEntry(42, { progress: 9 }, auth),
    ).rejects.toThrow();
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('moves the series when the status changes', async () => {
    mockFetch
      .mockResolvedValueOnce(respond(''))
      .mockResolvedValueOnce(
        respond('{"notes":"total chapters read: 4","tags":""}'),
      );

    await expect(
      novelUpdatesTracker.updateUserListEntry(42, { status: 'PAUSED' }, auth),
    ).resolves.toEqual({ status: 'PAUSED', progress: 4, score: 0 });
    expect(mockFetch).toHaveBeenNthCalledWith(
      1,
      'https://www.novelupdates.com/updatelist.php?sid=42&lid=3&act=move',
      expect.anything(),
    );
  });

  it('looks up the numeric ID of a series found only by its slug', async () => {
    mockFetch
      .mockResolvedValueOnce(
        respond(
          '<link rel="shortlink" href="https://www.novelupdates.com/?p=77">',
        ),
      )
      .mockResolvedValueOnce(respond(listedPage(2)))
      .mockResolvedValueOnce(respond('{"notes":"","tags":""}'));

    await expect(
      novelUpdatesTracker.getUserListEntry('slug-only-novel', auth),
    ).resolves.toEqual({ status: 'PLANNING', progress: 0, score: 0 });
    expect(mockFetch).toHaveBeenNthCalledWith(
      1,
      'https://www.novelupdates.com/series/slug-only-novel/',
      expect.anything(),
    );
  });

  it('asks the user to log in again once the session cookie is gone', async () => {
    mockGetCookies.mockResolvedValue({});

    await expect(
      novelUpdatesTracker.getUserListEntry(42, auth),
    ).rejects.toThrow(SESSION_EXPIRED_MESSAGE);
    expect(mockFetch).not.toHaveBeenCalled();
  });
});

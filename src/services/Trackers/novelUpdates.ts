import { load } from 'cheerio';
import CookieManager from '@preeternal/react-native-cookie-manager';
import { fetchApi } from '@plugins/helpers/fetch';
import {
  AuthenticationResult,
  SearchResult,
  Tracker,
  UserListEntry,
  UserListStatus,
} from './index';

/*
 * NovelUpdates has no public API. This tracker reuses the requests the
 * website's own pages make, authenticated by the WordPress session cookie the
 * user gets by logging in through a WebView. React Native's fetch on Android
 * shares the WebView cookie store, so requests carry that session without
 * setting a Cookie header; fetchApi sends the same user agent the WebView
 * used, which Cloudflare's clearance cookie is bound to.
 */

export const NOVEL_UPDATES_BASE_URL = 'https://www.novelupdates.com';
export const NOVEL_UPDATES_LOGIN_URL = `${NOVEL_UPDATES_BASE_URL}/login/`;

const LOGIN_COOKIE_PREFIX = 'wordpress_logged_in';
const AJAX_URL = `${NOVEL_UPDATES_BASE_URL}/wp-admin/admin-ajax.php`;
/* WordPress keeps a "remember me" login for 14 days. */
const DEFAULT_SESSION_MS = 14 * 24 * 60 * 60 * 1000;

/*
 * NovelUpdates has no chapter counter, so progress lives in a line of the
 * user's own notes for the series.
 */
const PROGRESS_PATTERN = /total chapters read:\s*(\d+)/i;
const progressLine = (chapters: number) => `total chapters read: ${chapters}`;

/* IDs of the reading lists every NovelUpdates account starts with. */
const LIST_READING = 0;
const LIST_COMPLETED = 1;
const LIST_PLAN_TO_READ = 2;
const LIST_ON_HOLD = 3;
const LIST_DROPPED = 4;

const listToNormalized: Record<number, UserListStatus> = {
  [LIST_READING]: 'CURRENT',
  [LIST_COMPLETED]: 'COMPLETED',
  [LIST_PLAN_TO_READ]: 'PLANNING',
  [LIST_ON_HOLD]: 'PAUSED',
  [LIST_DROPPED]: 'DROPPED',
  5: 'DROPPED',
};

const normalizedToList: Record<UserListStatus, number> = {
  CURRENT: LIST_READING,
  REPEATING: LIST_READING,
  COMPLETED: LIST_COMPLETED,
  PLANNING: LIST_PLAN_TO_READ,
  PAUSED: LIST_ON_HOLD,
  DROPPED: LIST_DROPPED,
};

export const SESSION_EXPIRED_MESSAGE =
  'NovelUpdates session expired. Log in again in Settings › Tracking.';

/** The user's list for a series: `null` when it is on none of their lists. */
export type ReadingListState = { listId: number } | null;

export type SeriesNotes = { notes: string; tags: string };

const absoluteUrl = (src: string) =>
  !src || /^https?:\/\//.test(src)
    ? src
    : `${NOVEL_UPDATES_BASE_URL}${src.startsWith('/') ? '' : '/'}${src}`;

const slugFromUrl = (url: string) =>
  url.match(/\/series\/([^/?#]+)/)?.[1] ?? '';

export const parseSearchResults = (html: string): SearchResult[] => {
  const $ = load(html);
  const results: SearchResult[] = [];

  $('div.search_main_box_nu').each((_, element) => {
    const box = $(element);
    const titleLink = box.find('.search_title a').first();
    const url = titleLink.attr('href') ?? '';
    const title = titleLink.text().trim();
    const sid = box
      .find('span[id^=sid]')
      .first()
      .attr('id')
      ?.match(/^sid(\d+)$/)?.[1];
    const id = sid ? Number(sid) : slugFromUrl(url);

    if (!title || !id) {
      return;
    }

    results.push({
      id,
      title,
      coverImage: absoluteUrl(
        box.find('.search_img_nu img').first().attr('src') ?? '',
      ),
    });
  });

  return results;
};

/** The numeric series ID that NovelUpdates' list and notes requests use. */
export const parseSeriesId = (html: string): number | undefined => {
  const $ = load(html);
  const candidates = [
    $('link[rel=shortlink]')
      .attr('href')
      ?.match(/[?&]p=(\d+)/)?.[1],
    $('a[href*="activity-stats"]')
      .attr('href')
      ?.match(/seriesid=(\d+)/)?.[1],
    $('input#mypostid').attr('value'),
  ];
  const id = candidates.find(value => value && /^\d+$/.test(value));
  return id ? Number(id) : undefined;
};

/**
 * Reads which of the user's lists a series is on from its page. Throws when
 * the page has no list widget at all, which is what a logged-out visitor sees.
 */
export const parseReadingListState = (html: string): ReadingListState => {
  const $ = load(html);
  const widget = $('div.sticon');

  if (widget.length === 0) {
    throw new Error(SESSION_EXPIRED_MESSAGE);
  }
  if (widget.find('img[src*="addme.png"]').length > 0) {
    return null;
  }

  const listId = widget
    .find('span.sttitle a')
    .attr('href')
    ?.match(/[?&]list=(\d+)/)?.[1];
  if (listId === undefined) {
    throw new Error('Could not read the NovelUpdates reading list');
  }
  return { listId: Number(listId) };
};

/**
 * Parses the notes request's answer. WordPress' admin-ajax often appends a
 * stray "0" to the JSON body; a bare "0" or "-1" means the request was not
 * logged in.
 */
export const parseNotesResponse = (text: string): SeriesNotes => {
  const trimmed = text.trim();
  if (trimmed === '0' || trimmed === '-1') {
    throw new Error(SESSION_EXPIRED_MESSAGE);
  }

  let data: unknown;
  try {
    data = JSON.parse(trimmed.replace(/}\s*-?\d+$/, '}'));
  } catch {
    throw new Error('Could not read the NovelUpdates notes');
  }

  const { notes, tags } = (data ?? {}) as Record<string, unknown>;
  return {
    notes: typeof notes === 'string' ? notes : '',
    tags: typeof tags === 'string' ? tags : '',
  };
};

export const readProgressFromNotes = (notes: string): number => {
  const match = notes.match(PROGRESS_PATTERN);
  return match ? Number(match[1]) : 0;
};

/** Sets the progress line in the notes, leaving everything else as it is. */
export const writeProgressToNotes = (notes: string, chapters: number) => {
  if (PROGRESS_PATTERN.test(notes)) {
    return notes.replace(PROGRESS_PATTERN, progressLine(chapters));
  }
  return notes
    ? `${notes}<br/>${progressLine(chapters)}`
    : progressLine(chapters);
};

const findLoginCookie = async () => {
  const cookies = await CookieManager.get(NOVEL_UPDATES_BASE_URL);
  return Object.values(cookies).find(cookie =>
    cookie.name.startsWith(LOGIN_COOKIE_PREFIX),
  );
};

/**
 * Builds the tracker's credentials from the WebView's cookies once the user
 * has logged in there. Returns `undefined` while they are not logged in yet.
 */
export const getNovelUpdatesSession = async (): Promise<
  AuthenticationResult | undefined
> => {
  const cookie = await findLoginCookie();
  if (!cookie) {
    return undefined;
  }

  const expires = cookie.expires ? new Date(cookie.expires) : undefined;
  return {
    /* Not a secret: the session itself stays in the cookie store. */
    accessToken: cookie.name,
    expiresAt:
      expires && !isNaN(expires.getTime())
        ? expires
        : new Date(Date.now() + DEFAULT_SESSION_MS),
  };
};

const ensureLoggedIn = async () => {
  if (!(await findLoginCookie())) {
    throw new Error(SESSION_EXPIRED_MESSAGE);
  }
};

const request = async (url: string, init?: Parameters<typeof fetchApi>[1]) => {
  const response = await fetchApi(url, {
    ...init,
    headers: {
      Referer: `${NOVEL_UPDATES_BASE_URL}/`,
      ...(init?.headers as Record<string, string> | undefined),
    },
  });
  if (!response.ok) {
    throw new Error(`NovelUpdates answered with HTTP ${response.status}`);
  }
  return response.text();
};

const postAjax = (params: Record<string, string>) =>
  request(AJAX_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: new URLSearchParams(params).toString(),
  });

/* Series found by slug only; their numeric IDs, looked up once per session. */
const seriesIdCache = new Map<string, number>();

const resolveSeriesId = async (id: number | string): Promise<number> => {
  if (typeof id === 'number' || /^\d+$/.test(id)) {
    return Number(id);
  }

  const cached = seriesIdCache.get(id);
  if (cached !== undefined) {
    return cached;
  }

  const html = await request(
    `${NOVEL_UPDATES_BASE_URL}/series/${encodeURIComponent(id)}/`,
  );
  const seriesId = parseSeriesId(html);
  if (seriesId === undefined) {
    throw new Error('Could not find this series on NovelUpdates');
  }
  seriesIdCache.set(id, seriesId);
  return seriesId;
};

const getListState = async (seriesId: number) =>
  parseReadingListState(
    await request(`${NOVEL_UPDATES_BASE_URL}/series/?p=${seriesId}`),
  );

const moveToList = (seriesId: number, listId: number) =>
  request(
    `${NOVEL_UPDATES_BASE_URL}/updatelist.php?sid=${seriesId}&lid=${listId}&act=move`,
  );

const getNotes = async (seriesId: number) =>
  parseNotesResponse(
    await postAjax({ action: 'wi_notestagsfic', strSID: String(seriesId) }),
  );

const setProgress = async (seriesId: number, chapters: number) => {
  const { notes, tags } = await getNotes(seriesId);
  const updated = writeProgressToNotes(notes, chapters);
  if (updated !== notes) {
    await postAjax({
      action: 'wi_rlnotes',
      strSID: String(seriesId),
      strNotes: updated,
      strTags: tags,
    });
  }
};

const statusOf = (state: ReadingListState): UserListStatus =>
  (state && listToNormalized[state.listId]) || 'CURRENT';

export const novelUpdatesTracker: Tracker = {
  authenticate: async () => {
    /* The settings screen logs in through a WebView instead. */
    throw new Error('Log in to NovelUpdates from Settings › Tracking');
  },

  revalidate: async () => {
    const session = await getNovelUpdatesSession();
    if (!session) {
      throw new Error(SESSION_EXPIRED_MESSAGE);
    }
    return session;
  },

  handleSearch: async search => {
    const query = encodeURIComponent(search.trim()).replace(/%20/g, '+');
    const html = await request(
      `${NOVEL_UPDATES_BASE_URL}/series-finder/?sf=1&sh=${query}&sort=sdate&order=desc`,
    );
    return parseSearchResults(html);
  },

  getUserListEntry: async id => {
    await ensureLoggedIn();
    const seriesId = await resolveSeriesId(id);
    const state = await getListState(seriesId);

    if (!state) {
      await moveToList(seriesId, LIST_READING);
      return { status: 'CURRENT', progress: 0, score: 0 };
    }

    const { notes } = await getNotes(seriesId);
    return {
      status: statusOf(state),
      progress: readProgressFromNotes(notes),
      score: 0,
    };
  },

  updateUserListEntry: async (id, payload) => {
    await ensureLoggedIn();
    const seriesId = await resolveSeriesId(id);
    const result: UserListEntry = { status: 'CURRENT', progress: 0, score: 0 };

    if (payload.status) {
      await moveToList(seriesId, normalizedToList[payload.status]);
      result.status = payload.status;
    } else {
      result.status = statusOf(await getListState(seriesId));
    }

    if (payload.progress !== undefined) {
      const progress = Math.max(0, Math.floor(payload.progress));
      await setProgress(seriesId, progress);
      result.progress = progress;
    } else {
      result.progress = readProgressFromNotes((await getNotes(seriesId)).notes);
    }

    return result;
  },
};

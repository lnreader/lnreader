import { AppState } from 'react-native';

import { getSiteCheckPromptEnabled } from '@hooks/persisted/useSettings';
import {
  ChallengeVerificationRequest,
  completeChallengeVerification,
  DECLINED_COOLDOWN_MS,
  isChallengeResponse,
  requestChallengeVerification,
  resetChallengeVerificationForTests,
  subscribeChallengeVerification,
  suppressSiteCheckForPlugin,
  VERIFICATION_TIMEOUT_MS,
  withInteractiveSiteCheck,
} from '../challengeVerification';
import { fetchApi, fetchText } from '../fetch';
import {
  completeHiddenWebviewRequest,
  fetchViaWebviewForSite,
  isPossibleSiteCheckStatus,
  resultAfterHttpError,
  subscribeHiddenWebview,
} from '../hiddenWebview';

jest.mock('@hooks/persisted/useSettings', () => ({
  getSiteCheckPromptEnabled: jest.fn(() => true),
}));
jest.mock('@hooks/persisted/useUserAgent', () => ({
  getUserAgent: () => 'TestAgent/1.0',
}));
jest.mock('@modules/native-file', () => ({}));

const CHALLENGE_PAGE =
  '<html><head><title>Just a moment...</title></head><body></body></html>';
const SITE_PAGE =
  '<html><head><title>Chapter 1</title></head><body>text</body></html>';

type FakeResponse = {
  status: number;
  url: string;
  ok: boolean;
  headers: { get: (name: string) => string | null };
  clone: () => FakeResponse;
  text: () => Promise<string>;
  blob: () => Promise<Blob>;
};

const fakeResponse = (
  status: number,
  body: string,
  headers: Record<string, string> = {},
  url = '',
): FakeResponse => {
  const lower = Object.fromEntries(
    Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]),
  );
  const res: FakeResponse = {
    status,
    url,
    ok: status >= 200 && status < 300,
    headers: { get: name => lower[name.toLowerCase()] ?? null },
    clone: () => fakeResponse(status, body, headers, url),
    text: async () => body,
    blob: async () => new Blob([body]),
  };
  return res;
};

const challenge = (url = '') =>
  fakeResponse(
    403,
    CHALLENGE_PAGE,
    {
      server: 'cloudflare',
      'cf-mitigated': 'challenge',
    },
    url,
  );

const setAppState = (state: string) =>
  Object.defineProperty(AppState, 'currentState', {
    value: state,
    configurable: true,
  });

/** A host that answers every check it is shown with `passed`. */
const mountHost = (
  passed: boolean,
  seen: ChallengeVerificationRequest[] = [],
) =>
  subscribeChallengeVerification(req => {
    if (!req) {
      return;
    }
    seen.push(req);
    Promise.resolve().then(() => completeChallengeVerification(req.id, passed));
  });

describe('challengeVerification', () => {
  beforeEach(() => {
    resetChallengeVerificationForTests();
    setAppState('active');
    jest.mocked(getSiteCheckPromptEnabled).mockReturnValue(true);
  });

  describe('isChallengeResponse', () => {
    it('recognises the cf-mitigated header', async () => {
      await expect(
        isChallengeResponse(challenge() as unknown as Response),
      ).resolves.toBe(true);
    });

    it('recognises an older Cloudflare challenge page by its title', async () => {
      const res = fakeResponse(503, CHALLENGE_PAGE, { server: 'cloudflare' });
      await expect(
        isChallengeResponse(res as unknown as Response),
      ).resolves.toBe(true);
    });

    it('ignores errors from other servers and ordinary pages', async () => {
      await expect(
        isChallengeResponse(
          fakeResponse(403, CHALLENGE_PAGE, {
            server: 'nginx',
          }) as unknown as Response,
        ),
      ).resolves.toBe(false);
      await expect(
        isChallengeResponse(
          fakeResponse(403, SITE_PAGE, {
            server: 'cloudflare',
          }) as unknown as Response,
        ),
      ).resolves.toBe(false);
      await expect(
        isChallengeResponse(
          fakeResponse(200, CHALLENGE_PAGE, {
            server: 'cloudflare',
          }) as unknown as Response,
        ),
      ).resolves.toBe(false);
    });
  });

  describe('requestChallengeVerification', () => {
    it('shows nothing and answers false when no host is mounted', async () => {
      await expect(
        requestChallengeVerification('https://site.test/a'),
      ).resolves.toBe(false);
    });

    it('answers false when the setting is off or the app is not in front', async () => {
      const seen: ChallengeVerificationRequest[] = [];
      const unsubscribe = mountHost(true, seen);
      try {
        jest.mocked(getSiteCheckPromptEnabled).mockReturnValue(false);
        await expect(
          requestChallengeVerification('https://site.test/a'),
        ).resolves.toBe(false);

        jest.mocked(getSiteCheckPromptEnabled).mockReturnValue(true);
        setAppState('background');
        await expect(
          requestChallengeVerification('https://site.test/a'),
        ).resolves.toBe(false);
        expect(seen).toHaveLength(0);
      } finally {
        unsubscribe();
      }
    });

    it('rejects URLs that are not http(s)', async () => {
      const unsubscribe = mountHost(true);
      try {
        await expect(
          requestChallengeVerification('javascript:alert(1)'),
        ).resolves.toBe(false);
      } finally {
        unsubscribe();
      }
    });

    it('shows one check per site for concurrent requests and passes on the user agent', async () => {
      const seen: ChallengeVerificationRequest[] = [];
      const unsubscribe = mountHost(true, seen);
      try {
        const results = await Promise.all([
          requestChallengeVerification('https://site.test/a', 'Agent/A'),
          requestChallengeVerification('https://site.test/b', 'Agent/A'),
        ]);
        expect(results).toEqual([true, true]);
        expect(seen).toHaveLength(1);
        expect(seen[0]).toMatchObject({
          url: 'https://site.test/a',
          origin: 'https://site.test',
          userAgent: 'Agent/A',
        });
      } finally {
        unsubscribe();
      }
    });

    it('does not ask again for a site the person closed a short while ago', async () => {
      const seen: ChallengeVerificationRequest[] = [];
      const unsubscribe = mountHost(false, seen);
      const now = jest.spyOn(Date, 'now');
      try {
        now.mockReturnValue(1_000);
        await expect(
          requestChallengeVerification('https://site.test/a'),
        ).resolves.toBe(false);
        await expect(
          requestChallengeVerification('https://site.test/b'),
        ).resolves.toBe(false);
        expect(seen).toHaveLength(1);

        now.mockReturnValue(1_000 + DECLINED_COOLDOWN_MS + 1);
        await requestChallengeVerification('https://site.test/c');
        expect(seen).toHaveLength(2);
      } finally {
        now.mockRestore();
        unsubscribe();
      }
    });

    it('gives up on a check left open too long', async () => {
      jest.useFakeTimers();
      const unsubscribe = subscribeChallengeVerification(() => undefined);
      try {
        const pending = requestChallengeVerification('https://site.test/a');
        jest.advanceTimersByTime(VERIFICATION_TIMEOUT_MS);
        await expect(pending).resolves.toBe(false);
      } finally {
        unsubscribe();
        jest.useRealTimers();
      }
    });

    it('times each check from when it is shown, not from when it was queued', async () => {
      jest.useFakeTimers();
      const seen: ChallengeVerificationRequest[] = [];
      const unsubscribe = subscribeChallengeVerification(req => {
        if (req) {
          seen.push(req);
        }
      });
      try {
        let firstDone = false;
        let secondDone = false;
        requestChallengeVerification('https://one.test/a').then(() => {
          firstDone = true;
        });
        requestChallengeVerification('https://two.test/a').then(() => {
          secondDone = true;
        });
        expect(seen.map(r => r.origin)).toEqual(['https://one.test']);

        jest.advanceTimersByTime(VERIFICATION_TIMEOUT_MS);
        await Promise.resolve();
        expect(firstDone).toBe(true);
        expect(secondDone).toBe(false);
        expect(seen.map(r => r.origin)).toEqual([
          'https://one.test',
          'https://two.test',
        ]);

        jest.advanceTimersByTime(VERIFICATION_TIMEOUT_MS - 1);
        await Promise.resolve();
        expect(secondDone).toBe(false);
        jest.advanceTimersByTime(1);
        await Promise.resolve();
        expect(secondDone).toBe(true);
      } finally {
        unsubscribe();
        jest.useRealTimers();
      }
    });

    it('settles open checks as not passed when the last host unmounts', async () => {
      const unsubscribe = subscribeChallengeVerification(() => undefined);
      const pending = requestChallengeVerification('https://site.test/a');
      unsubscribe();
      await expect(pending).resolves.toBe(false);
    });
  });

  describe('plugin fetches', () => {
    const originalFetch = global.fetch;
    afterEach(() => {
      global.fetch = originalFetch;
    });

    it('asks again after the person passes the check', async () => {
      const fetchMock = jest
        .fn()
        .mockResolvedValueOnce(challenge())
        .mockResolvedValueOnce(fakeResponse(200, SITE_PAGE));
      global.fetch = fetchMock as unknown as typeof fetch;
      const seen: ChallengeVerificationRequest[] = [];
      const unsubscribe = mountHost(true, seen);
      try {
        const res = await fetchApi('https://site.test/novel', {
          headers: { 'user-agent': 'Plugin/2.0' },
        });
        expect(res.status).toBe(200);
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(seen[0].userAgent).toBe('Plugin/2.0');
      } finally {
        unsubscribe();
      }
    });

    it('shows the check on the page a redirect ended on', async () => {
      const fetchMock = jest
        .fn()
        .mockResolvedValueOnce(challenge('https://www.site.test/novel'))
        .mockResolvedValueOnce(fakeResponse(200, SITE_PAGE));
      global.fetch = fetchMock as unknown as typeof fetch;
      const seen: ChallengeVerificationRequest[] = [];
      const unsubscribe = mountHost(true, seen);
      try {
        const res = await fetchApi('http://site.test/novel');
        expect(res.status).toBe(200);
        expect(seen[0]).toMatchObject({
          url: 'https://www.site.test/novel',
          origin: 'https://www.site.test',
        });
        expect(fetchMock.mock.calls[1][0]).toBe('http://site.test/novel');
      } finally {
        unsubscribe();
      }
    });

    it('returns the challenged answer when the check is not passed', async () => {
      const fetchMock = jest.fn().mockResolvedValue(challenge());
      global.fetch = fetchMock as unknown as typeof fetch;
      const unsubscribe = mountHost(false);
      try {
        const res = await fetchApi('https://site.test/novel');
        expect(res.status).toBe(403);
        expect(fetchMock).toHaveBeenCalledTimes(1);
      } finally {
        unsubscribe();
      }
    });

    it('does not touch ordinary answers', async () => {
      const fetchMock = jest.fn().mockResolvedValue(fakeResponse(404, 'gone'));
      global.fetch = fetchMock as unknown as typeof fetch;
      const seen: ChallengeVerificationRequest[] = [];
      const unsubscribe = mountHost(true, seen);
      try {
        const res = await fetchApi('https://site.test/missing');
        expect(res.status).toBe(404);
        expect(seen).toHaveLength(0);
        expect(fetchMock).toHaveBeenCalledTimes(1);
      } finally {
        unsubscribe();
      }
    });

    it('stops asking for a site whose check passes but whose answers stay blocked', async () => {
      // The page opens in a WebView without a check, yet the app's own
      // requests are still challenged.
      const fetchMock = jest.fn().mockResolvedValue(challenge());
      global.fetch = fetchMock as unknown as typeof fetch;
      const seen: ChallengeVerificationRequest[] = [];
      const unsubscribe = mountHost(true, seen);
      try {
        const first = await fetchApi('https://site.test/a');
        expect(first.status).toBe(403);
        expect(fetchMock).toHaveBeenCalledTimes(2);
        const second = await fetchApi('https://site.test/b');
        expect(second.status).toBe(403);
        expect(fetchMock).toHaveBeenCalledTimes(3);
        expect(seen).toHaveLength(1);
        // Another site is still asked.
        await fetchApi('https://other.test/a');
        expect(seen).toHaveLength(2);
      } finally {
        unsubscribe();
      }
    });

    it('asks again later for a site whose retried answer got through', async () => {
      const fetchMock = jest
        .fn()
        .mockResolvedValueOnce(challenge())
        .mockResolvedValueOnce(fakeResponse(200, SITE_PAGE))
        .mockResolvedValueOnce(challenge())
        .mockResolvedValueOnce(fakeResponse(200, SITE_PAGE));
      global.fetch = fetchMock as unknown as typeof fetch;
      const seen: ChallengeVerificationRequest[] = [];
      const unsubscribe = mountHost(true, seen);
      try {
        await fetchApi('https://site.test/a');
        const res = await fetchApi('https://site.test/b');
        expect(res.status).toBe(200);
        expect(seen).toHaveLength(2);
      } finally {
        unsubscribe();
      }
    });

    it('makes fetchText ask again after a passed check', async () => {
      const fetchMock = jest
        .fn()
        .mockResolvedValueOnce(challenge())
        .mockResolvedValueOnce(fakeResponse(200, SITE_PAGE));
      global.fetch = fetchMock as unknown as typeof fetch;
      const unsubscribe = mountHost(true);
      try {
        await fetchText('https://site.test/novel');
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(fetchMock.mock.calls[1][0]).toBe('https://site.test/novel');
      } finally {
        unsubscribe();
      }
    });
  });

  describe('hidden WebView fetches', () => {
    it('reads a page that answered 403, 429 or 503 before failing it', () => {
      expect([403, 429, 503].map(isPossibleSiteCheckStatus)).toEqual([
        true,
        true,
        true,
      ]);
      expect([400, 404, 500, 502].map(isPossibleSiteCheckStatus)).toEqual([
        false,
        false,
        false,
        false,
      ]);
      const httpError = new Error('fetchViaWebview: HTTP 403');
      const page = (html: string) => ({
        ok: true,
        url: 'https://site.test/c/1',
        html,
        title: '',
      });
      // A check page goes on to be shown; any other page fails as before.
      expect(resultAfterHttpError(page(CHALLENGE_PAGE), httpError)).toEqual(
        page(CHALLENGE_PAGE),
      );
      expect(resultAfterHttpError(page(SITE_PAGE), httpError)).toBe(httpError);
    });

    it('loads the page again after the person passes a check it ended on', async () => {
      const pages = [CHALLENGE_PAGE, SITE_PAGE];
      const unsubscribeHidden = subscribeHiddenWebview(req => {
        if (!req) {
          return;
        }
        const html = pages.shift() ?? '';
        Promise.resolve().then(() =>
          completeHiddenWebviewRequest(req.id, {
            ok: html === SITE_PAGE,
            url: req.url,
            html,
            title: '',
          }),
        );
      });
      const seen: ChallengeVerificationRequest[] = [];
      const unsubscribe = mountHost(true, seen);
      try {
        const res = await fetchViaWebviewForSite(
          'https://site.test/c/1',
          'https://site.test',
          { userAgent: 'Hidden/1.0' },
        );
        expect(res.html).toBe(SITE_PAGE);
        expect(seen).toHaveLength(1);
        expect(seen[0].userAgent).toBe('Hidden/1.0');
      } finally {
        unsubscribe();
        unsubscribeHidden();
      }
    });

    it('stops asking when the page stays a check after a passed one', async () => {
      const unsubscribeHidden = subscribeHiddenWebview(req => {
        if (!req) {
          return;
        }
        Promise.resolve().then(() =>
          completeHiddenWebviewRequest(req.id, {
            ok: false,
            url: req.url,
            html: CHALLENGE_PAGE,
            title: '',
          }),
        );
      });
      const seen: ChallengeVerificationRequest[] = [];
      const unsubscribe = mountHost(true, seen);
      try {
        await fetchViaWebviewForSite(
          'https://site.test/c/1',
          'https://site.test',
        );
        const res = await fetchViaWebviewForSite(
          'https://site.test/c/2',
          'https://site.test',
        );
        expect(res.html).toBe(CHALLENGE_PAGE);
        expect(seen).toHaveLength(1);
      } finally {
        unsubscribe();
        unsubscribeHidden();
      }
    });
  });

  describe('per-plugin site check suppression', () => {
    it('skips interactive prompts for suppressed plugins without triggering cooldown and overrides via withInteractiveSiteCheck', async () => {
      const seen: ChallengeVerificationRequest[] = [];
      const unsubscribe = mountHost(true, seen);
      const originalFetch = globalThis.fetch;
      const fetchMock = jest.fn(async () => challenge('https://site.test/ch'));
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      const unsubscribeHidden = subscribeHiddenWebview(req => {
        if (!req) {
          return;
        }
        Promise.resolve().then(() =>
          completeHiddenWebviewRequest(req.id, {
            ok: false,
            url: req.url,
            html: CHALLENGE_PAGE,
            title: '',
          }),
        );
      });

      try {
        const release = suppressSiteCheckForPlugin('plugin-a');
        try {
          jest.mocked(getSiteCheckPromptEnabled).mockClear();
          const challengeRes = challenge('https://site.test/ch');
          const cloneSpy = jest.spyOn(challengeRes, 'clone');
          fetchMock.mockResolvedValueOnce(challengeRes);

          await expect(
            requestChallengeVerification(
              'https://site.test/a',
              undefined,
              'plugin-a',
            ),
          ).resolves.toBe(false);

          await expect(
            fetchApi('https://site.test/a', undefined, 'plugin-a'),
          ).resolves.toMatchObject({ status: 403 });
          expect(cloneSpy).not.toHaveBeenCalled();
          expect(getSiteCheckPromptEnabled).not.toHaveBeenCalled();

          await expect(
            fetchViaWebviewForSite(
              'https://site.test/a',
              'https://site.test',
              undefined,
              'plugin-a',
            ),
          ).resolves.toMatchObject({ html: CHALLENGE_PAGE });

          expect(seen).toHaveLength(0);

          // Unrelated plugin is not suppressed
          await expect(
            requestChallengeVerification(
              'https://other.test/b',
              undefined,
              'plugin-b',
            ),
          ).resolves.toBe(true);
          expect(seen).toHaveLength(1);

          // Concurrent interactive request overrides active suppression for plugin-a
          await withInteractiveSiteCheck('plugin-a', async () => {
            await expect(
              requestChallengeVerification(
                'https://site.test/a',
                undefined,
                'plugin-a',
              ),
            ).resolves.toBe(true);
          });
          expect(seen).toHaveLength(2);
        } finally {
          release();
        }

        // Releasing does not leave a declined cooldown
        await expect(
          requestChallengeVerification(
            'https://site.test/a',
            undefined,
            'plugin-a',
          ),
        ).resolves.toBe(true);
        expect(seen).toHaveLength(3);
      } finally {
        globalThis.fetch = originalFetch;
        unsubscribe();
        unsubscribeHidden();
      }
    });
  });
});

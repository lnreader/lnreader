import { AppState } from 'react-native';

import { getSiteCheckPromptEnabled } from '@hooks/persisted/useSettings';
import { isChallengeHtml } from './pluginError';

/**
 * A site check (a Cloudflare challenge) that a plugin request ran into and
 * that only the person can pass. The host component shows `url` in a visible
 * WebView with `userAgent`, because the clearance cookie the site sets is
 * bound to the user agent that earned it.
 */
export interface ChallengeVerificationRequest {
  id: number;
  url: string;
  origin: string;
  userAgent?: string;
}

type Entry = ChallengeVerificationRequest & {
  settle: (passed: boolean) => void;
};

type Listener = (req: ChallengeVerificationRequest | null) => void;

/** After the person closes a check, the same site does not ask again for this long. */
export const DECLINED_COOLDOWN_MS = 5 * 60 * 1000;
/** A check shown this long without being passed counts as not passed. */
export const VERIFICATION_TIMEOUT_MS = 5 * 60 * 1000;

const CHALLENGE_STATUSES = [403, 429, 503];

let nextId = 1;
let active: Entry | null = null;
const queue: Entry[] = [];
const listeners = new Set<Listener>();
const pendingByOrigin = new Map<string, Promise<boolean>>();
const declinedUntil = new Map<string, number>();
const timers = new Map<number, ReturnType<typeof setTimeout>>();
const suppressedPlugins = new Map<string, number>();
const interactivePlugins = new Map<string, number>();

const decrementPluginCounter = (
  counts: Map<string, number>,
  pluginId: string,
) => {
  const count = (counts.get(pluginId) ?? 0) - 1;
  if (count > 0) {
    counts.set(pluginId, count);
  } else {
    counts.delete(pluginId);
  }
};

export const isPluginSiteCheckSuppressed = (pluginId?: string): boolean =>
  pluginId !== undefined &&
  (suppressedPlugins.get(pluginId) ?? 0) > 0 &&
  (interactivePlugins.get(pluginId) ?? 0) === 0;

export const suppressSiteCheckForPlugin = (pluginId: string): (() => void) => {
  suppressedPlugins.set(pluginId, (suppressedPlugins.get(pluginId) ?? 0) + 1);
  let released = false;
  return () => {
    if (released) {
      return;
    }
    released = true;
    decrementPluginCounter(suppressedPlugins, pluginId);
  };
};

export const withInteractiveSiteCheck = async <T>(
  pluginId: string,
  task: () => Promise<T>,
): Promise<T> => {
  interactivePlugins.set(pluginId, (interactivePlugins.get(pluginId) ?? 0) + 1);
  try {
    return await task();
  } finally {
    decrementPluginCounter(interactivePlugins, pluginId);
  }
};

const toPublic = (entry: Entry | null): ChallengeVerificationRequest | null =>
  entry
    ? {
        id: entry.id,
        url: entry.url,
        origin: entry.origin,
        userAgent: entry.userAgent,
      }
    : null;

const notify = () => {
  const req = toPublic(active);
  listeners.forEach(listener => listener(req));
};

const pump = () => {
  if (active || queue.length === 0 || listeners.size === 0) {
    return;
  }
  const entry = queue.shift() ?? null;
  active = entry;
  if (entry) {
    // The time runs from when the page is shown, not from when the check
    // joined the queue behind other sites' checks.
    timers.set(
      entry.id,
      setTimeout(() => finish(entry.id, false), VERIFICATION_TIMEOUT_MS),
    );
  }
  notify();
};

const settle = (entry: Entry, passed: boolean) => {
  const timer = timers.get(entry.id);
  if (timer !== undefined) {
    clearTimeout(timer);
    timers.delete(entry.id);
  }
  if (!passed) {
    declinedUntil.set(entry.origin, Date.now() + DECLINED_COOLDOWN_MS);
  }
  entry.settle(passed);
};

const finish = (id: number, passed: boolean) => {
  if (active?.id === id) {
    const entry = active;
    active = null;
    settle(entry, passed);
    notify();
    pump();
    return;
  }
  const index = queue.findIndex(entry => entry.id === id);
  if (index !== -1) {
    const [entry] = queue.splice(index, 1);
    settle(entry, passed);
  }
};

export const subscribeChallengeVerification = (
  listener: Listener,
): (() => void) => {
  listeners.add(listener);
  listener(toPublic(active));
  pump();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      if (active) {
        finish(active.id, false);
      }
      while (queue.length > 0) {
        finish(queue[0].id, false);
      }
    }
  };
};

/** Called by the host when the page no longer shows a check (`true`) or the person closed it. */
export const completeChallengeVerification = (id: number, passed: boolean) =>
  finish(id, passed);

const originOf = (url: string): string | undefined => {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
      ? parsed.origin
      : undefined;
  } catch {
    return undefined;
  }
};

/**
 * Shows the site's check to the person and resolves `true` once the page
 * behind it loads. Resolves `false`, without showing anything, when the
 * setting is off, the app is not in front, nothing can show the page, or the
 * person closed this site's check a short while ago; the caller then keeps
 * the response it had, and the plugin reports the block as before. Requests
 * for a site that is already being checked share that one page.
 */
export const requestChallengeVerification = (
  url: string,
  userAgent?: string,
  pluginId?: string,
): Promise<boolean> => {
  const origin = originOf(url);
  if (
    !origin ||
    isPluginSiteCheckSuppressed(pluginId) ||
    !getSiteCheckPromptEnabled() ||
    listeners.size === 0 ||
    AppState.currentState !== 'active' ||
    (declinedUntil.get(origin) ?? 0) > Date.now()
  ) {
    return Promise.resolve(false);
  }
  const pending = pendingByOrigin.get(origin);
  if (pending) {
    return pending;
  }

  const promise = new Promise<boolean>(resolve => {
    const id = nextId++;
    queue.push({
      id,
      url,
      origin,
      userAgent,
      settle: passed => {
        pendingByOrigin.delete(origin);
        resolve(passed);
      },
    });
    pump();
  });
  pendingByOrigin.set(origin, promise);
  return promise;
};

/**
 * Whether a response is a Cloudflare challenge page rather than the site.
 * Cloudflare marks challenges with `cf-mitigated: challenge`; older pages are
 * recognised by a Cloudflare server answering 403/429/503 with a challenge
 * title. Reads a clone, so the caller can still read the body.
 */
export const isChallengeResponse = async (res: Response): Promise<boolean> => {
  if (res.headers.get('cf-mitigated') === 'challenge') {
    return true;
  }
  if (CHALLENGE_STATUSES.indexOf(res.status) === -1) {
    return false;
  }
  const server = (res.headers.get('server') ?? '').toLowerCase();
  if (server.indexOf('cloudflare') === -1) {
    return false;
  }
  try {
    return isChallengeHtml(await res.clone().text());
  } catch {
    return false;
  }
};

/**
 * Records that a passed check did not let the request through: the site
 * still blocks the app's own requests although the page opens in a WebView.
 * Asking the person again would not help, so the site waits as if they had
 * closed its check.
 */
export const noteSiteCheckDidNotHelp = (url: string) => {
  const origin = originOf(url);
  if (origin) {
    declinedUntil.set(origin, Date.now() + DECLINED_COOLDOWN_MS);
  }
};

/** Test-only: forget queued checks, cooldowns and listeners. */
export const resetChallengeVerificationForTests = () => {
  timers.forEach(timer => clearTimeout(timer));
  timers.clear();
  queue.length = 0;
  active = null;
  listeners.clear();
  pendingByOrigin.clear();
  declinedUntil.clear();
  suppressedPlugins.clear();
  interactivePlugins.clear();
  nextId = 1;
};

import { getString } from '@i18n/translations';
import { getMMKVObject, setMMKVObject } from '@utils/mmkv/mmkv';
import {
  backgroundDelay as delay,
  backgroundTimer,
} from '@utils/backgroundDelay';
import type { TranslationRequestOptions } from '../types';

const COOLDOWN_KEY = 'GTX_COOLDOWN';
const REQUEST_GAP_MS = 300;
const RECOVERY_GAP_MS = 1000;
const TIMEOUT_MS = 15_000;
const MAX_ATTEMPTS = 3;

interface Cooldown {
  until: number;
  strikes: number;
}

export class GtxCooldownError extends Error {
  constructor(
    readonly retryAt?: number,
    readonly alreadyWaiting = false,
  ) {
    super(
      retryAt
        ? getString('translation.googlePaused', {
            time: new Date(retryAt).toLocaleString(),
          })
        : getString('translation.googleLimited'),
    );
  }
}

class TransientError extends Error {}

function retryAfterMs(header: string | null, now: number) {
  if (!header?.trim()) return 0;
  const value = header.trim();
  const ms = /^\d+$/.test(value)
    ? Number(value) * 1000
    : Date.parse(value) - now;
  return Number.isFinite(ms) && ms > 0 && ms + now <= 8.64e15 ? ms : 0;
}

const cancelled = () => new Error('Translation cancelled');

async function waitUntil(until: number, signal?: AbortSignal) {
  // Limit the lifetime of a native wait even if the caller cancels.
  while (until > Date.now()) {
    await delay(Math.min(until - Date.now(), 60_000), signal);
  }
}

type Pending = {
  controller: AbortController;
  result: Promise<string>;
  consumers: number;
};

/** Share an identical queued/in-flight request without letting one caller cancel another. */
function subscribe(pending: Pending, signal?: AbortSignal) {
  pending.consumers++;
  return new Promise<string>((resolve, reject) => {
    const abort = () => reject(cancelled());
    signal?.addEventListener('abort', abort, { once: true });
    pending.result
      .then(resolve, reject)
      .finally(() => signal?.removeEventListener('abort', abort));
  }).finally(() => {
    if (--pending.consumers === 0 && signal?.aborted) {
      pending.controller.abort();
    }
  });
}

export class GtxQueue {
  private tail = Promise.resolve();
  private pending = new Map<string, Pending>();
  private nextStart = 0;
  private gap = REQUEST_GAP_MS;
  private cooldown: Cooldown = { until: 0, strikes: 0 };
  private retryWaiters = new Set<() => void>();
  private listeners = new Set<() => void>();

  canRetryNow = () => this.retryWaiters.size > 0;

  subscribeRetry = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  // Only wake automatic retries. An explicit Retry-After is checked by send().
  retryNow = () => {
    for (const wake of this.retryWaiters) wake();
  };

  private async waitForRetry(until: number, signal?: AbortSignal) {
    if (signal?.aborted) throw cancelled();
    const controller = new AbortController();
    const wake = () => controller.abort();
    this.retryWaiters.add(wake);
    signal?.addEventListener('abort', wake);
    try {
      for (const notify of this.listeners) notify();
      await waitUntil(until, controller.signal);
    } catch (error) {
      if (signal?.aborted || !controller.signal.aborted) throw error;
    } finally {
      signal?.removeEventListener('abort', wake);
      this.retryWaiters.delete(wake);
      for (const notify of this.listeners) notify();
    }
  }

  private readCooldown() {
    try {
      const stored = getMMKVObject<Cooldown>(COOLDOWN_KEY);
      if (
        stored &&
        Number.isFinite(stored.until) &&
        stored.until > this.cooldown.until &&
        Number.isInteger(stored.strikes) &&
        stored.strikes > 0
      ) {
        this.cooldown = stored;
      }
    } catch {
      // A storage failure must not disable the in-memory limit.
    }
    return this.cooldown;
  }

  private setCooldown(value: Cooldown) {
    this.cooldown = value;
    try {
      setMMKVObject(COOLDOWN_KEY, value);
    } catch {
      // The live queue still honours the deadline.
    }
  }

  async request(
    text: string,
    target: string,
    options: TranslationRequestOptions = {},
  ): Promise<string> {
    const { signal, onCooldown } = options;
    const key = JSON.stringify([target, text]);
    for (let attempt = 1; ; attempt++) {
      if (signal?.aborted) throw cancelled();
      try {
        let job = this.pending.get(key);
        if (!job || job.controller.signal.aborted) {
          const controller = new AbortController();
          const result = this.tail.then(() =>
            this.send(text, target, controller.signal),
          );
          const done = () => {
            if (this.pending.get(key)?.result === result) {
              this.pending.delete(key);
            }
          };
          this.tail = result.then(done, done);
          job = { result, controller, consumers: 0 };
          this.pending.set(key, job);
        }
        return await subscribe(job, signal);
      } catch (error) {
        if (signal?.aborted) throw error;
        // Waiting for another caller's cooldown does not spend a network retry.
        if (
          error instanceof GtxCooldownError &&
          error.alreadyWaiting &&
          onCooldown
        ) {
          attempt--;
        }
        if (attempt >= MAX_ATTEMPTS) throw error;
        if (error instanceof GtxCooldownError && onCooldown) {
          if (!error.retryAt) {
            // No deadline from Google. Back off only this automatic retry,
            // without blocking the reader, a fresh task or an explicit retry.
            const until = Date.now() + 60_000 * 2 ** (attempt - 1);
            onCooldown(until);
            await this.waitForRetry(until, signal);
            continue;
          }
          // A long server-directed wait is progress, not a dead worker.
          do {
            onCooldown(error.retryAt);
            await waitUntil(
              Math.min(Date.now() + 120_000, error.retryAt),
              signal,
            );
          } while (Date.now() < error.retryAt);
        } else if (error instanceof TransientError) {
          await delay(1000 * 2 ** (attempt - 1), signal);
        } else {
          throw error;
        }
      }
    }
  }

  private async send(text: string, target: string, signal: AbortSignal) {
    if (signal.aborted) throw cancelled();
    await waitUntil(this.nextStart, signal);
    if (signal.aborted) throw cancelled();
    const { until } = this.readCooldown();
    if (until > Date.now()) throw new GtxCooldownError(until, true);

    // Resume cautiously after a server restriction, including after restart.
    if (this.cooldown.strikes) this.gap = RECOVERY_GAP_MS;
    this.nextStart = Date.now() + this.gap;
    const controller = new AbortController();
    // Include response decoding in the deadline even if a fetch adapter ignores abort.
    let interrupt: (error: Error) => void;
    const interrupted = new Promise<never>((_, reject) => {
      interrupt = reject;
    });
    const abort = () => {
      interrupt(cancelled());
      controller.abort();
    };
    signal.addEventListener('abort', abort, { once: true });
    const cancelTimeout = backgroundTimer(TIMEOUT_MS, () => {
      interrupt(new TransientError('Google Free timed out'));
      controller.abort();
    });
    try {
      const result = await Promise.race([
        this.fetchText(text, target, controller.signal),
        interrupted,
      ]);
      this.gap = Math.max(REQUEST_GAP_MS, this.gap - 175);
      // A successful foreground retry also resumes the interrupted batches.
      this.retryNow();
      return result;
    } finally {
      cancelTimeout();
      signal.removeEventListener('abort', abort);
    }
  }

  private async fetchText(text: string, target: string, signal: AbortSignal) {
    const url =
      'https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=' +
      encodeURIComponent(target) +
      '&dt=t';
    const response = await fetch(url, {
      signal,
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8',
      },
      body: 'q=' + encodeURIComponent(text),
    }).catch(() => {
      throw new TransientError('Google Free network error');
    });
    if (signal.aborted) throw cancelled();

    // A challenge or captive portal can replace the JSON with a 200 HTML page.
    const html =
      response.ok &&
      response.headers
        ?.get('Content-Type')
        ?.toLowerCase()
        .includes('text/html');
    if (!response.ok || html) {
      const now = Date.now();
      const wait = retryAfterMs(response.headers?.get('Retry-After'), now);
      if (wait > 0) {
        const strikes = Math.min(this.cooldown.strikes + 1, 5);
        const until = now + Math.max(wait, RECOVERY_GAP_MS);
        this.setCooldown({ until, strikes });
        // Move any pending local timers onto the shared server deadline.
        this.retryNow();
        throw new GtxCooldownError(until);
      }
      if (html || response.status === 429 || response.status === 403) {
        this.gap = RECOVERY_GAP_MS;
        this.nextStart = now + this.gap;
        throw new GtxCooldownError();
      }
      const message = `Google Free returned HTTP ${response.status}`;
      if (response.status === 408 || response.status >= 500) {
        throw new TransientError(message);
      }
      throw new Error(message);
    }

    let data: unknown;
    try {
      data = await response.json();
    } catch {
      throw new Error('Invalid Google Free response');
    }
    if (signal.aborted) throw cancelled();
    const sentences: unknown = Array.isArray(data) ? data[0] : undefined;
    if (
      !Array.isArray(sentences) ||
      !sentences.length ||
      sentences.some(
        part => !Array.isArray(part) || typeof part[0] !== 'string',
      )
    ) {
      throw new Error('Invalid Google Free response');
    }
    const translation = sentences
      .map(part => part[0])
      .join('')
      .trim();
    if (!translation) throw new Error('Empty Google Free response');
    if (this.cooldown.strikes && this.readCooldown().until <= Date.now()) {
      this.setCooldown({ until: 0, strikes: 0 });
    }
    return translation;
  }
}

export const gtxQueue = new GtxQueue();

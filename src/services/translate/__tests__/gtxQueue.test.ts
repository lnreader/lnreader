import { GtxCooldownError, GtxQueue } from '../providers/gtxQueue';
import { getMMKVObject, setMMKVObject } from '@utils/mmkv/mmkv';

jest.mock('@utils/mmkv/mmkv', () => ({
  getMMKVObject: jest.fn(),
  setMMKVObject: jest.fn(),
}));

const response = (
  status = 200,
  retryAfter: string | null = null,
  data: unknown = [[['مرحبا']]],
) =>
  ({
    ok: status === 200,
    status,
    headers: {
      get: (name: string) => (name === 'Retry-After' ? retryAfter : null),
    },
    json: async () => data,
  }) as unknown as Response;

const start = Date.UTC(2026, 0, 1);
const tick = (ms: number) => jest.advanceTimersByTimeAsync(ms);

describe('Google Free request queue', () => {
  let queue: GtxQueue;
  let network: jest.SpiedFunction<typeof fetch>;
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers({ now: start });
    let saved: unknown;
    jest.mocked(getMMKVObject).mockImplementation(() => saved);
    jest.mocked(setMMKVObject).mockImplementation((_, value) => {
      saved = value;
    });
    queue = new GtxQueue();
    network = jest
      .spyOn(global, 'fetch')
      .mockReset()
      .mockResolvedValue(response());
  });
  afterEach(() => {
    network.mockRestore();
    jest.useRealTimers();
  });

  it('coalesces identical work, serializes different callers and spaces starts', async () => {
    let finish!: (response: Response) => void;
    network.mockImplementationOnce(
      () =>
        new Promise<Response>(resolve => {
          finish = resolve;
        }),
    );
    const one = queue.request('hello & +', 'ar');
    const same = queue.request('hello & +', 'ar');
    const other = queue.request('hello & +', 'fr');
    const last = queue.request('bye', 'ar');
    await tick(2000);
    expect(network).toHaveBeenCalledTimes(1);
    expect(network).toHaveBeenCalledWith(
      'https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=ar&dt=t',
      expect.objectContaining({ method: 'POST', body: 'q=hello%20%26%20%2B' }),
    );
    finish(response());
    await tick(299);
    expect(network).toHaveBeenCalledTimes(2);
    await tick(1);
    await expect(Promise.all([one, same, other, last])).resolves.toEqual(
      Array(4).fill('مرحبا'),
    );
    expect(network).toHaveBeenCalledTimes(3);
  });

  it('starts 100 distinct short requests in 29.7 seconds with instant responses', async () => {
    const starts: number[] = [];
    network.mockImplementation(async () => {
      starts.push(Date.now() - start);
      return response();
    });
    const work = Promise.all(
      Array.from({ length: 100 }, (_, i) => queue.request('text' + i, 'ar')),
    );
    await tick(29_700);
    expect(starts).toEqual(Array.from({ length: 100 }, (_, i) => i * 300));
    await work;
  });

  it('spaces healthy starts at 300ms and gradually accelerates after a restriction', async () => {
    const starts: number[] = [];
    network.mockImplementation(async () => {
      starts.push(Date.now() - start);
      return starts.length === 3 ? response(429, '5') : response();
    });
    const work = Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        queue.request('line' + i, 'ar', { onCooldown: jest.fn() }),
      ),
    );
    await tick(10_000);
    await work;
    expect(starts).toEqual([0, 300, 600, 5600, 6600, 7425, 8075, 8550, 8850]);
  });

  it.each(['90', new Date(start + 90_000).toUTCString()])(
    'pauses all callers for Retry-After %s and automatically resumes background work',
    async header => {
      network.mockResolvedValueOnce(response(429, header));
      const onCooldown = jest.fn();
      const bulk = queue.request('one', 'ar', { onCooldown });
      const reader = queue.request('two', 'ar').catch(error => error);
      await tick(2000);
      expect(await reader).toBeInstanceOf(GtxCooldownError);
      expect(onCooldown).toHaveBeenCalledWith(start + 90_000);
      expect(queue.canRetryNow()).toBe(false);
      queue.retryNow();
      await expect(
        new GtxQueue().request('after restart', 'ar'),
      ).rejects.toMatchObject({ retryAt: start + 90_000 });
      await tick(87_999);
      expect(network).toHaveBeenCalledTimes(1);
      await tick(1);
      await expect(bulk).resolves.toBe('مرحبا');
      expect(network).toHaveBeenCalledTimes(2);
    },
  );

  it('bounds automatic retries without a header and never locks out a new request', async () => {
    network
      .mockResolvedValueOnce(response(429))
      .mockResolvedValueOnce(response(429, 'invalid'))
      .mockResolvedValueOnce(response(403));
    const onCooldown = jest.fn();
    const work = queue
      .request('one', 'ar', { onCooldown })
      .catch(error => error);
    await tick(179_999);
    expect(network).toHaveBeenCalledTimes(2);
    await tick(1);
    expect(await work).toBeInstanceOf(GtxCooldownError);
    expect(onCooldown.mock.calls).toEqual([
      [start + 60_000],
      [start + 180_000],
    ]);
    expect(queue.canRetryNow()).toBe(false);
    expect(setMMKVObject).not.toHaveBeenCalled();
    const fresh = queue.request('two', 'ar');
    await tick(1000);
    await expect(fresh).resolves.toBe('مرحبا');
    expect(network).toHaveBeenCalledTimes(4);
  });

  it.each([403, 429])(
    'can retry a waiting batch early after HTTP %i without a deadline',
    async status => {
      network.mockResolvedValueOnce(response(status));
      const changes: boolean[] = [];
      const unsubscribe = queue.subscribeRetry(() =>
        changes.push(queue.canRetryNow()),
      );
      const bulk = queue.request('line', 'ar', { onCooldown: jest.fn() });
      await tick(3000);
      expect(network).toHaveBeenCalledTimes(1);
      expect(queue.canRetryNow()).toBe(true);
      queue.retryNow();
      queue.retryNow();
      await tick(0);
      await expect(bulk).resolves.toBe('مرحبا');
      expect(changes).toEqual([true, false]);
      unsubscribe();
      await tick(120000);
      expect(network).toHaveBeenCalledTimes(2);
      expect(setMMKVObject).not.toHaveBeenCalled();
    },
  );

  it('wakes a waiting download when an interactive request succeeds', async () => {
    network.mockResolvedValueOnce(response(429));
    const bulk = queue.request('download', 'ar', { onCooldown: jest.fn() });
    await tick(2000);
    await expect(queue.request('reader', 'ar')).resolves.toBe('مرحبا');
    await tick(1000);
    await expect(bulk).resolves.toBe('مرحبا');
    expect(network).toHaveBeenCalledTimes(3);
    expect(queue.canRetryNow()).toBe(false);
  });

  it('removes cancelled waits without retrying the cancelled translation', async () => {
    network.mockResolvedValueOnce(response(429));
    const controller = new AbortController();
    const bulk = queue
      .request('one', 'ar', {
        signal: controller.signal,
        onCooldown: jest.fn(),
      })
      .catch(e => e);
    await tick(2000);
    expect(queue.canRetryNow()).toBe(true);
    controller.abort();
    expect(await bulk).toEqual(new Error('Translation cancelled'));
    expect(queue.canRetryNow()).toBe(false);
    queue.retryNow();
    await tick(120000);
    expect(network).toHaveBeenCalledTimes(1);
  });

  it('respects a newer server deadline without counting the wait as an attempt', async () => {
    network
      .mockResolvedValueOnce(response(429))
      .mockResolvedValueOnce(response(429, '90'))
      .mockResolvedValueOnce(response(503));
    const bulk = queue.request('download', 'ar', { onCooldown: jest.fn() });
    await tick(1000);
    await expect(queue.request('other', 'ar')).rejects.toMatchObject({
      retryAt: start + 91000,
    });
    queue.retryNow();
    await tick(89999);
    expect(network).toHaveBeenCalledTimes(2);
    expect(queue.canRetryNow()).toBe(false);
    await tick(2001);
    await expect(bulk).resolves.toBe('مرحبا');
    expect(network).toHaveBeenCalledTimes(4);
  });

  it('retries transport and service errors, never a permanent HTTP error', async () => {
    network
      .mockRejectedValueOnce(new TypeError('Offline'))
      .mockResolvedValueOnce(response(502))
      .mockResolvedValueOnce(response(400));
    const work = queue.request('one', 'ar').catch(error => error);
    await tick(10_000);
    expect(await work).toEqual(new Error('Google Free returned HTTP 400'));
    expect(network).toHaveBeenCalledTimes(3);
  });

  it('bounds hung fetches and response bodies even if the adapter ignores abort', async () => {
    const stalled = new Promise<never>(() => {});
    network
      .mockResolvedValueOnce({ ...response(), json: () => stalled } as Response)
      .mockReturnValue(stalled);
    const work = queue.request('one', 'ar').catch(error => error);
    await tick(50_000);
    expect(await work).toEqual(new Error('Google Free timed out'));
    expect(network).toHaveBeenCalledTimes(3);
    for (const [, init] of network.mock.calls) {
      expect(init?.signal?.aborted).toBe(true);
    }
    network.mockResolvedValue(response());
    await expect(queue.request('two', 'ar')).resolves.toBe('مرحبا');
  });

  it('cancels queued and active consumers independently', async () => {
    network.mockReturnValueOnce(new Promise<never>(() => {}));
    const a = new AbortController(),
      b = new AbortController(),
      c = new AbortController();
    const first = queue
      .request('one', 'ar', { signal: a.signal })
      .catch(error => error);
    const shared = queue
      .request('one', 'ar', { signal: b.signal })
      .catch(error => error);
    const queued = queue
      .request('two', 'ar', { signal: c.signal })
      .catch(error => error);
    await tick(5);
    a.abort();
    c.abort();
    expect(await first).toEqual(new Error('Translation cancelled'));
    expect(await queued).toEqual(new Error('Translation cancelled'));
    expect(network.mock.calls[0][1]?.signal?.aborted).toBe(false);
    b.abort();
    expect(await shared).toEqual(new Error('Translation cancelled'));
    await tick(5000);
    expect(network.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(network).toHaveBeenCalledTimes(1);
  });

  it('cancels during a long pause without clearing the server deadline', async () => {
    network.mockResolvedValueOnce(response(429, '3600'));
    const controller = new AbortController();
    const pending = queue
      .request('one', 'ar', {
        signal: controller.signal,
        onCooldown: jest.fn(),
      })
      .catch(error => error);
    await tick(1000);
    controller.abort();
    expect(await pending).toEqual(new Error('Translation cancelled'));
    await tick(120_000);
    await expect(queue.request('two', 'ar')).rejects.toBeInstanceOf(
      GtxCooldownError,
    );
    expect(network).toHaveBeenCalledTimes(1);
  });

  it('rejects HTML with status 200 without persisting a lockout', async () => {
    network.mockResolvedValueOnce({
      ...response(),
      headers: new Headers({ 'Content-Type': 'text/html; charset=UTF-8' }),
    });
    await expect(queue.request('hi', 'ar')).rejects.toBeInstanceOf(
      GtxCooldownError,
    );
    expect(setMMKVObject).not.toHaveBeenCalled();
    await expect(new GtxQueue().request('hi', 'ar')).resolves.toBe('مرحبا');
    expect(network).toHaveBeenCalledTimes(2);
  });

  it.each([null, {}, [[]], [[[null]]], [[['   ']]], [[['ok'], [42]]]])(
    'rejects unusable response %#',
    async data => {
      network.mockResolvedValueOnce(response(200, null, data));
      await expect(queue.request('hi', 'ar')).rejects.toThrow();
      expect(network).toHaveBeenCalledTimes(1);
    },
  );
});

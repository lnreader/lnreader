import { withTimeout } from '../withTimeout';

describe('withTimeout', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('resolves with the value when the promise settles in time', async () => {
    await expect(withTimeout(Promise.resolve(42), 1000)).resolves.toBe(42);
  });

  it('resolves with undefined when the promise never settles', async () => {
    const result = withTimeout(new Promise<number>(() => {}), 1000);
    jest.advanceTimersByTime(1000);
    await expect(result).resolves.toBeUndefined();
  });

  it('passes on a rejection that arrives in time', async () => {
    await expect(
      withTimeout(Promise.reject(new Error('boom')), 1000),
    ).rejects.toThrow('boom');
  });

  it('ignores a rejection that arrives after the timeout', async () => {
    let rejectLate: (error: Error) => void = () => {};
    const result = withTimeout(
      new Promise<number>((_, reject) => {
        rejectLate = reject;
      }),
      1000,
    );
    jest.advanceTimersByTime(1000);
    await expect(result).resolves.toBeUndefined();
    rejectLate(new Error('late'));
    await Promise.resolve();
  });

  it('clears its timer once the promise settles', async () => {
    await withTimeout(Promise.resolve(1), 1000);
    expect(jest.getTimerCount()).toBe(0);
  });
});

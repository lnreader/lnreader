import { backgroundDelay, backgroundTimer } from '../backgroundDelay';

const mockWait = jest.fn<Promise<void>, [number]>();

jest.mock('expo-modules-core', () => ({
  requireOptionalNativeModule: () => ({
    waitForDelay: (ms: number) => mockWait(ms),
  }),
}));

describe('Android background waits', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockWait.mockReset();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('finishes a native wait without a JS timer tick', async () => {
    mockWait.mockResolvedValueOnce();
    await backgroundDelay(300);
    expect(mockWait).toHaveBeenCalledWith(300);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('ignores late native callbacks after cancellation', async () => {
    let wake!: () => void;
    mockWait.mockReturnValue(
      new Promise<void>(resolve => {
        wake = resolve;
      }),
    );
    const controller = new AbortController();
    const callback = jest.fn();
    const cancel = backgroundTimer(15_000, callback);
    const wait = backgroundDelay(300, controller.signal);
    controller.abort();
    cancel();
    await expect(wait).rejects.toThrow('cancelled');
    wake();
    await Promise.resolve();
    expect(callback).not.toHaveBeenCalled();
  });

  it('falls back to a JS timer if the native wait fails', async () => {
    mockWait.mockRejectedValueOnce(new Error('native module unavailable'));
    const callback = jest.fn();
    backgroundTimer(300, callback);
    await jest.advanceTimersByTimeAsync(299);
    expect(callback).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(callback).toHaveBeenCalledTimes(1);
  });
});

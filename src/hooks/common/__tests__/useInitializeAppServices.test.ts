import { act, renderHook } from '@testing-library/react-native';

import {
  SERVICE_INIT_TIMEOUT_MS,
  resetAppServicesInitialization,
  useInitializeAppServices,
} from '../useInitializeAppServices';

const mockInitializeInstalledPlugins = jest.fn();
const mockRefresh = jest.fn();

jest.mock('@plugins/pluginManager', () => ({
  initializeInstalledPlugins: () => mockInitializeInstalledPlugins(),
}));
jest.mock('@services/backgroundTasks', () => ({
  backgroundTasks: { refresh: () => mockRefresh() },
}));

const flushPromises = () =>
  act(async () => {
    await Promise.resolve();
  });

describe('useInitializeAppServices', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    resetAppServicesInitialization();
    mockRefresh.mockResolvedValue(undefined);
  });
  afterEach(() => jest.useRealTimers());

  it('becomes ready once plugins and background tasks are initialised', async () => {
    mockInitializeInstalledPlugins.mockResolvedValue(undefined);
    const { result } = renderHook(() => useInitializeAppServices(true));

    await flushPromises();

    expect(result.current.ready).toBe(true);
  });

  it('waits for the database before starting', async () => {
    mockInitializeInstalledPlugins.mockResolvedValue(undefined);
    const { result } = renderHook(() => useInitializeAppServices(false));

    await flushPromises();

    expect(mockInitializeInstalledPlugins).not.toHaveBeenCalled();
    expect(result.current.ready).toBe(false);
  });

  it('does not stay stuck when plugin initialisation never finishes', async () => {
    mockInitializeInstalledPlugins.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useInitializeAppServices(true));

    await act(async () => {
      jest.advanceTimersByTime(SERVICE_INIT_TIMEOUT_MS - 1);
    });
    expect(result.current.ready).toBe(false);

    await act(async () => {
      jest.advanceTimersByTime(1);
    });
    expect(result.current.ready).toBe(true);
  });

  it('does not stay stuck when the background task refresh never finishes', async () => {
    mockInitializeInstalledPlugins.mockResolvedValue(undefined);
    mockRefresh.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useInitializeAppServices(true));

    // The refresh's own timeout starts once the plugins are done.
    await flushPromises();
    expect(result.current.ready).toBe(false);

    await act(async () => {
      jest.advanceTimersByTime(SERVICE_INIT_TIMEOUT_MS);
    });

    expect(result.current.ready).toBe(true);
  });

  it('still reports a real failure instead of hiding it', async () => {
    mockInitializeInstalledPlugins.mockResolvedValue(undefined);
    mockRefresh.mockRejectedValue(new Error('refresh failed'));
    const { result } = renderHook(() => useInitializeAppServices(true));

    await flushPromises();

    expect(result.current.ready).toBe(false);
    expect(result.current.error?.message).toBe('refresh failed');
  });
});

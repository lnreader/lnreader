import { act, renderHook } from '@testing-library/react-native';

import { useNovelRefresh } from '../useNovelRefresh';
import { updateNovel } from '@services/updates/LibraryUpdateQueries';
import { useLibraryActions } from '@components/Context/LibraryContext';
import { isNovelRecentlyRefreshed } from '@services/updates/novelRefreshCooldown';
import { withInteractiveSiteCheck } from '@plugins/helpers/challengeVerification';
import { showToast } from '@utils/showToast';
import { NovelInfo } from '@database/types';

jest.mock('@services/updates/LibraryUpdateQueries', () => ({
  updateNovel: jest.fn(),
}));

jest.mock('@services/updates/novelRefreshCooldown', () => ({
  isNovelRecentlyRefreshed: jest.fn(() => false),
}));

jest.mock('@plugins/helpers/challengeVerification', () => ({
  withInteractiveSiteCheck: jest.fn(
    (_pluginId: string, task: () => Promise<unknown>) => task(),
  ),
}));

jest.mock('@plugins/pluginManager', () => ({
  LOCAL_PLUGIN_ID: 'local',
}));

jest.mock('@components/Context/LibraryContext', () => ({
  useLibraryActions: jest.fn(),
}));

jest.mock('@i18n/translations', () => ({
  getString: (key: string) => key,
}));

jest.mock('@utils/showToast', () => ({
  showToast: jest.fn(),
}));

const mockUpdateNovel = updateNovel as jest.MockedFunction<typeof updateNovel>;
const mockUseLibraryActions = useLibraryActions as jest.MockedFunction<
  typeof useLibraryActions
>;
const mockIsNovelRecentlyRefreshed =
  isNovelRecentlyRefreshed as jest.MockedFunction<
    typeof isNovelRecentlyRefreshed
  >;
const mockWithInteractiveSiteCheck =
  withInteractiveSiteCheck as jest.MockedFunction<
    typeof withInteractiveSiteCheck
  >;
const mockShowToast = showToast as jest.MockedFunction<typeof showToast>;

const novel = {
  id: 1,
  name: 'Novel',
  path: '/novel',
  pluginId: 'plugin',
  inLibrary: true,
} as NovelInfo;

const flushPromises = () => new Promise(resolve => setImmediate(resolve));

describe('useNovelRefresh', () => {
  const reloadNovel = jest.fn().mockResolvedValue(undefined);
  const refetchLibrary = jest.fn().mockResolvedValue(undefined);
  const enqueue = jest.fn();

  beforeEach(() => {
    reloadNovel.mockClear();
    refetchLibrary.mockClear();
    enqueue.mockClear();
    mockShowToast.mockClear();
    mockIsNovelRecentlyRefreshed.mockReset();
    mockIsNovelRecentlyRefreshed.mockReturnValue(false);
    mockWithInteractiveSiteCheck.mockClear();
    mockUpdateNovel.mockClear();
    mockUpdateNovel.mockResolvedValue(undefined);
    mockUseLibraryActions.mockReturnValue({
      refetchLibrary,
    } as unknown as ReturnType<typeof useLibraryActions>);
  });

  it('refreshes the novel and library after updating a library novel', async () => {
    const { result } = renderHook(() =>
      useNovelRefresh({
        novel,
        downloadNewChapters: false,
        refreshNovelMetadata: false,
        enqueue,
        reloadNovel,
      }),
    );

    await act(result.current.refresh);

    expect(mockUpdateNovel).toHaveBeenCalledWith(
      novel.pluginId,
      novel.path,
      novel.id,
      expect.objectContaining({ enqueue, manual: true, skipSiteCheck: false }),
    );
    expect(reloadNovel).toHaveBeenCalledTimes(1);
    expect(refetchLibrary).toHaveBeenCalledTimes(1);
  });

  it('does not refresh the library for a novel outside the library', async () => {
    const { result } = renderHook(() =>
      useNovelRefresh({
        novel: { ...novel, inLibrary: false },
        downloadNewChapters: false,
        refreshNovelMetadata: false,
        enqueue,
        reloadNovel,
      }),
    );

    await act(result.current.refresh);

    expect(reloadNovel).toHaveBeenCalledTimes(1);
    expect(refetchLibrary).not.toHaveBeenCalled();
  });

  it('does not auto-refresh on mount when refreshNovelOnOpen is disabled', async () => {
    renderHook(() =>
      useNovelRefresh({
        novel,
        downloadNewChapters: false,
        refreshNovelMetadata: false,
        refreshNovelOnOpen: false,
        enqueue,
        reloadNovel,
      }),
    );

    await act(flushPromises);

    expect(mockUpdateNovel).not.toHaveBeenCalled();
  });

  it('silently refreshes in the background on open when enabled and outside cooldown', async () => {
    let resolveUpdate!: () => void;
    mockUpdateNovel.mockImplementationOnce(
      () =>
        new Promise<void>(resolve => {
          resolveUpdate = resolve;
        }),
    );

    const { result } = renderHook(() =>
      useNovelRefresh({
        novel,
        downloadNewChapters: true,
        refreshNovelMetadata: false,
        refreshNovelOnOpen: true,
        downloadedOnlyMode: false,
        enqueue,
        reloadNovel,
      }),
    );

    expect(mockUpdateNovel).toHaveBeenCalledWith(
      novel.pluginId,
      novel.path,
      novel.id,
      {
        downloadNewChapters: true,
        refreshNovelMetadata: false,
        enqueue,
        manual: false,
        skipSiteCheck: true,
      },
    );
    expect(result.current.updating).toBe(false);

    await act(async () => {
      resolveUpdate();
      await flushPromises();
    });

    expect(reloadNovel).toHaveBeenCalledTimes(1);
    expect(reloadNovel).toHaveBeenCalledWith({ silent: true });
    expect(refetchLibrary).toHaveBeenCalledTimes(1);
    expect(mockShowToast).not.toHaveBeenCalled();
  });

  it('skips background auto-refresh when inside cooldown, downloaded-only mode, or local novel', async () => {
    mockIsNovelRecentlyRefreshed.mockReturnValueOnce(true);
    renderHook(() =>
      useNovelRefresh({
        novel,
        downloadNewChapters: false,
        refreshNovelMetadata: false,
        refreshNovelOnOpen: true,
        enqueue,
        reloadNovel,
      }),
    );

    renderHook(() =>
      useNovelRefresh({
        novel,
        downloadNewChapters: false,
        refreshNovelMetadata: false,
        refreshNovelOnOpen: true,
        downloadedOnlyMode: true,
        enqueue,
        reloadNovel,
      }),
    );

    renderHook(() =>
      useNovelRefresh({
        novel: { ...novel, isLocal: true },
        downloadNewChapters: false,
        refreshNovelMetadata: false,
        refreshNovelOnOpen: true,
        enqueue,
        reloadNovel,
      }),
    );

    renderHook(() =>
      useNovelRefresh({
        novel: { ...novel, pluginId: 'local' },
        downloadNewChapters: false,
        refreshNovelMetadata: false,
        refreshNovelOnOpen: true,
        enqueue,
        reloadNovel,
      }),
    );

    await act(flushPromises);

    expect(mockUpdateNovel).not.toHaveBeenCalled();
  });

  it('swallows background auto-refresh errors silently without stamping cooldown', async () => {
    mockUpdateNovel.mockRejectedValueOnce(new Error('network down'));

    renderHook(() =>
      useNovelRefresh({
        novel,
        downloadNewChapters: false,
        refreshNovelMetadata: false,
        refreshNovelOnOpen: true,
        enqueue,
        reloadNovel,
      }),
    );

    await act(flushPromises);

    expect(reloadNovel).not.toHaveBeenCalled();
    expect(mockShowToast).not.toHaveBeenCalled();
  });

  it('does not re-trigger auto-refresh when re-rendered with a new novel object of the same id', async () => {
    const { rerender } = renderHook(
      ({ targetNovel }: { targetNovel: NovelInfo }) =>
        useNovelRefresh({
          novel: targetNovel,
          downloadNewChapters: false,
          refreshNovelMetadata: false,
          refreshNovelOnOpen: true,
          enqueue,
          reloadNovel,
        }),
      { initialProps: { targetNovel: novel } },
    );

    await act(flushPromises);
    expect(mockUpdateNovel).toHaveBeenCalledTimes(1);

    rerender({ targetNovel: { ...novel, name: 'Novel Updated' } });
    await act(flushPromises);

    expect(mockUpdateNovel).toHaveBeenCalledTimes(1);
  });

  it('does not reload novel after unmount when background auto-refresh settles late', async () => {
    let resolveUpdate!: () => void;
    mockUpdateNovel.mockImplementationOnce(
      () =>
        new Promise<void>(resolve => {
          resolveUpdate = resolve;
        }),
    );

    const { unmount } = renderHook(() =>
      useNovelRefresh({
        novel,
        downloadNewChapters: false,
        refreshNovelMetadata: false,
        refreshNovelOnOpen: true,
        enqueue,
        reloadNovel,
      }),
    );

    unmount();

    await act(async () => {
      resolveUpdate();
      await flushPromises();
    });

    expect(reloadNovel).not.toHaveBeenCalled();
    expect(refetchLibrary).not.toHaveBeenCalled();
  });

  it('coalesces manual refresh onto an in-flight background update and always bypasses cooldown', async () => {
    let resolveUpdate!: () => void;
    mockUpdateNovel.mockImplementationOnce(
      () =>
        new Promise<void>(resolve => {
          resolveUpdate = resolve;
        }),
    );

    const { result } = renderHook(() =>
      useNovelRefresh({
        novel,
        downloadNewChapters: false,
        refreshNovelMetadata: false,
        refreshNovelOnOpen: true,
        enqueue,
        reloadNovel,
      }),
    );

    expect(mockUpdateNovel).toHaveBeenCalledTimes(1);
    expect(mockUpdateNovel.mock.calls[0][3]).toMatchObject({
      manual: false,
      skipSiteCheck: true,
    });

    let manualPromise!: Promise<void>;
    act(() => {
      manualPromise = result.current.refresh();
    });

    expect(result.current.updating).toBe(true);
    expect(mockUpdateNovel).toHaveBeenCalledTimes(1);
    expect(mockWithInteractiveSiteCheck).toHaveBeenCalledWith(
      novel.pluginId,
      expect.any(Function),
    );
    expect(mockUpdateNovel.mock.calls[0][3]).toMatchObject({
      manual: true,
      skipSiteCheck: false,
    });

    await act(async () => {
      resolveUpdate();
      await manualPromise;
      await flushPromises();
    });

    expect(result.current.updating).toBe(false);
    expect(reloadNovel).toHaveBeenCalledTimes(1);
    expect(reloadNovel).toHaveBeenCalledWith(undefined);
    expect(refetchLibrary).toHaveBeenCalledTimes(1);
    expect(mockShowToast).toHaveBeenCalledWith('novelScreen.updatedToast');

    // Subsequent manual refresh still runs even when recently refreshed.
    mockIsNovelRecentlyRefreshed.mockReturnValue(true);
    await act(result.current.refresh);
    expect(mockUpdateNovel).toHaveBeenCalledTimes(2);
  });

  it('waits until initial loading finishes before starting background auto-refresh', async () => {
    const { rerender } = renderHook(
      ({ isLoading }: { isLoading: boolean }) =>
        useNovelRefresh({
          novel,
          loading: isLoading,
          downloadNewChapters: false,
          refreshNovelMetadata: false,
          refreshNovelOnOpen: true,
          enqueue,
          reloadNovel,
        }),
      { initialProps: { isLoading: true } },
    );

    await act(flushPromises);
    expect(mockUpdateNovel).not.toHaveBeenCalled();

    rerender({ isLoading: false });
    await act(flushPromises);
    expect(mockUpdateNovel).toHaveBeenCalledTimes(1);
  });

  it('shares the in-flight update guard across remounts and allows retry after failure', async () => {
    let resolveUpdate!: () => void;
    mockUpdateNovel.mockImplementationOnce(
      () =>
        new Promise<void>(resolve => {
          resolveUpdate = resolve;
        }),
    );

    const reloadNovelFirst = jest.fn().mockResolvedValue(undefined);
    const reloadNovelSecond = jest.fn().mockResolvedValue(undefined);

    const { unmount: unmountFirst } = renderHook(() =>
      useNovelRefresh({
        novel,
        downloadNewChapters: false,
        refreshNovelMetadata: false,
        refreshNovelOnOpen: true,
        enqueue,
        reloadNovel: reloadNovelFirst,
      }),
    );

    expect(mockUpdateNovel).toHaveBeenCalledTimes(1);
    unmountFirst();

    // Reopening before the first update settles must NOT launch a second updateNovel call.
    const { unmount: unmountSecond } = renderHook(() =>
      useNovelRefresh({
        novel,
        downloadNewChapters: false,
        refreshNovelMetadata: false,
        refreshNovelOnOpen: true,
        enqueue,
        reloadNovel: reloadNovelSecond,
      }),
    );

    await act(flushPromises);
    expect(mockUpdateNovel).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveUpdate();
      await flushPromises();
    });

    expect(reloadNovelFirst).not.toHaveBeenCalled();
    expect(reloadNovelSecond).toHaveBeenCalledTimes(1);
    expect(reloadNovelSecond).toHaveBeenCalledWith({ silent: true });
    unmountSecond();

    // A failed in-flight update clears the shared guard so a later open can retry.
    let rejectUpdate!: (err: Error) => void;
    mockUpdateNovel.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectUpdate = reject;
        }),
    );

    const { unmount: unmountThird } = renderHook(() =>
      useNovelRefresh({
        novel,
        downloadNewChapters: false,
        refreshNovelMetadata: false,
        refreshNovelOnOpen: true,
        enqueue,
        reloadNovel: reloadNovelFirst,
      }),
    );
    expect(mockUpdateNovel).toHaveBeenCalledTimes(2);
    unmountThird();

    await act(async () => {
      rejectUpdate(new Error('network error'));
      await flushPromises();
    });

    const { unmount: unmountFourth } = renderHook(() =>
      useNovelRefresh({
        novel,
        downloadNewChapters: false,
        refreshNovelMetadata: false,
        refreshNovelOnOpen: true,
        enqueue,
        reloadNovel: reloadNovelSecond,
      }),
    );
    await act(flushPromises);
    expect(mockUpdateNovel).toHaveBeenCalledTimes(3);
    unmountFourth();
  });

  it('reloads a reopened screen silently even when the previous screen joined with manual refresh before unmounting', async () => {
    let resolveUpdate!: () => void;
    mockUpdateNovel.mockImplementationOnce(
      () =>
        new Promise<void>(resolve => {
          resolveUpdate = resolve;
        }),
    );

    const reloadNovelFirst = jest.fn().mockResolvedValue(undefined);
    const reloadNovelSecond = jest.fn().mockResolvedValue(undefined);

    const { result, unmount: unmountFirst } = renderHook(() =>
      useNovelRefresh({
        novel,
        downloadNewChapters: false,
        refreshNovelMetadata: false,
        refreshNovelOnOpen: true,
        enqueue,
        reloadNovel: reloadNovelFirst,
      }),
    );

    // Join the in-flight background update via pull-to-refresh, then leave Screen 1 before it finishes.
    act(() => {
      void result.current.refresh();
    });
    unmountFirst();

    // Reopen the novel on Screen 2 while the shared update is still pending.
    const { unmount: unmountSecond } = renderHook(() =>
      useNovelRefresh({
        novel,
        downloadNewChapters: false,
        refreshNovelMetadata: false,
        refreshNovelOnOpen: true,
        enqueue,
        reloadNovel: reloadNovelSecond,
      }),
    );

    expect(mockUpdateNovel).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveUpdate();
      await flushPromises();
    });

    expect(reloadNovelFirst).not.toHaveBeenCalled();
    expect(reloadNovelSecond).toHaveBeenCalledTimes(1);
    expect(reloadNovelSecond).toHaveBeenCalledWith({ silent: true });
    unmountSecond();
  });

  it('disables downloadNewChapters during background auto-refresh for cached non-library novels', async () => {
    renderHook(() =>
      useNovelRefresh({
        novel: { ...novel, id: 101, inLibrary: false },
        downloadNewChapters: true,
        refreshNovelMetadata: false,
        refreshNovelOnOpen: true,
        enqueue,
        reloadNovel,
      }),
    );

    await act(flushPromises);

    expect(mockUpdateNovel).toHaveBeenCalledWith(
      novel.pluginId,
      novel.path,
      101,
      expect.objectContaining({
        downloadNewChapters: false,
        manual: false,
        skipSiteCheck: true,
      }),
    );
  });

  it('refetches the library if a non-library novel is added while background auto-refresh is in flight', async () => {
    let resolveUpdate!: () => void;
    mockUpdateNovel.mockImplementationOnce(
      () =>
        new Promise<void>(resolve => {
          resolveUpdate = resolve;
        }),
    );
    const nonLibraryNovel: NovelInfo = { ...novel, id: 102, inLibrary: false };

    const { rerender } = renderHook(
      ({ targetNovel }: { targetNovel: NovelInfo }) =>
        useNovelRefresh({
          novel: targetNovel,
          downloadNewChapters: false,
          refreshNovelMetadata: false,
          refreshNovelOnOpen: true,
          enqueue,
          reloadNovel,
        }),
      { initialProps: { targetNovel: nonLibraryNovel } },
    );

    rerender({ targetNovel: { ...nonLibraryNovel, inLibrary: true } });

    await act(async () => {
      resolveUpdate();
      await flushPromises();
    });

    expect(reloadNovel).toHaveBeenCalledWith({ silent: true });
    expect(refetchLibrary).toHaveBeenCalledTimes(1);
  });

  it('upgrades downloadNewChapters when manual refresh coalesces onto a non-library background update', async () => {
    let resolveUpdate!: () => void;
    mockUpdateNovel.mockImplementationOnce(
      () =>
        new Promise<void>(resolve => {
          resolveUpdate = resolve;
        }),
    );

    const { result } = renderHook(() =>
      useNovelRefresh({
        novel: { ...novel, id: 103, inLibrary: false },
        downloadNewChapters: true,
        refreshNovelMetadata: false,
        refreshNovelOnOpen: true,
        enqueue,
        reloadNovel,
      }),
    );

    const sharedOptions = mockUpdateNovel.mock.calls[0][3];
    expect(sharedOptions.downloadNewChapters).toBe(false);

    act(() => {
      void result.current.refresh();
    });

    expect(mockUpdateNovel).toHaveBeenCalledTimes(1);
    expect(sharedOptions.manual).toBe(true);
    expect(sharedOptions.skipSiteCheck).toBe(false);
    expect(sharedOptions.downloadNewChapters).toBe(true);

    await act(async () => {
      resolveUpdate();
      await flushPromises();
    });
  });
});

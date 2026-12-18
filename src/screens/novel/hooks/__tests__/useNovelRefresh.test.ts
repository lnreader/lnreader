import { act, renderHook } from '@testing-library/react-native';

import { useNovelRefresh } from '../useNovelRefresh';
import { updateNovel } from '@services/updates/LibraryUpdateQueries';
import { useLibraryActions } from '@components/Context/LibraryContext';
import {
  isNovelRecentlyRefreshed,
  markNovelRefreshed,
} from '@services/updates/novelRefreshCooldown';
import { showToast } from '@utils/showToast';
import { NovelInfo } from '@database/types';

jest.mock('@services/updates/LibraryUpdateQueries', () => ({
  updateNovel: jest.fn(),
}));

jest.mock('@services/updates/novelRefreshCooldown', () => ({
  isNovelRecentlyRefreshed: jest.fn(() => false),
  markNovelRefreshed: jest.fn(),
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
const mockMarkNovelRefreshed = markNovelRefreshed as jest.MockedFunction<
  typeof markNovelRefreshed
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
    mockMarkNovelRefreshed.mockClear();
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
      expect.objectContaining({ enqueue, manual: true }),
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
      },
    );
    expect(mockMarkNovelRefreshed).not.toHaveBeenCalled();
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

    expect(mockMarkNovelRefreshed).not.toHaveBeenCalled();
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
    expect(mockUpdateNovel.mock.calls[0][3].manual).toBe(false);

    let manualPromise!: Promise<void>;
    act(() => {
      manualPromise = result.current.refresh();
    });

    expect(result.current.updating).toBe(true);
    expect(mockUpdateNovel).toHaveBeenCalledTimes(1);
    expect(mockUpdateNovel.mock.calls[0][3].manual).toBe(true);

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
});

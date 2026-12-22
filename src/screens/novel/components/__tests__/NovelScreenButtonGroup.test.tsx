import { fireEvent, render, screen, waitFor } from '@test-utils';

import NovelScreenButtonGroup from '../NovelScreenButtonGroup/NovelScreenButtonGroup';
import { NovelInfo } from '@database/types';
import { ThemeColors } from '@theme/types';
import { startOfLocalDay, toLocalDay } from '@services/updates/releaseSchedule';

const mockSetNovel = jest.fn();
const mockUpdateNovelCategories = jest.fn();
const mockGetNovelById = jest.fn();
const mockGetCategoriesWithCount = jest.fn();
const mockRefetchLibrary = jest.fn();
const mockSetNovelFetchInterval = jest.fn();

jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);

jest.mock('@services/updates/novelSchedule', () => ({
  setNovelFetchInterval: (...args: unknown[]) =>
    mockSetNovelFetchInterval(...args),
}));

jest.mock('@components/Context/LibraryContext', () => ({
  useLibraryActions: () => ({
    refetchLibrary: mockRefetchLibrary,
  }),
}));

jest.mock('@database/queries/NovelQueries', () => ({
  getNovelById: (...args: unknown[]) => mockGetNovelById(...args),
  updateNovelCategories: (...args: unknown[]) =>
    mockUpdateNovelCategories(...args),
}));

jest.mock('@database/queries/CategoryQueries', () => ({
  getCategoriesWithCount: (...args: unknown[]) =>
    mockGetCategoriesWithCount(...args),
}));

jest.mock('@i18n/translations', () => ({
  getString: (key: string) => key,
}));

jest.mock('@hooks/persisted', () => ({
  useAppSettings: () => ({ reduceAppAnimations: false }),
  useTracker: () => ({ tracker: undefined }),
  useTrackedNovel: () => ({ trackedNovel: undefined }),
  useTheme: () =>
    ({
      primary: '#111111',
      outline: '#222222',
      rippleColor: '#333333',
      onSurface: '#444444',
      surface: '#555555',
      surfaceContainerHigh: '#666666',
      onSurfaceVariant: '#777777',
      scrim: '#000000',
    }) as ThemeColors,
}));

jest.mock('react-native-device-info', () => ({
  __esModule: true,
  default: {
    supportedAbis: jest.fn().mockResolvedValue(['arm64-v8a']),
  },
}));

jest.mock('@hooks', () => {
  const { useCallback: mockUseCallback, useState: mockUseState } =
    jest.requireActual('react');
  const useBoolean = (defaultValue?: boolean) => {
    const [value, setValue] = mockUseState(!!defaultValue);
    const setTrue = mockUseCallback(() => setValue(true), []);
    const setFalse = mockUseCallback(() => setValue(false), []);
    return {
      value,
      setTrue,
      setFalse,
      toggle: () => setValue((v: boolean) => !v),
    };
  };
  return { useBoolean };
});

jest.mock('@screens/novel/NovelContext', () => ({
  useNovelAction: () => mockSetNovel,
}));

const theme = {
  primary: '#111111',
  outline: '#222222',
  rippleColor: '#333333',
} as ThemeColors;

const baseNovel: NovelInfo = {
  id: 1,
  path: '/test/novel',
  pluginId: 'test-plugin',
  name: 'Test Novel',
  inLibrary: true,
  isLocal: false,
};

const readingCategory = {
  id: 10,
  name: 'Reading',
  sort: 1,
  novelsCount: 0,
};

describe('NovelScreenButtonGroup', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetCategoriesWithCount.mockResolvedValue([readingCategory]);
  });

  it('refreshes the library after assigning a new category', async () => {
    render(
      <NovelScreenButtonGroup
        novel={baseNovel}
        theme={theme}
        handleTrackerSheet={jest.fn()}
        handleFollowNovel={jest.fn()}
      />,
    );

    fireEvent(screen.getByText('novelScreen.inLibaray'), 'longPress');
    await screen.findByText(readingCategory.name);
    fireEvent.press(screen.getByText(readingCategory.name));
    fireEvent.press(screen.getByText('common.ok'));

    await waitFor(() =>
      expect(mockUpdateNovelCategories).toHaveBeenCalledWith([1], [10]),
    );
    await waitFor(() => expect(mockRefetchLibrary).toHaveBeenCalled());
    expect(mockSetNovel).not.toHaveBeenCalled();
  });

  it('adds a novel to the library and shows its schedule when categories are set', async () => {
    mockGetNovelById.mockReturnValue({
      fetchInterval: 3,
      nextUpdate: '2026-12-25T00:00:00.000Z',
    });
    render(
      <NovelScreenButtonGroup
        novel={{ ...baseNovel, inLibrary: false }}
        theme={theme}
        handleTrackerSheet={jest.fn()}
        handleFollowNovel={jest.fn()}
      />,
    );

    fireEvent(screen.getByText('novelScreen.addToLibaray'), 'longPress');
    await screen.findByText(readingCategory.name);
    fireEvent.press(screen.getByText(readingCategory.name));
    fireEvent.press(screen.getByText('common.ok'));

    await waitFor(() =>
      expect(mockUpdateNovelCategories).toHaveBeenCalledWith([1], [10]),
    );
    await waitFor(() => expect(mockRefetchLibrary).toHaveBeenCalled());
    expect(mockSetNovel).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 1,
        inLibrary: true,
        fetchInterval: 3,
        nextUpdate: '2026-12-25T00:00:00.000Z',
      }),
    );
  });

  describe('confirming the dialog with nothing checked', () => {
    const openDialog = async (
      novel: NovelInfo,
      checkedCategories: number,
      handleFollowNovel = jest.fn(),
    ) => {
      mockGetCategoriesWithCount.mockResolvedValue([
        { ...readingCategory, novelsCount: checkedCategories },
      ]);
      render(
        <NovelScreenButtonGroup
          novel={novel}
          theme={theme}
          handleTrackerSheet={jest.fn()}
          handleFollowNovel={handleFollowNovel}
        />,
      );
      fireEvent(
        screen.getByText(
          novel.inLibrary
            ? 'novelScreen.inLibaray'
            : 'novelScreen.addToLibaray',
        ),
        'longPress',
      );
      await screen.findByText(readingCategory.name);
      return handleFollowNovel;
    };

    it('removes a library novel the way tapping the button does', async () => {
      const handleFollowNovel = await openDialog(baseNovel, 1);
      expect(screen.queryByText('common.remove')).toBeNull();

      fireEvent.press(screen.getByText(readingCategory.name));
      expect(screen.queryByText('common.ok')).toBeNull();
      fireEvent.press(screen.getByText('common.remove'));

      await waitFor(() => expect(handleFollowNovel).toHaveBeenCalledTimes(1));
      expect(mockUpdateNovelCategories).not.toHaveBeenCalled();
      expect(screen.queryByText(readingCategory.name)).toBeNull();
    });

    it('does not offer removal before the categories have loaded', () => {
      mockGetCategoriesWithCount.mockReturnValue(new Promise(() => {}));
      render(
        <NovelScreenButtonGroup
          novel={baseNovel}
          theme={theme}
          handleTrackerSheet={jest.fn()}
          handleFollowNovel={jest.fn()}
        />,
      );

      fireEvent(screen.getByText('novelScreen.inLibaray'), 'longPress');

      expect(screen.getByText('common.ok')).toBeOnTheScreen();
      expect(screen.queryByText('common.remove')).toBeNull();
    });

    it.each([
      ['a novel outside the library', { ...baseNovel, inLibrary: false }],
      ['an imported novel', { ...baseNovel, isLocal: true }],
    ])('still saves the empty selection for %s', async (_, novel) => {
      const handleFollowNovel = await openDialog(novel, 0);
      expect(screen.queryByText('common.remove')).toBeNull();

      fireEvent.press(screen.getByText('common.ok'));

      await waitFor(() =>
        expect(mockUpdateNovelCategories).toHaveBeenCalledWith([1], []),
      );
      expect(handleFollowNovel).not.toHaveBeenCalled();
    });
  });

  describe('next update button', () => {
    const dueIn = (days: number) =>
      startOfLocalDay(toLocalDay(new Date()) + days).toISOString();
    const renderWith = (novel: NovelInfo) =>
      render(
        <NovelScreenButtonGroup
          novel={novel}
          theme={theme}
          handleTrackerSheet={jest.fn()}
          handleFollowNovel={jest.fn()}
        />,
      );

    it('shows Soon for a novel due today and explains the prediction', () => {
      renderWith({ ...baseNovel, fetchInterval: 7, nextUpdate: dueIn(0) });

      fireEvent.press(screen.getByText('novelScreen.nextUpdate.soon'));

      expect(
        screen.getByText('novelScreen.nextUpdate.expected'),
      ).toBeOnTheScreen();
    });

    it('shows the days until a later update', () => {
      renderWith({ ...baseNovel, fetchInterval: 7, nextUpdate: dueIn(3) });

      expect(screen.getByText('time.days')).toBeOnTheScreen();
    });

    it('shows N/A for a completed novel and says there is no prediction', () => {
      renderWith({
        ...baseNovel,
        status: 'Completed',
        fetchInterval: 7,
        nextUpdate: dueIn(3),
      });

      fireEvent.press(screen.getByText('novelScreen.nextUpdate.notApplicable'));

      expect(
        screen.getByText('novelScreen.nextUpdate.expectedNull'),
      ).toBeOnTheScreen();
    });

    it('pins a custom update frequency picked in the dialog', async () => {
      const nextUpdate = dueIn(3);
      mockSetNovelFetchInterval.mockResolvedValue({
        fetchInterval: -3,
        nextUpdate,
      });
      renderWith({ ...baseNovel, fetchInterval: 7, nextUpdate: dueIn(5) });

      fireEvent.press(screen.getByText('time.days'));
      fireEvent.press(screen.getByText('3'));
      fireEvent.press(screen.getByText('common.ok'));

      await waitFor(() =>
        expect(mockSetNovelFetchInterval).toHaveBeenCalledWith(1, 3),
      );
      await waitFor(() =>
        expect(mockSetNovel).toHaveBeenCalledWith(
          expect.objectContaining({ id: 1, fetchInterval: -3, nextUpdate }),
        ),
      );
    });

    it('leaves the interval alone when the dialog is cancelled', () => {
      renderWith({ ...baseNovel, fetchInterval: -5, nextUpdate: dueIn(2) });

      fireEvent.press(screen.getByText('time.days'));
      fireEvent.press(screen.getByText('3'));
      fireEvent.press(screen.getByText('common.cancel'));

      expect(mockSetNovelFetchInterval).not.toHaveBeenCalled();
    });

    it('is hidden for novels outside the library', () => {
      renderWith({ ...baseNovel, inLibrary: false, nextUpdate: dueIn(0) });

      expect(screen.queryByText('novelScreen.nextUpdate.soon')).toBeNull();
    });
  });
});

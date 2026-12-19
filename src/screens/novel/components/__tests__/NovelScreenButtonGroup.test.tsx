import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';

import NovelScreenButtonGroup from '../NovelScreenButtonGroup/NovelScreenButtonGroup';
import { NovelInfo } from '@database/types';
import { ThemeColors } from '@theme/types';
import { startOfLocalDay, toLocalDay } from '@services/updates/releaseSchedule';

const mockSetNovel = jest.fn();
const mockUpdateNovelCategories = jest.fn();
const mockGetCategoriesWithCount = jest.fn();
const mockRefetchLibrary = jest.fn();
const mockSetNovelFetchInterval = jest.fn();
const mockRemoveNovelsFromLibrary = jest.fn();
const mockNavigate = jest.fn();
const mockGoBack = jest.fn();

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate, goBack: mockGoBack }),
}));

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
  removeNovelsFromLibrary: (...args: unknown[]) =>
    mockRemoveNovelsFromLibrary(...args),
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

  it('adds a novel to the library and refreshes it when categories are set', async () => {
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
      expect.objectContaining({ id: 1, inLibrary: true }),
    );
  });

  describe('imported novels', () => {
    const localNovel: NovelInfo = {
      ...baseNovel,
      pluginId: 'local',
      path: '/novels/local/1',
      isLocal: true,
    };

    it('asks before deleting an imported novel and closes its screen', async () => {
      const handleFollowNovel = jest.fn();
      mockRemoveNovelsFromLibrary.mockResolvedValue(undefined);
      render(
        <NovelScreenButtonGroup
          novel={localNovel}
          theme={theme}
          handleTrackerSheet={jest.fn()}
          handleFollowNovel={handleFollowNovel}
        />,
      );

      fireEvent.press(screen.getByText('novelScreen.inLibaray'));
      expect(
        screen.getByText('libraryScreen.removeImportedMessage'),
      ).toBeOnTheScreen();
      expect(mockRemoveNovelsFromLibrary).not.toHaveBeenCalled();

      fireEvent.press(screen.getByText('common.remove'));

      await waitFor(() => expect(mockGoBack).toHaveBeenCalled());
      expect(mockRemoveNovelsFromLibrary).toHaveBeenCalledWith([1]);
      expect(mockRefetchLibrary).toHaveBeenCalled();
      expect(handleFollowNovel).not.toHaveBeenCalled();
    });

    it('keeps an imported novel when removal is cancelled', () => {
      render(
        <NovelScreenButtonGroup
          novel={localNovel}
          theme={theme}
          handleTrackerSheet={jest.fn()}
          handleFollowNovel={jest.fn()}
        />,
      );

      fireEvent.press(screen.getByText('novelScreen.inLibaray'));
      fireEvent.press(screen.getByText('common.cancel'));

      expect(mockRemoveNovelsFromLibrary).not.toHaveBeenCalled();
      expect(mockGoBack).not.toHaveBeenCalled();
    });

    it('adds an imported novel outside the library back without asking', () => {
      const handleFollowNovel = jest.fn();
      render(
        <NovelScreenButtonGroup
          novel={{ ...localNovel, inLibrary: false }}
          theme={theme}
          handleTrackerSheet={jest.fn()}
          handleFollowNovel={handleFollowNovel}
        />,
      );

      fireEvent.press(screen.getByText('novelScreen.addToLibaray'));

      expect(handleFollowNovel).toHaveBeenCalled();
      expect(
        screen.queryByText('libraryScreen.removeImportedMessage'),
      ).toBeNull();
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

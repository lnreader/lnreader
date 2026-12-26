import { fireEvent, render, screen, waitFor } from '@test-utils';
import { AnimatedLegendList } from '@legendapp/list/reanimated';
import { FastScrollbar } from '@components/FastScrollbar';
import { History } from '@database/types';
import { useHistory } from '@hooks/persisted';
import HistoryScreen from '../HistoryScreen';

const mockMetrics = {
  listProps: { onScroll: () => {}, onScrollBeginDrag: () => {} },
};

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ addListener: () => () => {}, navigate: () => {} }),
}));
jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);
jest.mock('@screens/novel/NovelContext', () => ({}));
jest.mock('@legendapp/list/reanimated', () => ({
  AnimatedLegendList: jest.requireActual('react-native').FlatList,
}));
jest.mock('@components/FastScrollbar', () => ({
  FastScrollbar: () => null,
  useFastScrollMetrics: () => mockMetrics,
}));
jest.mock('@hooks', () => ({
  useBoolean: jest.requireActual('@hooks/common/useBoolean').default,
  useSearch: jest.requireActual('@hooks/common/useSearch').default,
}));
jest.mock('@hooks/persisted', () => ({
  useAppSettings: () => ({}),
  useHistory: jest.fn(),
  useTheme: () => ({}),
}));

const mockUseHistory = useHistory as jest.MockedFunction<typeof useHistory>;

const chapter = (novelId: number, novelName: string, readTime: string) =>
  ({
    id: novelId * 100,
    novelId,
    novelName,
    novelPath: `/novel/${novelId}`,
    novelCover: null,
    pluginId: 'test',
    inLibrary: true,
    chapterNumber: 1,
    readTime,
  }) as History;

const history = [
  chapter(1, 'Alpha', '2024-05-02 21:00:00'),
  chapter(2, 'Beta', '2024-05-02 09:00:00'),
  chapter(3, 'Gamma', '2024-04-30 10:00:00'),
];

const removeChapterFromHistory = jest.fn();

const showHistory = (items: History[]) =>
  mockUseHistory.mockReturnValue({
    isLoading: false,
    history: items,
    error: undefined,
    clearAllHistory: jest.fn(),
    removeChapterFromHistory,
    removeNovelFromHistory: jest.fn(),
  });

const navigation = {
  addListener: () => () => {},
  isFocused: () => true,
  navigate: jest.fn(),
};

const screenElement = () => (
  <HistoryScreen navigation={navigation as never} route={{} as never} />
);

describe('HistoryScreen', () => {
  beforeEach(() => {
    showHistory(history);
  });

  it('connects the scrollbar to the list, counting date headers', () => {
    render(screenElement());

    const list = screen.UNSAFE_getByType(AnimatedLegendList);
    const scrollbar = screen.UNSAFE_getByType(FastScrollbar);

    expect(list.props).toMatchObject(mockMetrics.listProps);
    expect(scrollbar.props.metrics).toBe(mockMetrics);
    expect(scrollbar.props.itemCount).toBe(5);
  });

  it('shows only matching novels while searching', () => {
    render(screenElement());
    fireEvent.changeText(screen.getByPlaceholderText('Search history'), 'gam');

    expect(screen.getByText('Gamma')).toBeTruthy();
    expect(screen.queryByText('Alpha')).toBeNull();
    expect(screen.queryByText('Beta')).toBeNull();
  });

  it('removes the entry whose delete button was pressed', async () => {
    const { rerender } = render(screenElement());

    fireEvent.press(screen.getAllByLabelText('Remove')[1]);
    const confirm = screen.getAllByText('Remove').at(-1)!;
    fireEvent.press(confirm);
    await waitFor(() =>
      expect(removeChapterFromHistory).toHaveBeenCalledWith(200),
    );

    showHistory(history.filter(item => item.novelId !== 2));
    rerender(screenElement());
    expect(screen.queryByText('Beta')).toBeNull();
    expect(screen.getByText('Alpha')).toBeTruthy();
    expect(screen.getByText('Gamma')).toBeTruthy();
  });

  it('shows the empty state without any history', () => {
    showHistory([]);
    render(screenElement());

    expect(screen.getByText('Nothing read recently')).toBeTruthy();
  });
});

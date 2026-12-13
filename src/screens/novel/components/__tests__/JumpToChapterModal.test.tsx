import type { ReactNode } from 'react';
import type { NovelInfo } from '@database/types';
import type { ChapterRow } from '@database/schema';
import {
  getNovelChaptersByNumber,
  getPageChapterIds,
} from '@database/queries/ChapterQueries';
import type { NovelSettings } from '@hooks/persisted/useNovel/types';
import { getString } from '@i18n/translations';
import { act, fireEvent, render, screen, waitFor } from '@test-utils';
import JumpToChapterModal from '../JumpToChapterModal';

const mockGetState = jest.fn();

jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);
jest.mock('@components/AppErrorBoundary/AppErrorBoundary', () => ({
  __esModule: true,
  default: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('@hooks/persisted', () => ({
  useTheme: jest.requireActual('@hooks/persisted/useTheme').useTheme,
  useAppSettings: () => ({ reduceAppAnimations: false }),
}));
jest.mock('@screens/novel/NovelContext', () => ({
  useNovelStoreApi: () => ({ getState: mockGetState }),
}));
jest.mock('@database/queries/ChapterQueries', () => ({
  getNovelChaptersByNumber: jest.fn(),
  getPageChapterIds: jest.fn(),
}));
jest.mock('@components', () => {
  const { Text } =
    jest.requireActual<typeof import('react-native')>('react-native');
  const Section = ({ children }: { children: ReactNode }) => children;
  return {
    Dialog: {
      Root: Section,
      Header: Section,
      Title: Text,
      Description: Text,
      ScrollArea: Section,
      Actions: Section,
      Action: ({ onPress, title }: { onPress: () => void; title: string }) => (
        <Text onPress={onPress}>{title}</Text>
      ),
    },
    SwitchItem: () => null,
  };
});
jest.mock('react-native-paper', () => {
  const { Text, TextInput } =
    jest.requireActual<typeof import('react-native')>('react-native');
  return {
    ...jest.requireActual<typeof import('react-native-paper')>(
      'react-native-paper',
    ),
    TextInput: ({
      label,
      ...props
    }: { label: string } & React.ComponentProps<typeof TextInput>) => (
      <TextInput accessibilityLabel={label} {...props} />
    ),
    HelperText: Text,
  };
});
jest.mock('@legendapp/list/react-native', () => ({
  LegendList: ({ ListHeaderComponent }: { ListHeaderComponent: ReactNode }) =>
    ListHeaderComponent,
}));

beforeEach(() => jest.clearAllMocks());

const target: ChapterRow = {
  id: 42,
  novelId: 7,
  path: '/chapter-100',
  name: 'Chapter 100',
  chapterNumber: 100,
  position: 99,
  page: '2',
  releaseTime: null,
  bookmark: false,
  unread: true,
  readTime: null,
  isDownloaded: true,
  updatedTime: null,
  progress: null,
  scanlator: null,
  timeSpent: 0,
};
const defaultSettings: NovelSettings = {
  sort: 'positionAsc',
  filter: [],
  showChapterTitles: true,
};

const renderModal = (settings: NovelSettings = defaultSettings) => {
  mockGetState.mockReturnValue({
    chapters: [{ id: 10 }],
    novelSettings: settings,
    pages: ['1', '2'],
    pageIndex: 1,
  });
  jest.mocked(getNovelChaptersByNumber).mockResolvedValue([target]);

  const hideModal = jest.fn();
  const scrollToIndex = jest.fn();
  render(
    <JumpToChapterModal
      hideModal={hideModal}
      modalVisible
      navigation={
        { navigate: jest.fn() } as unknown as React.ComponentProps<
          typeof JumpToChapterModal
        >['navigation']
      }
      novel={{ id: 7 } as NovelInfo}
      chapterListRef={{
        current: {
          scrollToIndex,
          scrollToOffset: jest.fn(),
          scrollToEnd: jest.fn(),
        },
      }}
    />,
  );
  return { hideModal, scrollToIndex };
};

const submitChapterNumber = () => {
  fireEvent.changeText(
    screen.getByLabelText(
      getString('novelScreen.jumpToChapterModal.chapterNumber'),
    ),
    '100',
  );
  fireEvent.press(screen.getByText(getString('common.search')));
};

it('scrolls to an unloaded chapter at its index on the current page', async () => {
  const { hideModal, scrollToIndex } = renderModal();
  jest.mocked(getPageChapterIds).mockResolvedValue([10, 11, target.id]);

  submitChapterNumber();

  await waitFor(() =>
    expect(scrollToIndex).toHaveBeenCalledWith(
      expect.objectContaining({ index: 2, viewPosition: 0.5 }),
    ),
  );
  expect(hideModal).toHaveBeenCalledTimes(1);
});

it('uses descending order and active filters to find the displayed index', async () => {
  const { scrollToIndex } = renderModal({
    ...defaultSettings,
    sort: 'positionDesc',
    filter: ['downloaded'],
    excludedScanlators: ['Hidden Group'],
  });
  jest.mocked(getPageChapterIds).mockResolvedValue([10, target.id, 9]);

  submitChapterNumber();

  await waitFor(() =>
    expect(scrollToIndex).toHaveBeenCalledWith(
      expect.objectContaining({ index: 1 }),
    ),
  );
  expect(getPageChapterIds).toHaveBeenCalledWith(
    7,
    ['downloaded'],
    '2',
    ['Hidden Group'],
    'positionDesc',
  );
});

it('ignores a chapter lookup that completes after dismissal', async () => {
  const { hideModal, scrollToIndex } = renderModal();
  let finishLookup!: (ids: number[]) => void;
  jest.mocked(getPageChapterIds).mockReturnValue(
    new Promise(resolve => {
      finishLookup = resolve;
    }),
  );

  submitChapterNumber();
  await waitFor(() => expect(getPageChapterIds).toHaveBeenCalled());
  fireEvent.press(screen.getByText(getString('common.cancel')));
  await act(async () => finishLookup([10, target.id]));

  expect(hideModal).toHaveBeenCalledTimes(1);
  expect(scrollToIndex).not.toHaveBeenCalled();
});

it('shows an error when the active filters exclude the requested chapter', async () => {
  const { hideModal, scrollToIndex } = renderModal({
    ...defaultSettings,
    filter: ['downloaded'],
  });
  jest.mocked(getPageChapterIds).mockResolvedValue([10, 11]);

  submitChapterNumber();

  expect(
    await screen.findByText(
      getString('novelScreen.jumpToChapterModal.error.chapterNotInList'),
    ),
  ).toBeOnTheScreen();
  expect(hideModal).not.toHaveBeenCalled();
  expect(scrollToIndex).not.toHaveBeenCalled();
});

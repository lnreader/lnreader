import './mocks';
import { renderHook } from '@test-utils';
import { DisplayModes } from '@screens/library/constants/constants';
import { useNovelCoverLayoutValue } from '../NovelCoverLayoutContext';

let mockDisplayMode: DisplayModes;
let mockDimensions: { width: number; height: number };

jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  default: () => mockDimensions,
  __esModule: true,
}));

jest.mock('@hooks/persisted', () => ({
  useLibrarySettings: () => ({
    displayMode: mockDisplayMode,
    novelsPerRow: 4,
    showDownloadBadges: true,
    showUnreadBadges: true,
  }),
}));

beforeEach(() => {
  mockDimensions = { width: 400, height: 800 };
  mockDisplayMode = DisplayModes.Comfortable;
});

it('keeps one column in List mode after rotating to landscape', () => {
  mockDisplayMode = DisplayModes.List;
  const { result, rerender } = renderHook(() => useNovelCoverLayoutValue());

  expect(result.current.numColumns).toBe(1);
  mockDimensions = { width: 800, height: 400 };
  rerender({});
  expect(result.current.numColumns).toBe(1);
});

it('uses the chosen grid size in portrait and six columns in landscape', () => {
  const { result, rerender } = renderHook(() => useNovelCoverLayoutValue());

  expect(result.current.numColumns).toBe(4);
  mockDimensions = { width: 800, height: 400 };
  rerender({});
  expect(result.current.numColumns).toBe(6);
});

it('uses three columns in global search when List mode is selected', () => {
  mockDisplayMode = DisplayModes.List;
  mockDimensions = { width: 800, height: 400 };

  const { result } = renderHook(() => useNovelCoverLayoutValue(true));
  expect(result.current.numColumns).toBe(3);
});

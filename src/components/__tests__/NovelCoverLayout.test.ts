import './mocks';
import { renderHook } from '@test-utils';
import { DisplayModes } from '@screens/library/constants/constants';
import { useNovelCoverLayoutValue } from '../NovelCoverLayoutContext';

let mockOrientation: 'potrait' | 'landscape';
let mockDisplayMode: DisplayModes;

jest.mock('@hooks', () => ({
  useDeviceOrientation: () => mockOrientation,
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
  mockOrientation = 'potrait';
  mockDisplayMode = DisplayModes.Comfortable;
});

it('keeps one column in List mode after rotating to landscape', () => {
  mockDisplayMode = DisplayModes.List;
  const { result, rerender } = renderHook(() => useNovelCoverLayoutValue());

  expect(result.current.numColumns).toBe(1);
  mockOrientation = 'landscape';
  rerender({});
  expect(result.current.numColumns).toBe(1);
});

it('uses the chosen grid size in portrait and six columns in landscape', () => {
  const { result, rerender } = renderHook(() => useNovelCoverLayoutValue());

  expect(result.current.numColumns).toBe(4);
  mockOrientation = 'landscape';
  rerender({});
  expect(result.current.numColumns).toBe(6);
});

it('uses three columns in global search when List mode is selected', () => {
  mockDisplayMode = DisplayModes.List;
  mockOrientation = 'landscape';

  const { result } = renderHook(() => useNovelCoverLayoutValue(true));
  expect(result.current.numColumns).toBe(3);
});

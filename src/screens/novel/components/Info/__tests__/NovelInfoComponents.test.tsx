import { useEffect } from 'react';
import { Text as RNText } from 'react-native';
import { Image } from 'expo-image';
import { fireEvent, render, screen } from '@test-utils';
import type { ThemeColors } from '@theme/types';
import {
  CoverImage,
  NovelGenres,
  NovelThumbnail,
} from '../NovelInfoComponents';

jest.mock('@hooks/persisted', () => ({
  useTheme: () => ({}),
}));

jest.mock('@screens/novel/NovelContext', () => ({
  NovelContextProvider: ({ children }: { children: React.ReactNode }) =>
    children,
}));

jest.mock('../../../../../components', () => {
  const { Text, View } = require('react-native');

  return {
    Chip: ({ label }: { label: string }) => <Text>{label}</Text>,
    NovelCoverImage: (props: Record<string, unknown>) => (
      <View testID="novel-cover-image" {...props} />
    ),
  };
});

jest.mock('react-native-safe-area-context', () => {
  const ReactModule = require('react');
  const { View } = jest.requireActual('react-native');
  const frame = { height: 844, width: 390, x: 0, y: 0 };
  const insets = { bottom: 0, left: 0, right: 0, top: 0 };
  return {
    SafeAreaFrameContext: ReactModule.createContext(frame),
    SafeAreaInsetsContext: ReactModule.createContext(insets),
    SafeAreaProvider: ({ children }: { children: React.ReactNode }) => children,
    SafeAreaView: ({ children, ...props }: { children: React.ReactNode }) =>
      ReactModule.createElement(View, props, children),
    initialWindowMetrics: { frame, insets },
    useSafeAreaFrame: () => frame,
    useSafeAreaInsets: () => insets,
  };
});

const theme = {
  background: '#FFFBFE',
  onBackground: '#1C1B1F',
} as ThemeColors;

describe('NovelGenres', () => {
  it('renders normalized genres', () => {
    render(
      <NovelGenres theme={theme} genres="Fantasy,  Adventure, , Romance " />,
    );

    expect(screen.getByText('Fantasy')).toBeTruthy();
    expect(screen.getByText('Adventure')).toBeTruthy();
    expect(screen.getByText('Romance')).toBeTruthy();
  });

  it.each([
    ['missing', undefined],
    ['null', null],
    ['malformed', ['Fantasy'] as unknown as string],
  ])('does not crash for %s genres', (_case, genres) => {
    expect(() =>
      render(<NovelGenres theme={theme} genres={genres} />),
    ).not.toThrow();
  });
});

describe('NovelThumbnail', () => {
  it('forwards source.headers via requestInit in collapsed and expanded states', () => {
    const headers = {
      Referer: 'https://example.com',
      'User-Agent': 'LNReader',
    };

    render(
      <NovelThumbnail
        recyclingKey="plugin:novel"
        source={{ uri: 'https://example.com/cover.jpg', headers }}
        theme={theme}
        setCustomNovelCover={jest.fn()}
        saveNovelCover={jest.fn()}
      />,
    );

    const collapsedCover = screen.getByTestId('novel-cover-image');
    expect(collapsedCover.props.iconSize).toBe(36);
    expect(collapsedCover.props.requestInit).toEqual({ headers });

    fireEvent.press(collapsedCover);

    const expandedCover = screen.getByTestId('novel-cover-image');
    expect(expandedCover.props.iconSize).toBe(64);
    expect(expandedCover.props.contentFit).toBe('contain');
    expect(expandedCover.props.requestInit).toEqual({ headers });
  });

  it('omits requestInit when source.headers is not provided', () => {
    render(
      <NovelThumbnail
        recyclingKey="plugin:novel"
        source={{ uri: 'https://example.com/cover.jpg' }}
        theme={theme}
        setCustomNovelCover={jest.fn()}
        saveNovelCover={jest.fn()}
      />,
    );

    const collapsedCover = screen.getByTestId('novel-cover-image');
    expect(collapsedCover.props.iconSize).toBe(36);
    expect(collapsedCover.props.requestInit).toBeUndefined();

    fireEvent.press(collapsedCover);

    const expandedCover = screen.getByTestId('novel-cover-image');
    expect(expandedCover.props.iconSize).toBe(64);
    expect(expandedCover.props.contentFit).toBe('contain');
    expect(expandedCover.props.requestInit).toBeUndefined();
  });
});

describe('CoverImage', () => {
  it('keeps the header mounted when the backdrop cover fails to load', () => {
    const onMount = jest.fn();
    const HeaderContent = () => {
      useEffect(onMount, []);
      return <RNText>Header content</RNText>;
    };

    render(
      <CoverImage
        source={{ uri: 'file:///novels/local/2/' }}
        theme={theme}
        hideBackdrop={false}
      >
        <HeaderContent />
      </CoverImage>,
    );

    fireEvent(screen.UNSAFE_getByType(Image), 'error');

    expect(screen.UNSAFE_queryByType(Image)).toBeNull();
    expect(screen.getByText('Header content')).toBeTruthy();
    expect(onMount).toHaveBeenCalledTimes(1);
  });
});

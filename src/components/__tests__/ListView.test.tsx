import './mocks';
import { Fragment, type ReactElement } from 'react';
import { render, screen } from '@test-utils';

import { useTheme } from '@hooks/persisted';
import type { NovelItem } from '@plugins/types';
import { DisplayModes } from '@screens/library/constants/constants';
import ListView from '../ListView';
import NovelCover from '../NovelCover';
import { NovelCoverLayoutProvider } from '../NovelCoverLayoutContext';

jest.mock('../NovelCoverImage', () => {
  const { View: RNView } = require('react-native');
  return (props: Record<string, unknown>) => (
    <RNView testID="novel-cover-image" {...props} />
  );
});

jest.mock(
  '@screens/browse/loadingAnimation/SourceScreenSkeletonLoading',
  () => 'SourceScreenSkeletonLoading',
);
jest.mock('@hooks', () => ({ useDeviceOrientation: () => 'portrait' }));

const novelItem: NovelItem = {
  id: undefined,
  name: 'Example Novel',
  path: 'novel/example',
  cover: 'https://example.com/cover.jpg',
};

const renderWithFragment = (element: ReactElement) =>
  render(element, { wrapper: Fragment });

const ListNovelCover = ({ headers }: { headers?: Record<string, string> }) => {
  const theme = useTheme();
  return (
    <NovelCoverLayoutProvider
      value={{
        coverHeight: 160,
        displayMode: DisplayModes.List,
        numColumns: 1,
        showDownloadBadges: false,
        showUnreadBadges: false,
      }}
    >
      <NovelCover
        item={novelItem}
        theme={theme}
        isSelected={false}
        onPress={jest.fn()}
        onLongPress={jest.fn()}
        libraryStatus={false}
        imageRequestInit={headers ? { headers } : undefined}
      />
    </NovelCoverLayoutProvider>
  );
};

describe('ListView cover requestInit forwarding', () => {
  it('forwards requestInit from ListView to NovelCoverImage', () => {
    const requestInit = {
      headers: {
        Referer: 'https://example.com/',
        'User-Agent': 'LNReader',
      },
    };

    renderWithFragment(
      <ListView
        item={novelItem}
        theme={useTheme()}
        onPress={jest.fn()}
        requestInit={requestInit}
      />,
    );

    const cover = screen.getByTestId('novel-cover-image');
    expect(cover.props.requestInit).toEqual(requestInit);
  });

  it('forwards imageRequestInit from NovelCover in List mode to ListView', () => {
    const headers = {
      Referer: 'https://example.com/',
      'User-Agent': 'LNReader',
    };

    renderWithFragment(<ListNovelCover headers={headers} />);

    const cover = screen.getByTestId('novel-cover-image');
    expect(cover.props.requestInit).toEqual({ headers });
  });
});

import { Fragment } from 'react';
import { render } from '@test-utils';
import BrowseScreen from '../BrowseScreen';

jest.mock('@screens/novel/NovelContext', () => ({}));
jest.mock('@hooks', () => ({ useSearch: () => ({ searchText: '' }) }));
jest.mock('@hooks/persisted', () => ({
  useAppSettings: () => ({}),
  useTheme: () => ({}),
}));
jest.mock('@components', () => ({ SafeAreaView: () => null }));
jest.mock('../components/PluginsTab', () => ({}));
jest.mock('../components/SourcesTab', () => ({}));
jest.mock('react-native-tab-view', () => ({ TabView: () => null }));

it('opens global search only when pressing the already focused Browse tab', () => {
  const navigate = jest.fn();
  const isFocused = jest.fn().mockReturnValueOnce(false).mockReturnValue(true);
  const preventDefault = jest.fn();
  const unsubscribe = jest.fn();
  const addListener = jest.fn(
    (
      _name: string,
      _listener: (event: { preventDefault: () => void }) => void,
    ) => unsubscribe,
  );
  const { unmount } = render(
    <BrowseScreen
      navigation={{ navigate, isFocused, addListener } as never}
      route={{} as never}
    />,
    { wrapper: Fragment },
  );
  const [name, press] = addListener.mock.calls[0];
  expect(name).toBe('tabPress');
  press({ preventDefault });
  expect(preventDefault).not.toHaveBeenCalled();
  expect(navigate).not.toHaveBeenCalled();

  press({ preventDefault });
  expect(preventDefault).toHaveBeenCalledTimes(1);
  expect(navigate).toHaveBeenCalledWith('GlobalSearchScreen', {});
  unmount();
  expect(unsubscribe).toHaveBeenCalledTimes(1);
});

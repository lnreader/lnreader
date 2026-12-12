import { Fragment } from 'react';
import { render } from '@test-utils';
import { useLastUsedPluginId } from '@hooks/persisted';
import { defaultTheme } from '@theme/md3/defaultTheme';
import type { ThemeColors } from '@theme/types';
import { SourcesTab } from '../SourcesTab';

jest.mock('@hooks/persisted', () => ({
  useBrowseSettings: () => ({}),
  useFilteredInstalledPlugins: () => [
    {
      id: 'source',
      name: 'Source',
      site: 'https://example.com',
      lang: 'English',
    },
  ],
  useLastUsedPluginId: jest.fn(),
  usePinnedPlugins: () => [],
  usePluginActions: () => ({ setLastUsedPluginId: jest.fn() }),
}));
jest.mock('@legendapp/list/react-native', () => ({ LegendList: () => null }));
jest.mock('@screens/novel/NovelContext', () => ({}));
jest.mock('@components', () => ({ EmptyView: () => null }));

function renderSources(lastUsedId?: string) {
  jest.mocked(useLastUsedPluginId).mockReturnValue(lastUsedId);
  const navigate = jest.fn();
  const isFocused = jest.fn(() => true);
  const preventDefault = jest.fn();
  const addListener = jest.fn(
    (
      _name: string,
      _listener: (event: { preventDefault: () => void }) => void,
    ) => jest.fn(),
  );
  render(
    <SourcesTab
      navigation={{ navigate, isFocused, addListener } as never}
      onOpenPlugins={jest.fn()}
      searchText=""
      theme={defaultTheme.light as ThemeColors}
    />,
    { wrapper: Fragment },
  );
  const [name, listener] = addListener.mock.calls[0];
  expect(name).toBe('tabPress');
  return {
    navigate,
    isFocused,
    preventDefault,
    press: () => listener({ preventDefault }),
  };
}

it('only opens the last source when Browse is already focused', () => {
  const view = renderSources('source');
  view.isFocused.mockReturnValueOnce(false);
  view.press();
  expect(view.preventDefault).not.toHaveBeenCalled();
  expect(view.navigate).not.toHaveBeenCalled();

  view.press();
  expect(view.preventDefault).toHaveBeenCalledTimes(1);
  expect(view.navigate).toHaveBeenCalledWith('SourceScreen', {
    pluginId: 'source',
    pluginName: 'Source',
    site: 'https://example.com',
  });
});

it.each([undefined, 'unavailable'])(
  'leaves Browse open for last source %s',
  id => {
    const view = renderSources(id);
    view.press();
    expect(view.preventDefault).not.toHaveBeenCalled();
    expect(view.navigate).not.toHaveBeenCalled();
  },
);

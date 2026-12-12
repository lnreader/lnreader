import type { ReactNode } from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';

import type { NovelItem } from '@plugins/types';
import MassMigration from '../MassMigration';

jest.mock('@i18n/translations', () => ({
  getString: (key: string, options?: Record<string, unknown>) =>
    options ? `${key} ${JSON.stringify(options)}` : key,
}));

jest.mock('@components', () => {
  const { createElement, Fragment } = require('react');
  const { Pressable, Text, View } = require('react-native');
  const passThrough = ({ children }: { children: ReactNode }) =>
    createElement(Fragment, null, children);
  const pressable = ({
    label,
    title,
    description,
    status,
    disabled,
    onPress,
    children,
  }: {
    label?: string;
    title?: string;
    description?: string;
    status?: boolean;
    disabled?: boolean;
    onPress?: () => void;
    children?: ReactNode;
  }) =>
    createElement(
      Pressable,
      {
        accessibilityState: { checked: status, disabled },
        disabled,
        onPress,
      },
      createElement(Text, null, label ?? title ?? children),
      description ? createElement(Text, null, description) : null,
    );
  return {
    Appbar: ({ title }: { title: string }) => createElement(Text, null, title),
    Button: pressable,
    Checkbox: pressable,
    RadioButton: pressable,
    SafeAreaView: ({ children }: { children: ReactNode }) =>
      createElement(View, null, children),
    Dialog: {
      Root: ({
        visible,
        children,
      }: {
        visible: boolean;
        children: ReactNode;
      }) => (visible ? createElement(View, null, children) : null),
      Header: passThrough,
      Title: passThrough,
      Description: passThrough,
      ScrollArea: passThrough,
      Actions: passThrough,
      Action: pressable,
    },
  };
});

jest.mock('react-native-paper', () => ({ ProgressBar: () => null }));

jest.mock('../MigrationSourceItem', () => {
  const { createElement } = require('react');
  const { Pressable, Text } = require('react-native');
  return ({ item, onPress }: { item: { name: string }; onPress: () => void }) =>
    createElement(Pressable, { onPress }, createElement(Text, null, item.name));
});

jest.mock('../MigrationReviewDialog', () => {
  const { createElement } = require('react');
  const { Pressable, Text } = require('react-native');
  return ({
    visible,
    onMigrate,
  }: {
    visible: boolean;
    onMigrate: () => void;
  }) =>
    visible
      ? createElement(
          Pressable,
          { onPress: onMigrate },
          createElement(Text, null, 'confirm-migration'),
        )
      : null;
});

const mockTargets = [
  { id: 'source', name: 'Source' },
  { id: 'target', name: 'Target' },
];
jest.mock('@hooks/persisted', () => ({
  useTheme: () => ({}),
  useFilteredInstalledPlugins: () => mockTargets,
}));

const mockLibrary = [
  { id: 1, name: 'Shadow Slave', path: '/s1', pluginId: 'source' },
  { id: 2, name: 'Overlord', path: '/s2', pluginId: 'source' },
  { id: 3, name: 'Unknown Novel', path: '/s3', pluginId: 'source' },
];
jest.mock('@screens/library/hooks/useLibrary', () => ({
  useLibraryNovels: () => ({ library: mockLibrary }),
}));

const mockResults: Record<string, NovelItem[]> = {
  'Shadow Slave': [
    { id: undefined, name: 'Shadow Slave (Web Novel)', path: '/t1' },
  ],
  Overlord: [
    { id: undefined, name: 'Overlord', path: '/t2a' },
    { id: undefined, name: 'Overlord [LN]', path: '/t2b' },
  ],
  'Unknown Novel': [],
};
const mockSearchNovels = jest.fn(async (name: string) => mockResults[name]);
jest.mock('@plugins/pluginManager', () => ({
  getPlugin: () => ({ searchNovels: mockSearchNovels }),
}));

jest.mock('@services/plugin/fetch', () => ({
  fetchNovel: jest.fn(async () => ({ chapters: [{}, {}, {}], totalPages: 1 })),
}));

const mockEnqueue = jest.fn();
jest.mock('@services/backgroundTasks', () => ({
  backgroundTasks: { enqueue: (...args: unknown[]) => mockEnqueue(...args) },
}));

jest.mock('@utils/showToast', () => ({ showToast: jest.fn() }));

jest.mock('../massMigration', () => {
  const actual = jest.requireActual('../massMigration');
  return {
    ...actual,
    runSequentially: (
      items: unknown[],
      work: (item: unknown, index: number) => Promise<void>,
      options: { shouldStop: () => boolean },
    ) => actual.runSequentially(items, work, { ...options, delayMs: 0 }),
  };
});

const goBack = jest.fn();
const renderScreen = () =>
  render(
    <MassMigration
      navigation={{ goBack } as never}
      route={
        {
          params: { pluginId: 'source', novels: mockLibrary },
        } as never
      }
    />,
  );

describe('MassMigration', () => {
  it('searches each novel, preselects only clear matches, and queues the confirmed ones', async () => {
    renderScreen();

    expect(screen.queryByText('Source')).toBeNull();
    fireEvent.press(screen.getByText('Target'));

    expect(
      await screen.findByText('browseScreen.migration.massTitle {"count":1}'),
    ).toBeTruthy();
    expect(mockSearchNovels.mock.calls.map(([name]) => name)).toEqual([
      'Shadow Slave',
      'Overlord',
      'Unknown Novel',
    ]);
    expect(
      screen.getByText(
        'browseScreen.migration.migrateTo {"name":"Shadow Slave (Web Novel)"} · browseScreen.migration.chapterCount {"count":3}',
      ),
    ).toBeTruthy();
    expect(
      screen.getByText('browseScreen.migration.ambiguousMatch'),
    ).toBeTruthy();
    expect(screen.getByText('browseScreen.migration.noMatch')).toBeTruthy();

    // Pick one of the two Overlord results by hand.
    fireEvent.press(screen.getByText('Overlord'));
    fireEvent.press(screen.getByText('Overlord [LN]'));
    fireEvent.press(screen.getByText('common.done'));
    expect(
      await screen.findByText('browseScreen.migration.massTitle {"count":2}'),
    ).toBeTruthy();

    fireEvent.press(
      screen.getByText('browseScreen.migration.massTitle {"count":2}'),
    );
    fireEvent.press(screen.getByText('confirm-migration'));

    expect(mockEnqueue).toHaveBeenCalledTimes(1);
    const tasks = mockEnqueue.mock.calls[0][0];
    expect(
      tasks.map(
        (task: {
          data: { fromNovel: { id: number }; toNovelPath: string };
        }) => [task.data.fromNovel.id, task.data.toNovelPath],
      ),
    ).toEqual([
      [1, '/t1'],
      [2, '/t2b'],
    ]);
    expect(goBack).toHaveBeenCalled();
  });
});

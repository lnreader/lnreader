import './mocks';
import { Fragment } from 'react';
import {
  createNavigatorFactory,
  NavigationContainer,
  TabRouter,
  useNavigationBuilder,
  type EventArg,
  type ParamListBase,
  type TabActionHelpers,
  type TabNavigationState,
  type TabRouterOptions,
} from '@react-navigation/native';
import type {
  BottomTabNavigationEventMap,
  BottomTabNavigationOptions,
  BottomTabNavigatorProps,
} from '@react-navigation/bottom-tabs';
import { fireEvent, render, screen } from '@test-utils';
import { useTheme } from '@hooks/persisted';
import BottomTabBar from '../BottomTabBar';

jest.mock('@react-navigation/native', () =>
  jest.requireActual('@react-navigation/native'),
);

type TestNavigatorProps = BottomTabNavigatorProps & { showLabels: boolean };

function TestNavigator({ showLabels, ...options }: TestNavigatorProps) {
  const theme = useTheme();
  const {
    state,
    navigation,
    descriptors,
    render: renderNavigation,
  } = useNavigationBuilder<
    TabNavigationState<ParamListBase>,
    TabRouterOptions,
    TabActionHelpers<ParamListBase>,
    BottomTabNavigationOptions,
    BottomTabNavigationEventMap
  >(TabRouter, options);

  return renderNavigation(
    <BottomTabBar
      state={state}
      navigation={navigation}
      descriptors={descriptors}
      insets={{ top: 0, bottom: 0, left: 0, right: 0 }}
      theme={theme}
      showLabelsInNav={showLabels}
      renderIcon={() => null}
    />,
  );
}

const Tab = createNavigatorFactory(TestNavigator)();
const EmptyScreen = () => null;
const onBrowseLongPress = jest.fn();

function Tabs({
  badge,
  showLabels = false,
  blockBrowse = false,
}: {
  badge?: string;
  showLabels?: boolean;
  blockBrowse?: boolean;
}) {
  return (
    <NavigationContainer>
      <Tab.Navigator initialRouteName="Library" showLabels={showLabels}>
        <Tab.Screen
          name="Library"
          component={EmptyScreen}
          options={{ title: 'My library' }}
        />
        <Tab.Screen
          name="Browse"
          component={EmptyScreen}
          listeners={{
            tabPress: (event: EventArg<'tabPress', true>) => {
              if (blockBrowse) {
                event.preventDefault();
              }
            },
            tabLongPress: onBrowseLongPress,
          }}
          options={{
            title: 'Discover',
            tabBarAccessibilityLabel: 'Browse sources',
            tabBarBadge: badge,
            tabBarBadgeStyle: { backgroundColor: '#123456' },
          }}
        />
      </Tab.Navigator>
    </NavigationContainer>
  );
}

it('names tabs and updates selection even when visual labels are hidden', () => {
  render(<Tabs />, { wrapper: Fragment });
  expect(
    screen.getByRole('tab', { name: 'My library', selected: true }),
  ).toBeOnTheScreen();
  const browse = screen.getByRole('tab', {
    name: 'Browse sources',
    selected: false,
  });
  expect(screen.queryByText('Discover')).toBeNull();

  fireEvent.press(browse);
  expect(
    screen.getByRole('tab', { name: 'Browse sources', selected: true }),
  ).toBeOnTheScreen();
  expect(
    screen.getByRole('tab', { name: 'My library', selected: false }),
  ).toBeOnTheScreen();
});

it('shows the configured badge and removes it when the count clears', () => {
  const { rerender } = render(<Tabs badge="3" />, { wrapper: Fragment });
  expect(screen.getByText('3')).toHaveStyle({ backgroundColor: '#123456' });

  rerender(<Tabs showLabels />);
  expect(screen.queryByText('3')).toBeNull();
  expect(screen.getByText('Discover')).toBeOnTheScreen();
});

it('respects a prevented tab press and emits the long-press event', () => {
  render(<Tabs blockBrowse />, { wrapper: Fragment });
  const browse = screen.getByRole('tab', { name: 'Browse sources' });

  fireEvent.press(browse);
  expect(
    screen.getByRole('tab', { name: 'My library', selected: true }),
  ).toBeOnTheScreen();
  fireEvent(browse, 'longPress');
  expect(onBrowseLongPress).toHaveBeenCalledTimes(1);
});

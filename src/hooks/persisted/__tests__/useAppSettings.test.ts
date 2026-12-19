import { renderHook } from '@testing-library/react-native';
import { useMMKVObject } from 'react-native-mmkv';

import { useAppSettings } from '../useSettings';

jest.mock('react-native-mmkv', () => ({
  createMMKV: () => ({ getString: jest.fn(), set: jest.fn() }),
  useMMKVObject: jest.fn(),
}));

const mockUseMMKVObject = useMMKVObject as jest.Mock;

describe('useAppSettings time tracking', () => {
  it('defaults to enabled when nothing is stored', () => {
    mockUseMMKVObject.mockReturnValue([undefined, jest.fn()]);
    const { result } = renderHook(useAppSettings);

    expect(result.current.timeTrackingEnabled).toBe(true);
  });

  it('defaults to enabled for settings saved before the key existed', () => {
    mockUseMMKVObject.mockReturnValue([
      { showScrollPercentage: true },
      jest.fn(),
    ]);
    const { result } = renderHook(useAppSettings);

    expect(result.current.timeTrackingEnabled).toBe(true);
  });

  it('keeps an explicit choice and a "never" inactivity timeout', () => {
    mockUseMMKVObject.mockReturnValue([
      { timeTrackingEnabled: false },
      jest.fn(),
    ]);
    const { result } = renderHook(useAppSettings);

    expect(result.current.timeTrackingEnabled).toBe(false);
    expect(result.current.inactivityTimeoutMs).toBeUndefined();
  });
});

import { act, renderHook } from '@testing-library/react-native';
import type { NativeScrollEvent, NativeSyntheticEvent } from 'react-native';
import { useFastScrollMetrics } from '../useFastScrollMetrics';

const scrollEvent = (contentHeight: number) =>
  ({
    nativeEvent: {
      contentSize: { height: contentHeight, width: 400 },
      layoutMeasurement: { height: 800, width: 400 },
    },
  }) as NativeSyntheticEvent<NativeScrollEvent>;

describe('useFastScrollMetrics', () => {
  it('follows the list when it grows without a scroll event', () => {
    const { result } = renderHook(() => useFastScrollMetrics());
    const { contentLength, listProps, scrollOffset } = result.current;

    act(() => {
      scrollOffset.set(1200);
      listProps.onScroll(scrollEvent(2000));
    });
    expect(contentLength.get()).toBe(2000);

    act(() => listProps.onContentSizeChange(400, 34000));
    expect(contentLength.get()).toBe(34000);
    expect(scrollOffset.get()).toBe(1200);
  });
});

import { useFocusEffect } from '@react-navigation/native';
import { renderHook, waitFor } from '@testing-library/react-native';
import { getHistoryFromDb } from '@database/queries/HistoryQueries';
import useHistory from '../useHistory';

jest.mock('@database/queries/HistoryQueries', () => ({
  getHistoryFromDb: jest.fn(),
}));

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useFocusEffect).mockImplementation(callback => {
    const React = jest.requireActual<typeof import('react')>('react');
    React.useEffect(callback, [callback]);
  });
  jest.mocked(getHistoryFromDb).mockResolvedValue([]);
});

it('skips reading history until the library needs it and limits the FAB lookup', async () => {
  const { rerender, result } = renderHook(
    ({ enabled }: { enabled: boolean }) => useHistory({ enabled, limit: 1 }),
    { initialProps: { enabled: false } },
  );
  expect(getHistoryFromDb).not.toHaveBeenCalled();

  rerender({ enabled: true });
  await waitFor(() => expect(result.current.isLoading).toBe(false));
  expect(getHistoryFromDb).toHaveBeenCalledTimes(1);
  expect(getHistoryFromDb).toHaveBeenCalledWith(1);
});

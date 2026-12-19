import React from 'react';
import '@components/__tests__/mocks';
import { fireEvent, render, screen } from '@test-utils';
import { ChapterTransition } from '../ChapterTransition';

const mockSave = jest.fn();
let mockPreferences: { infiniteScroll?: boolean; swipeChapterAtEdge?: boolean };
jest.mock('@hooks/persisted', () => ({
  useTheme: () => ({}),
  useChapterGeneralSettings: () => ({
    ...mockPreferences,
    setChapterGeneralSettings: mockSave,
  }),
}));

it('keeps the saved reading mode and makes the three chapter transitions mutually exclusive', () => {
  mockPreferences = { infiniteScroll: true };
  mockSave.mockImplementation(values => {
    mockPreferences = { ...mockPreferences, ...values };
  });
  const view = render(<ChapterTransition />, {
    wrapper: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  });
  const option = (key: string) =>
    screen.getByRole('radio', { name: 'readerScreen.bottomSheet.' + key });
  const choose = (key: string) => {
    fireEvent.press(option(key));
    view.rerender(<ChapterTransition />);
    expect(option(key).props.accessibilityState.checked).toBe(true);
    expect(screen.getAllByRole('radio', { checked: true })).toHaveLength(1);
  };
  expect(option('infiniteScroll').props.accessibilityState.checked).toBe(true);
  choose('chapterSwipe');
  expect(mockPreferences).toEqual({
    infiniteScroll: false,
    swipeChapterAtEdge: true,
  });
  choose('chapterButton');
  expect(mockPreferences).toEqual({
    infiniteScroll: false,
    swipeChapterAtEdge: false,
  });
  choose('infiniteScroll');
  expect(mockPreferences).toEqual({
    infiniteScroll: true,
    swipeChapterAtEdge: false,
  });
});

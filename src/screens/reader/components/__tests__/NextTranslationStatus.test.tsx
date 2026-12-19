import '@components/__tests__/mocks';
import { act, fireEvent, render, screen } from '@test-utils';
import NativeFile from '@modules/native-file';
import type { QueuedBackgroundTask } from '@services/backgroundTasks/contracts';
import {
  saveTranslationToCache,
  clearTranslationCache,
} from '@services/translate/translationCache';
import NextTranslationStatus from '../NextTranslationStatus';

const mockEnqueue = jest.fn().mockResolvedValue(undefined);
let mockOffline = false;
const mockTasks: QueuedBackgroundTask[] = [];
jest.mock('@services/backgroundTasks/backgroundTasks', () => ({
  backgroundTasks: {
    enqueueNextTranslation: (...args: unknown[]) => mockEnqueue(...args),
    getSnapshot: () => mockTasks,
    subscribe: () => () => {},
  },
}));
jest.mock('@hooks/useOffline', () => ({ useOffline: () => mockOffline }));
jest.mock('@hooks/persisted', () => ({
  useTheme: () => ({ primary: '#100', onSurfaceVariant: '#111' }),
  useTranslateSettings: () => ({
    translateTargetLanguage: 'ar',
    translateProvider: 'gtx',
  }),
}));

it('shows the connection state, marks a saved translation during a long task and offers retry after clearing', async () => {
  const novel = { id: 30, name: 'Book', pluginId: 'source' };
  const chapter = { id: 45, name: 'Next', isDownloaded: true };
  mockTasks.push({
    id: 'batch',
    task: {
      name: 'TRANSLATE_NOVEL',
      data: { novelId: 30, novelName: 'Book', chapterIds: [45, 46] },
    },
    state: 'queued',
    meta: {
      name: 'Translate',
      isRunning: false,
      progress: 0,
      progressText: '',
    },
  });
  mockOffline = true;
  let saved = false;
  jest
    .mocked(NativeFile.exists)
    .mockImplementation(async path => saved && path.endsWith('/ar.gtx.html'));
  const html = '<p class="translated-text">مرحبا</p>';
  jest.mocked(NativeFile.readFile).mockResolvedValue(html);
  jest.mocked(NativeFile.moveFile).mockImplementation(async () => {
    saved = true;
  });
  jest.mocked(NativeFile.unlink).mockImplementation(async () => {
    saved = false;
  });
  const status = () => (
    <NextTranslationStatus novel={novel} chapter={chapter} />
  );
  const view = render(status(), {
    wrapper: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  });
  expect(
    await screen.findByText('translation.waitingForConnection'),
  ).toBeTruthy();
  mockOffline = false;
  mockTasks[0].state = 'running';
  view.rerender(status());
  expect(screen.getByText('translation.nextTranslating')).toBeTruthy();
  await act(async () => {
    await saveTranslationToCache(
      {
        pluginId: 'source',
        novelId: 30,
        chapterId: 45,
        language: 'ar',
        provider: 'gtx',
      },
      html,
    );
  });
  expect(await screen.findByText('translation.nextReady')).toBeTruthy();
  mockTasks.length = 0;
  await act(async () => {
    await clearTranslationCache();
  });
  fireEvent.press(await screen.findByText('translation.nextRetry'));
  expect(mockEnqueue).toHaveBeenCalledWith(novel, chapter);
});

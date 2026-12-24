import { act, renderHook, waitFor } from '@testing-library/react-native';
import { useFocusEffect } from '@react-navigation/native';

import type { ChapterInfo } from '@database/types';
import { useNovelTranslationSettings } from '@hooks/persisted/useNovelTranslationSettings';
import { useTranslationSettings } from '@hooks/persisted/useTranslationSettings';
import {
  listSavedTranslations,
  type TranslationOrigin,
} from '@services/translation';
import { useSavedTranslations } from '../useSavedTranslations';

let mockTasks: unknown[] = [];

jest.mock('@hooks/persisted/useBackgroundTasks', () => ({
  useBackgroundTasks: (selector: (tasks: unknown[]) => unknown) =>
    selector(mockTasks),
}));
jest.mock('@hooks/persisted/useNovelTranslationSettings', () => ({
  useNovelTranslationSettings: jest.fn(),
}));
jest.mock('@hooks/persisted/useTranslationSettings', () => ({
  useTranslationSettings: jest.fn(),
}));
jest.mock('@services/translation', () => ({
  listSavedTranslations: jest.fn(),
}));

type Saved = Map<number, TranslationOrigin[]>;

const mockList = jest.mocked(listSavedTranslations);
const novel = { id: 7, pluginId: 'plugin.test' };
const NO_CHAPTERS: ChapterInfo[] = [];
const chapter = (id: number, isDownloaded: boolean) =>
  ({ id, isDownloaded }) as ChapterInfo;

let focus: () => void;
let blur: () => void;

const setSettings = (enabled: boolean, targetLang = 'en') =>
  jest
    .mocked(useTranslationSettings)
    .mockReturnValue({ enabled, targetLang } as ReturnType<
      typeof useTranslationSettings
    >);
const setNovelLang = (targetLang?: string) =>
  jest
    .mocked(useNovelTranslationSettings)
    .mockReturnValue({ targetLang } as ReturnType<
      typeof useNovelTranslationSettings
    >);

const translationTask = (progress: number) => ({
  id: 'translate-1',
  task: { name: 'TRANSLATE_NOVEL', data: { novelId: novel.id } },
  state: 'running',
  meta: { progress },
});

const deferred = () => {
  let resolve!: (value: Saved) => void;
  const promise = new Promise<Saved>(done => {
    resolve = done;
  });
  return { promise, resolve };
};

const settle = () =>
  act(async () => {
    await Promise.resolve();
  });

const renderSaved = () =>
  renderHook(
    ({ chapters }: { chapters: ChapterInfo[] }) =>
      useSavedTranslations(novel, chapters),
    { initialProps: { chapters: NO_CHAPTERS } },
  );

beforeEach(() => {
  jest.clearAllMocks();
  mockTasks = [];
  mockList.mockReset();
  mockList.mockImplementation(async () => new Map([[1, ['offline']]]));
  setSettings(true);
  setNovelLang();
  jest.mocked(useFocusEffect).mockImplementation(effect => {
    const { useEffect } = jest.requireActual<typeof import('react')>('react');
    useEffect(() => {
      let cleanup = effect();
      focus = () => {
        cleanup = effect();
      };
      blur = () => cleanup?.();
      return () => cleanup?.();
    }, [effect]);
  });
});

describe('useSavedTranslations', () => {
  it('never touches the disk while translation is off', async () => {
    setSettings(false);
    const { result, rerender } = renderSaved();
    const first = result.current;

    mockTasks = [translationTask(0.5)];
    rerender({ chapters: [chapter(1, true)] });
    rerender({ chapters: [chapter(1, false)] });
    await act(async () => focus());

    expect(mockList).not.toHaveBeenCalled();
    expect(result.current).toBe(first);
    expect(first.size).toBe(0);
  });

  it("scans once for the novel's own target language", async () => {
    setNovelLang('es');
    const { result } = renderSaved();

    await waitFor(() => expect(result.current.get(1)).toEqual(['offline']));
    expect(mockList).toHaveBeenCalledTimes(1);
    expect(mockList).toHaveBeenCalledWith('plugin.test', 7, 'es');
  });

  it('keeps the same map when a new scan finds no change', async () => {
    const { result } = renderSaved();
    await waitFor(() => expect(result.current.size).toBe(1));
    const first = result.current;

    await act(async () => focus());

    expect(mockList).toHaveBeenCalledTimes(2);
    expect(result.current).toBe(first);
  });

  it('scans again on focus, not while another screen is on top', async () => {
    const { result, rerender } = renderSaved();
    await waitFor(() => expect(result.current.size).toBe(1));

    act(() => blur());
    mockTasks = [translationTask(0.5)];
    rerender({ chapters: NO_CHAPTERS });
    expect(mockList).toHaveBeenCalledTimes(1);

    mockList.mockResolvedValueOnce(new Map([[1, ['offline', 'online']]]));
    await act(async () => focus());

    expect(result.current.get(1)).toEqual(['offline', 'online']);
  });

  it('follows a translation task of the novel until it ends', async () => {
    const { result, rerender } = renderSaved();
    await waitFor(() => expect(result.current.size).toBe(1));

    for (const tasks of [[translationTask(0)], [translationTask(0.5)], []]) {
      mockTasks = tasks;
      rerender({ chapters: NO_CHAPTERS });
      await settle();
    }

    expect(mockList).toHaveBeenCalledTimes(4);
  });

  it('runs one more scan, not one each, for progress made during a scan', async () => {
    const slow = deferred();
    mockList.mockReturnValueOnce(slow.promise);
    const { result, rerender } = renderSaved();

    for (const progress of [0.1, 0.2, 0.3]) {
      mockTasks = [translationTask(progress)];
      rerender({ chapters: NO_CHAPTERS });
    }
    expect(mockList).toHaveBeenCalledTimes(1);

    mockList.mockResolvedValueOnce(new Map([[2, ['online']]]));
    await act(async () => slow.resolve(new Map()));

    expect(mockList).toHaveBeenCalledTimes(2);
    expect([...result.current.keys()]).toEqual([2]);
  });

  it('scans again when a download is deleted, not when one is added', async () => {
    const { result, rerender } = renderSaved();
    await waitFor(() => expect(result.current.size).toBe(1));

    rerender({ chapters: [chapter(1, true), chapter(2, true)] });
    await settle();
    expect(mockList).toHaveBeenCalledTimes(1);

    mockList.mockResolvedValueOnce(new Map());
    rerender({ chapters: [chapter(1, false), chapter(2, true)] });
    await settle();

    expect(mockList).toHaveBeenCalledTimes(2);
    expect(result.current.size).toBe(0);
  });

  it('drops an answer for a language that is no longer the target', async () => {
    const english = deferred();
    mockList.mockReturnValueOnce(english.promise);
    const { result, rerender } = renderSaved();

    mockList.mockResolvedValueOnce(new Map([[2, ['online']]]));
    setSettings(true, 'es');
    rerender({ chapters: NO_CHAPTERS });
    await settle();
    await act(async () => english.resolve(new Map([[1, ['offline']]])));

    expect([...result.current.keys()]).toEqual([2]);
  });

  it('keeps the last marks when a scan fails', async () => {
    const { result } = renderSaved();
    await waitFor(() => expect(result.current.size).toBe(1));

    mockList.mockRejectedValueOnce(new Error('EIO'));
    await act(async () => focus());

    expect(result.current.size).toBe(1);
  });
});

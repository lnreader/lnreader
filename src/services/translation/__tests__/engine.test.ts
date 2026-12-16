import { makeBatches, splitLongText, translateTexts } from '../engine';
import {
  TranslationError,
  type TranslateRequest,
  type TranslationProvider,
} from '../types';

const baseOptions = {
  source: 'auto',
  target: 'fa',
  batchSize: 10,
  requestDelayMs: 0,
  timeoutMs: 1000,
  retryCount: 2,
};

const prefix = async ({ texts }: TranslateRequest) =>
  texts.map(text => `fa:${text}`);

const makeProvider = (
  translate: (request: TranslateRequest) => Promise<string[]>,
): TranslationProvider => ({
  id: 'googleEnhanced',
  maxBatchItems: 10,
  maxBatchChars: 1000,
  translate,
});

describe('translateTexts', () => {
  it('translates identical texts once and keeps the order', async () => {
    const translate = jest.fn(prefix);
    const result = await translateTexts(['a', 'b', 'a'], {
      ...baseOptions,
      providers: [makeProvider(translate)],
    });

    expect(result).toEqual(['fa:a', 'fa:b', 'fa:a']);
    expect(translate).toHaveBeenCalledTimes(1);
    expect(translate.mock.calls[0][0].texts).toEqual(['a', 'b']);
  });

  it('falls back to the next provider when one fails', async () => {
    const failing = jest.fn(async () => {
      throw new TranslationError('client', 'blocked', 403);
    });
    const working = jest.fn(prefix);

    const result = await translateTexts(['a', 'b'], {
      ...baseOptions,
      providers: [makeProvider(failing), makeProvider(working)],
    });

    expect(result).toEqual(['fa:a', 'fa:b']);
    expect(failing).toHaveBeenCalledTimes(1);
    expect(working).toHaveBeenCalledTimes(1);
  });

  it('splits a batch when the provider loses items', async () => {
    const translate = jest.fn(async (request: TranslateRequest) =>
      request.texts.length > 2
        ? (await prefix(request)).slice(1)
        : prefix(request),
    );

    const result = await translateTexts(['a', 'b', 'c', 'd'], {
      ...baseOptions,
      providers: [makeProvider(translate)],
    });

    expect(result).toEqual(['fa:a', 'fa:b', 'fa:c', 'fa:d']);
    expect(translate).toHaveBeenCalledTimes(3);
  });

  it('retries temporary errors', async () => {
    const translate = jest
      .fn<Promise<string[]>, [TranslateRequest]>()
      .mockRejectedValueOnce(new TranslationError('server', 'busy', 503))
      .mockImplementation(prefix);

    const result = await translateTexts(['a'], {
      ...baseOptions,
      providers: [makeProvider(translate)],
    });

    expect(result).toEqual(['fa:a']);
    expect(translate).toHaveBeenCalledTimes(2);
  });

  it('does not retry client errors', async () => {
    const translate = jest.fn(async () => {
      throw new TranslationError('client', 'bad request', 400);
    });

    await expect(
      translateTexts(['a'], {
        ...baseOptions,
        providers: [makeProvider(translate)],
      }),
    ).rejects.toMatchObject({ kind: 'client' });
    expect(translate).toHaveBeenCalledTimes(1);
  });

  it('stops when the signal is aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const translate = jest.fn(prefix);

    await expect(
      translateTexts(['a'], {
        ...baseOptions,
        providers: [makeProvider(translate)],
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ kind: 'aborted' });
    expect(translate).not.toHaveBeenCalled();
  });

  it('reports progress', async () => {
    const onProgress = jest.fn();
    await translateTexts(['a', 'b'], {
      ...baseOptions,
      providers: [makeProvider(prefix)],
      onProgress,
    });

    expect(onProgress).toHaveBeenNthCalledWith(1, 0, 2);
    expect(onProgress).toHaveBeenLastCalledWith(2, 2);
  });
});

describe('makeBatches', () => {
  it('respects the item limit', () => {
    const batches = makeBatches(['a', 'b', 'c', 'd', 'e'], 2, 1000);
    expect(batches.map(batch => batch.length)).toEqual([2, 2, 1]);
  });
});

describe('splitLongText', () => {
  it('keeps short text whole', () => {
    expect(splitLongText('Short.', 100)).toEqual(['Short.']);
  });

  it('splits long text on sentence boundaries', () => {
    expect(splitLongText('One. Two. Three.', 8)).toEqual([
      'One.',
      'Two.',
      'Three.',
    ]);
  });
});

import {
  googleEnhancedProvider,
  googleSimpleProvider,
  joinWithMarkers,
  parseGoogleResponse,
  splitByMarkers,
} from '../providers/google';

const request = (texts: string[]) => ({
  texts,
  source: 'auto',
  target: 'fa',
  timeoutMs: 1000,
});

const originalFetch = globalThis.fetch;

const mockFetch = (body: unknown, ok = true, status = 200) => {
  const fetchMock = jest.fn().mockResolvedValue({
    ok,
    status,
    json: async () => body,
  });
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
};

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('parseGoogleResponse', () => {
  it('joins the translated chunks', () => {
    const data = [
      [
        ['سلام ', 'hello '],
        ['دنیا', 'world'],
      ],
      null,
      'en',
    ];
    expect(parseGoogleResponse(data)).toBe('سلام دنیا');
  });

  it('rejects unexpected responses', () => {
    expect(() => parseGoogleResponse({ error: true })).toThrow();
  });
});

describe('markers', () => {
  it('round trips through Persian digits', () => {
    expect(joinWithMarkers(['a', 'b'])).toBe('a\n[[#1]]\nb');
    expect(splitByMarkers('الف\n[[#۱]]\nب', 2)).toEqual(['الف', 'ب']);
  });

  it('reports a count mismatch when a marker is lost', () => {
    expect(() => splitByMarkers('الف ب', 2)).toThrow(
      expect.objectContaining({ kind: 'countMismatch' }),
    );
  });
});

describe('googleSimpleProvider', () => {
  it('sends one text and returns its translation', async () => {
    const fetchMock = mockFetch([[['سلام', 'hello']], null, 'en']);

    await expect(
      googleSimpleProvider.translate(request(['hello'])),
    ).resolves.toEqual(['سلام']);
    expect(fetchMock.mock.calls[0][1].body).toBe('q=hello');
  });

  it('reports rate limiting as a retryable error', async () => {
    mockFetch(null, false, 429);

    await expect(
      googleSimpleProvider.translate(request(['hello'])),
    ).rejects.toMatchObject({ kind: 'rateLimited', retryable: true });
  });
});

describe('googleEnhancedProvider', () => {
  it('translates several texts in one request', async () => {
    const fetchMock = mockFetch([
      [['الف\n[[#۱]]\nب', 'a\n[[#1]]\nb']],
      null,
      'en',
    ]);

    await expect(
      googleEnhancedProvider.translate(request(['a', 'b'])),
    ).resolves.toEqual(['الف', 'ب']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

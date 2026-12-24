import { translationProblem } from '../readiness';
import { hasApiKey } from '../secureStorage';
import type { TranslationConfig } from '../types';

jest.mock('../secureStorage', () => ({ hasApiKey: jest.fn() }));

const gemini = {
  provider: 'gemini',
  model: 'm',
  systemPrompt: '',
  userPromptTemplate: '{TEXT}',
} as TranslationConfig;

beforeEach(() => jest.clearAllMocks());

describe('translationProblem', () => {
  it('says when the provider still needs its key', async () => {
    jest.mocked(hasApiKey).mockResolvedValue(false);
    expect(await translationProblem(gemini)).toMatch(/API key/);

    jest.mocked(hasApiKey).mockResolvedValue(true);
    expect(await translationProblem(gemini)).toBeUndefined();
  });

  it('does not ask for a key the provider does not need', async () => {
    expect(
      await translationProblem({
        provider: 'libretranslate',
        endpoint: 'https://example.test',
        requiresApiKey: false,
      }),
    ).toBeUndefined();
    expect(hasApiKey).not.toHaveBeenCalled();
  });
});

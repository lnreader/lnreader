export type TranslationProviderId =
  | 'googleEnhanced'
  | 'googleSimple'
  | 'libreTranslate'
  | 'openAiCompatible';

export type TranslationViewMode = 'translated' | 'bilingual' | 'original';

export type TranslationErrorKind =
  | 'network'
  | 'rateLimited'
  | 'server'
  | 'client'
  | 'invalidResponse'
  | 'countMismatch'
  | 'aborted';

export class TranslationError extends Error {
  readonly kind: TranslationErrorKind;
  readonly status?: number;

  constructor(kind: TranslationErrorKind, message: string, status?: number) {
    super(message);
    Object.setPrototypeOf(this, TranslationError.prototype);
    this.name = 'TranslationError';
    this.kind = kind;
    this.status = status;
  }

  get retryable(): boolean {
    return (
      this.kind === 'network' ||
      this.kind === 'rateLimited' ||
      this.kind === 'server' ||
      this.kind === 'invalidResponse'
    );
  }
}

export interface TranslateRequest {
  texts: string[];
  source: string;
  target: string;
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface TranslationProvider {
  readonly id: TranslationProviderId;
  readonly maxBatchItems: number;
  readonly maxBatchChars: number;
  translate(request: TranslateRequest): Promise<string[]>;
}

export interface TranslationSettings {
  provider: TranslationProviderId;
  sourceLanguage: string;
  targetLanguage: string;
  batchSize: number;
  requestDelayMs: number;
  timeoutMs: number;
  retryCount: number;
  autoTranslate: boolean;
  libreTranslateUrl: string;
  libreTranslateApiKey: string;
  openAiBaseUrl: string;
  openAiApiKey: string;
  openAiModel: string;
}

export const DEFAULT_TRANSLATION_SETTINGS: TranslationSettings = {
  provider: 'googleEnhanced',
  sourceLanguage: 'auto',
  targetLanguage: 'fa',
  batchSize: 20,
  requestDelayMs: 400,
  timeoutMs: 20000,
  retryCount: 3,
  autoTranslate: false,
  libreTranslateUrl: '',
  libreTranslateApiKey: '',
  openAiBaseUrl: 'https://api.openai.com/v1',
  openAiApiKey: '',
  openAiModel: 'gpt-4o-mini',
};

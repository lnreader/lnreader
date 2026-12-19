import {
  getProviderApiKey,
  type TranslateSettings,
} from '@hooks/persisted/useTranslateSettings';
import { getString } from '@i18n/translations';
import { throwIfOffline } from '@services/backgroundTasks/connectivity';
import { GtxCooldownError } from './providers/gtxQueue';
import { backgroundDelay as sleep } from '@utils/backgroundDelay';
import { translateHtml, type TranslateProviderConfig } from '@utils/translate';
import {
  saveTranslationToCache,
  type TranslationKey,
} from './translationCache';

// Paid providers retain their shared four-chapter limit. GTX is paced per HTTP
// request, including reader requests, so it never takes one of these slots.
let active = 0;
const waiting: (() => void)[] = [];

async function acquirePaidSlot() {
  if (active < 4) active++;
  else await new Promise<void>(resolve => waiting.push(resolve));
  return () => {
    const next = waiting.shift();
    if (next) next();
    else active--;
  };
}

export async function translateForStorage(
  key: TranslationKey,
  html: string,
  settings: TranslateSettings,
  signal: AbortSignal | undefined,
  onStatus: (message: string) => void,
) {
  const { language: target, provider: providerId } = key;
  let lastProgress = Date.now();
  let inCooldown = false;
  const config: TranslateProviderConfig = {
    providerId,
    apiKey: getProviderApiKey(providerId),
    extra: {},
    signal,
    // Successful batches count as progress even if one large chapter takes
    // longer than the worker stall timeout. Avoid a notification per request.
    onChunkComplete: () => {
      if (!inCooldown && Date.now() - lastProgress < 120_000) return;
      inCooldown = false;
      lastProgress = Date.now();
      onStatus(getString('notifications.TRANSLATE_NOVEL'));
    },
    onCooldown: retryAt => {
      inCooldown = true;
      onStatus(
        getString('translation.googleWaiting', {
          time: new Date(retryAt).toLocaleString(),
        }),
      );
    },
  };
  if (providerId === 'deepl') {
    config.extra = { plan: settings.deeplPlan ?? 'free' };
  }
  if (providerId === 'microsoft' && settings.microsoftRegion) {
    config.extra = { region: settings.microsoftRegion };
  }

  // A new chapter-level retry would restart successful batches and multiply
  // requests while Google is restricting traffic.
  const release = providerId === 'gtx' ? undefined : await acquirePaidSlot();
  try {
    for (let attempt = 1; ; attempt++) {
      if (signal?.aborted) throw new Error('Translation cancelled');
      let result: string;
      try {
        result = await translateHtml(html, target, config);
      } catch (error) {
        if (!signal?.aborted && !(error instanceof GtxCooldownError)) {
          await throwIfOffline();
        }
        if (providerId === 'gtx' || attempt >= 3 || signal?.aborted) {
          throw error;
        }
        await sleep(1000 * attempt, signal);
        continue;
      }
      if (signal?.aborted) throw new Error('Translation cancelled');
      await saveTranslationToCache(key, result);
      return;
    }
  } finally {
    release?.();
  }
}

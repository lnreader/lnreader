import type { TranslateSettings } from '@hooks/persisted/useTranslateSettings';
import type { TranslateProviderConfig } from '@utils/translate';
import type { ProviderId } from './types';
import { getProviderApiKey } from './providerKeys';

export async function getProviderConfig(
  providerId: ProviderId,
  {
    deeplPlan,
    microsoftRegion,
  }: Pick<TranslateSettings, 'deeplPlan' | 'microsoftRegion'>,
  signal?: AbortSignal,
): Promise<TranslateProviderConfig> {
  const extra: Record<string, string> = {};
  if (providerId === 'deepl') extra.plan = deeplPlan ?? 'free';
  if (providerId === 'microsoft' && microsoftRegion) {
    extra.region = microsoftRegion;
  }
  return {
    providerId,
    apiKey: providerId === 'gtx' ? '' : await getProviderApiKey(providerId),
    extra,
    signal,
  };
}

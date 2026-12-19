import * as SecureStore from 'expo-secure-store';
import { createMMKV } from 'react-native-mmkv';
import { getProviderApiKey, setProviderApiKey } from '../providerKeys';
import { getProviderConfig } from '../providerConfig';

const mockOld = new Map<string, string>();
const stored = new Map<string, string>();
const key = 'TRANSLATE_API_KEY_deepl';

jest.mock('@utils/mmkv/mmkv', () => ({
  MMKVStorage: { getString: () => 'legacy' },
}));
jest.mock('react-native-mmkv', () => ({
  createMMKV: jest.fn(() => ({
    getString: (name: string) => mockOld.get(name),
    remove: (name: string) => mockOld.delete(name),
  })),
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockOld.clear();
  stored.clear();
  jest
    .mocked(SecureStore.getItemAsync)
    .mockImplementation(async name => stored.get(name) ?? null);
  jest
    .mocked(SecureStore.setItemAsync)
    .mockImplementation(async (name, value) => {
      stored.set(name, value);
    });
  jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async name => {
    stored.delete(name);
  });
});

it('keeps Google Free independent of both key stores', async () => {
  const config = await getProviderConfig('gtx', {
    deeplPlan: 'pro',
    microsoftRegion: 'westus',
  });
  expect(config).toMatchObject({ providerId: 'gtx', apiKey: '', extra: {} });
  expect(await getProviderApiKey('gtx')).toBe('');
  await setProviderApiKey('gtx', 'ignored');
  expect(createMMKV).not.toHaveBeenCalled();
  expect(SecureStore.getItemAsync).not.toHaveBeenCalled();
  expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
});

it('migrates only the requested provider and keeps the same provider options', async () => {
  mockOld.set(key, 'original');
  mockOld.set('TRANSLATE_API_KEY_google', 'other');
  const settings = { deeplPlan: 'pro' as const, microsoftRegion: 'westus' };
  expect(await getProviderConfig('deepl', settings)).toMatchObject({
    apiKey: 'original',
    extra: { plan: 'pro' },
  });
  expect(mockOld.has(key)).toBe(false);
  expect(mockOld.size).toBe(1);
  expect(stored.get(key)).toBe('original');
  expect(await getProviderApiKey('deepl')).toBe('original');
  expect(SecureStore.setItemAsync).toHaveBeenCalledTimes(1);
  expect((await getProviderConfig('microsoft', settings)).extra).toEqual({
    region: 'westus',
  });
});

it('keeps the old key on failed migration and allows retry', async () => {
  mockOld.set(key, 'original');
  jest
    .mocked(SecureStore.setItemAsync)
    .mockRejectedValueOnce(new Error('locked'));
  await expect(getProviderApiKey('deepl')).rejects.toThrow('locked');
  expect(mockOld.get(key)).toBe('original');
  expect(await getProviderApiKey('deepl')).toBe('original');
});

it('serializes migration with replacement and never restores a cleared key', async () => {
  mockOld.set(key, 'original');
  await Promise.all([
    getProviderApiKey('deepl'),
    setProviderApiKey('deepl', ' new '),
  ]);
  expect(await getProviderApiKey('deepl')).toBe('new');
  mockOld.set(key, 'stale');
  expect(await getProviderApiKey('deepl')).toBe('new');
  await setProviderApiKey('deepl', ' ');
  expect(stored.has(key)).toBe(false);
  expect(await getProviderApiKey('deepl')).toBe('');
});

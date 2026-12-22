import { createMMKV, type MMKV } from 'react-native-mmkv';

import { MMKVStorage, setMMKVValuesQuietly } from '../mmkv';

// The library's own mock ignores importAllFrom.
jest.mock('react-native-mmkv', () => {
  const actual = jest.requireActual('react-native-mmkv');
  return {
    ...actual,
    createMMKV: jest.fn(config => {
      const store: MMKV = actual.createMMKV(config);
      store.importAllFrom = other => {
        const keys = other.getAllKeys();
        for (const key of keys) {
          store.set(
            key,
            (other.getString(key) ??
              other.getNumber(key) ??
              other.getBoolean(key))!,
          );
        }
        return keys.length;
      };
      return store;
    }),
  };
});

const temporaryStore = () =>
  jest.mocked(createMMKV).mock.results[1].value as MMKV;

describe('setMMKVValuesQuietly', () => {
  beforeEach(() => {
    MMKVStorage.clearAll();
    temporaryStore().clearAll();
  });

  it('adds the values to the main store and empties the temporary one', () => {
    MMKVStorage.set('kept', 'before');

    setMMKVValuesQuietly({ flag: true, text: 'value', count: 3 });

    expect(MMKVStorage.getString('kept')).toBe('before');
    expect(MMKVStorage.getBoolean('flag')).toBe(true);
    expect(MMKVStorage.getString('text')).toBe('value');
    expect(MMKVStorage.getNumber('count')).toBe(3);
    expect(temporaryStore().getAllKeys()).toEqual([]);
  });

  it('leaves out values from an import that was interrupted', () => {
    temporaryStore().set('stale', true);

    setMMKVValuesQuietly({ flag: true });

    expect(MMKVStorage.getAllKeys()).toEqual(['flag']);
  });

  it('empties the temporary store when the import fails', () => {
    jest.spyOn(MMKVStorage, 'importAllFrom').mockImplementationOnce(() => {
      throw new Error('disk full');
    });

    expect(() => setMMKVValuesQuietly({ flag: true })).toThrow('disk full');

    expect(temporaryStore().getAllKeys()).toEqual([]);
  });
});

import * as SecureStore from 'expo-secure-store';
import { MMKVStorage, getMMKVObject, setMMKVObject } from '@utils/mmkv/mmkv';
import {
  WEBDAV_BACKUP_CONFIG,
  clearWebDavConfig,
  getWebDavConfig,
  saveWebDavConfig,
} from '../useWebDavBackup';
import {
  S3_BACKUP_CONFIG,
  clearS3Config,
  getS3Config,
  saveS3Config,
} from '../useS3Backup';

jest.mock('@utils/mmkv/mmkv', () => {
  const store = new Map<string, string>();
  return {
    MMKVStorage: {
      remove: jest.fn((key: string) => {
        store.delete(key);
      }),
      __store: store,
    },
    getMMKVObject: jest.fn((key: string) => {
      const raw = store.get(key);
      return raw ? JSON.parse(raw) : undefined;
    }),
    setMMKVObject: jest.fn((key: string, value: unknown) => {
      store.set(key, JSON.stringify(value));
    }),
  };
});

describe('versioned remote backup config secrets', () => {
  const secretStore = new Map<string, string>();
  const mmkvStore: Map<string, string> = (MMKVStorage as any).__store;

  beforeEach(() => {
    jest.clearAllMocks();
    secretStore.clear();
    mmkvStore.clear();
    jest
      .mocked(SecureStore.getItemAsync)
      .mockImplementation(async key => secretStore.get(key) ?? null);
    jest
      .mocked(SecureStore.setItemAsync)
      .mockImplementation(async (key, value) => {
        secretStore.set(key, value);
      });
    jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async key => {
      secretStore.delete(key);
    });
  });

  describe('WebDAV config', () => {
    it('writes the versioned password before publishing MMKV and deletes the previous secret after', async () => {
      const events: string[] = [];
      jest
        .mocked(SecureStore.setItemAsync)
        .mockImplementation(async (key, value) => {
          events.push(`setSecret:${key}`);
          secretStore.set(key, value);
        });
      jest.mocked(setMMKVObject).mockImplementation((key, value) => {
        events.push(
          `setMMKV:${(value as { configVersion: number }).configVersion}`,
        );
        mmkvStore.set(key, JSON.stringify(value));
      });
      jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async key => {
        events.push(`deleteSecret:${key}`);
        secretStore.delete(key);
      });

      await saveWebDavConfig({
        url: 'https://old.example/dav',
        remotePath: '/LNReader',
        username: 'alice',
        password: 'old-password',
      });
      const v1 = getMMKVObject<{ configVersion: number }>(
        WEBDAV_BACKUP_CONFIG,
      )!.configVersion;

      events.length = 0;
      await saveWebDavConfig({
        url: 'https://new.example/dav',
        remotePath: '/LNReader',
        username: 'bob',
        password: 'new-password',
      });
      const v2 = getMMKVObject<{ configVersion: number }>(
        WEBDAV_BACKUP_CONFIG,
      )!.configVersion;

      expect(v2).toBeGreaterThan(v1);
      expect(events).toEqual([
        `setSecret:lnreader_webdav_password_${v2}`,
        `setMMKV:${v2}`,
        `deleteSecret:lnreader_webdav_password_${v1}`,
      ]);
      expect(secretStore.has(`lnreader_webdav_password_${v1}`)).toBe(false);
      expect(secretStore.get(`lnreader_webdav_password_${v2}`)).toBe(
        'new-password',
      );
    });

    it('never pairs an old WebDAV URL with a new password during a concurrent save', async () => {
      await saveWebDavConfig({
        url: 'https://old.example/dav',
        remotePath: '/LNReader',
        username: 'alice',
        password: 'old-password',
      });
      const v1 = getMMKVObject<{ configVersion: number }>(
        WEBDAV_BACKUP_CONFIG,
      )!.configVersion;

      // Pause saveWebDavConfig right after the new versioned password is written,
      // before setMMKVObject publishes the new config.
      let releaseSave!: () => void;
      const saveSecretWritten = new Promise<void>(resolve => {
        jest
          .mocked(SecureStore.setItemAsync)
          .mockImplementationOnce(async (key, value) => {
            secretStore.set(key, value);
            resolve();
            await new Promise<void>(r => {
              releaseSave = r;
            });
          });
      });

      const pendingSave = saveWebDavConfig({
        url: 'https://new.example/dav',
        remotePath: '/LNReader',
        username: 'bob',
        password: 'new-password',
      });
      await saveSecretWritten;

      // Worker reads while MMKV still points to v1 and v2's secret is already stored.
      const resolved = await getWebDavConfig();
      expect(resolved).toEqual({
        url: 'https://old.example/dav',
        remotePath: '/LNReader',
        username: 'alice',
        password: 'old-password',
        configVersion: v1,
      });

      releaseSave();
      await pendingSave;
    });

    it('re-reads config when MMKV changes while awaiting the WebDAV password', async () => {
      await saveWebDavConfig({
        url: 'https://old.example/dav',
        remotePath: '/LNReader',
        username: 'alice',
        password: 'old-password',
      });

      let triggerSaveDuringRead = true;
      jest.mocked(SecureStore.getItemAsync).mockImplementation(async key => {
        const val = secretStore.get(key) ?? null;
        if (triggerSaveDuringRead) {
          triggerSaveDuringRead = false;
          await saveWebDavConfig({
            url: 'https://new.example/dav',
            remotePath: '/LNReader',
            username: 'bob',
            password: 'new-password',
          });
        }
        return val;
      });

      const resolved = await getWebDavConfig();
      expect(resolved?.url).toBe('https://new.example/dav');
      expect(resolved?.password).toBe('new-password');
    });

    it('removes MMKV before deleting the versioned password on clear', async () => {
      await saveWebDavConfig({
        url: 'https://old.example/dav',
        remotePath: '/LNReader',
        username: 'alice',
        password: 'old-password',
      });
      const v1 = getMMKVObject<{ configVersion: number }>(
        WEBDAV_BACKUP_CONFIG,
      )!.configVersion;

      const events: string[] = [];
      jest.mocked(MMKVStorage.remove).mockImplementation(key => {
        events.push(`removeMMKV:${key}`);
        return mmkvStore.delete(key);
      });
      jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async key => {
        events.push(`deleteSecret:${key}`);
        secretStore.delete(key);
      });

      await clearWebDavConfig();

      expect(events).toEqual([
        `removeMMKV:${WEBDAV_BACKUP_CONFIG}`,
        `deleteSecret:lnreader_webdav_password_${v1}`,
      ]);
    });
  });

  describe('S3 config', () => {
    it('never pairs an old S3 endpoint with a new secret during a concurrent save and cleans up old secret', async () => {
      await saveS3Config({
        endpoint: 'https://old-s3.example',
        region: 'auto',
        bucket: 'old-bucket',
        prefix: 'LNReader/',
        accessKeyId: 'OLDKEY',
        secretAccessKey: 'old-secret',
        forcePathStyle: true,
      });
      const v1 = getMMKVObject<{ configVersion: number }>(
        S3_BACKUP_CONFIG,
      )!.configVersion;

      let releaseSave!: () => void;
      const saveSecretWritten = new Promise<void>(resolve => {
        jest
          .mocked(SecureStore.setItemAsync)
          .mockImplementationOnce(async (key, value) => {
            secretStore.set(key, value);
            resolve();
            await new Promise<void>(r => {
              releaseSave = r;
            });
          });
      });

      const pendingSave = saveS3Config({
        endpoint: 'https://new-s3.example',
        region: 'auto',
        bucket: 'new-bucket',
        prefix: 'LNReader/',
        accessKeyId: 'NEWKEY',
        secretAccessKey: 'new-secret',
        forcePathStyle: true,
      });
      await saveSecretWritten;

      const resolved = await getS3Config();
      expect(resolved).toEqual(
        expect.objectContaining({
          endpoint: 'https://old-s3.example',
          accessKeyId: 'OLDKEY',
          secretAccessKey: 'old-secret',
          configVersion: v1,
        }),
      );

      releaseSave();
      await pendingSave;

      const v2 = getMMKVObject<{ configVersion: number }>(
        S3_BACKUP_CONFIG,
      )!.configVersion;
      expect(secretStore.has(`lnreader_s3_secret_key_${v1}`)).toBe(false);
      expect(secretStore.get(`lnreader_s3_secret_key_${v2}`)).toBe(
        'new-secret',
      );
    });

    it('removes MMKV before deleting the versioned S3 secret on clear', async () => {
      await saveS3Config({
        endpoint: 'https://old-s3.example',
        region: 'auto',
        bucket: 'old-bucket',
        prefix: 'LNReader/',
        accessKeyId: 'OLDKEY',
        secretAccessKey: 'old-secret',
        forcePathStyle: true,
      });
      const v1 = getMMKVObject<{ configVersion: number }>(
        S3_BACKUP_CONFIG,
      )!.configVersion;

      const events: string[] = [];
      jest.mocked(MMKVStorage.remove).mockImplementation(key => {
        events.push(`removeMMKV:${key}`);
        return mmkvStore.delete(key);
      });
      jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async key => {
        events.push(`deleteSecret:${key}`);
        secretStore.delete(key);
      });

      await clearS3Config();

      expect(events).toEqual([
        `removeMMKV:${S3_BACKUP_CONFIG}`,
        `deleteSecret:lnreader_s3_secret_key_${v1}`,
      ]);
    });
  });
});

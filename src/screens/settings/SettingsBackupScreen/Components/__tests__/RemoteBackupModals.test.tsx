import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import * as webDavApi from '@api/webdav';
import * as s3Api from '@api/s3';
import {
  getWebDavConfig,
  useWebDavBackup,
} from '@hooks/persisted/useWebDavBackup';
import { getS3Config, useS3Backup } from '@hooks/persisted/useS3Backup';
import { backgroundTasks } from '@services/backgroundTasks';
import { defaultTheme } from '@theme/md3/defaultTheme';
import type { ThemeColors } from '@theme/types';
import WebDavModal from '../WebDavModal';
import S3Modal from '../S3Modal';

const testTheme = { ...defaultTheme.dark, id: 1 } as ThemeColors;

jest.mock('@hooks/persisted', () => {
  const { defaultTheme: mockTheme } = jest.requireActual(
    '@theme/md3/defaultTheme',
  );
  return {
    useTheme: () => mockTheme.dark,
    useAppSettings: () => ({
      dateFormat: 'default',
      relativeTimestamps: false,
      reduceAppAnimations: true,
    }),
  };
});

jest.mock('@api/webdav', () => ({
  DEFAULT_WEBDAV_REMOTE_PATH: '/LNReader',
  testConnection: jest.fn(),
  listBackups: jest.fn(),
  deleteBackup: jest.fn(),
}));

jest.mock('@api/s3', () => ({
  DEFAULT_S3_PREFIX: 'LNReader/',
  DEFAULT_S3_REGION: 'us-east-1',
  testConnection: jest.fn(),
  listBackups: jest.fn(),
  deleteBackup: jest.fn(),
}));

jest.mock('@hooks/persisted/useWebDavBackup', () => ({
  useWebDavBackup: jest.fn(),
  getWebDavConfig: jest.fn(),
}));

jest.mock('@hooks/persisted/useS3Backup', () => ({
  useS3Backup: jest.fn(),
  getS3Config: jest.fn(),
}));

jest.mock('@services/backgroundTasks', () => ({
  backgroundTasks: {
    enqueue: jest.fn(),
  },
}));

jest.mock('@utils/showToast', () => ({
  showToast: jest.fn(),
}));

describe('WebDavModal', () => {
  const closeModal = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('opens directly to actions with zero network calls when already configured', () => {
    jest.mocked(useWebDavBackup).mockReturnValue({
      config: {
        url: 'https://cloud.example.com/dav',
        remotePath: '/LNReader',
        username: 'alice',
      },
      isConfigured: true,
      loadPassword: jest.fn().mockResolvedValue('secret'),
      saveConfig: jest.fn(),
      clearConfig: jest.fn(),
    });

    render(<WebDavModal visible theme={testTheme} closeModal={closeModal} />);

    expect(screen.getByText('Backup')).toBeTruthy();
    expect(screen.getByText('Restore')).toBeTruthy();
    expect(webDavApi.testConnection).not.toHaveBeenCalled();
    expect(webDavApi.listBackups).not.toHaveBeenCalled();
  });

  it('tests once on Connect and saves config before showing actions', async () => {
    const saveConfig = jest.fn().mockResolvedValue(undefined);
    jest.mocked(webDavApi.testConnection).mockResolvedValue(undefined);
    jest.mocked(useWebDavBackup).mockReturnValue({
      config: undefined,
      isConfigured: false,
      loadPassword: jest.fn().mockResolvedValue(''),
      saveConfig,
      clearConfig: jest.fn(),
    });

    render(<WebDavModal visible theme={testTheme} closeModal={closeModal} />);

    fireEvent.changeText(
      screen.getByPlaceholderText(
        'https://cloud.example.com/remote.php/dav/files/user',
      ),
      'https://dav.example.com',
    );
    fireEvent.press(screen.getByText('Connect'));

    await waitFor(() => {
      expect(webDavApi.testConnection).toHaveBeenCalledTimes(1);
      expect(saveConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'https://dav.example.com',
          remotePath: '/LNReader',
        }),
      );
      expect(screen.getByText('Restore')).toBeTruthy();
    });
  });

  it('enqueues WEBDAV_BACKUP without credentials in task payload', () => {
    jest.mocked(useWebDavBackup).mockReturnValue({
      config: {
        url: 'https://cloud.example.com/dav',
        remotePath: '/LNReader',
        username: 'alice',
      },
      isConfigured: true,
      loadPassword: jest.fn().mockResolvedValue('secret'),
      saveConfig: jest.fn(),
      clearConfig: jest.fn(),
    });

    render(<WebDavModal visible theme={testTheme} closeModal={closeModal} />);

    fireEvent.press(screen.getByText('Backup'));
    const input = screen.getByPlaceholderText('Backup name');
    fireEvent.changeText(input, 'my-cloud-backup');
    fireEvent.press(screen.getByText('Backup'));

    expect(closeModal).toHaveBeenCalled();
    expect(backgroundTasks.enqueue).toHaveBeenCalledWith({
      name: 'WEBDAV_BACKUP',
      data: {
        backupName: 'my-cloud-backup',
        options: {
          library: true,
          settings: true,
          plugins: true,
          downloadedFiles: true,
        },
      },
    });
  });

  it('loads backups on demand and enqueues WEBDAV_RESTORE on tap', async () => {
    const fullConfig = {
      url: 'https://cloud.example.com/dav',
      remotePath: '/LNReader',
      username: 'alice',
      password: 'secret',
    };
    jest.mocked(useWebDavBackup).mockReturnValue({
      config: fullConfig,
      isConfigured: true,
      loadPassword: jest.fn().mockResolvedValue('secret'),
      saveConfig: jest.fn(),
      clearConfig: jest.fn(),
    });
    jest.mocked(getWebDavConfig).mockResolvedValue(fullConfig);
    jest.mocked(webDavApi.listBackups).mockResolvedValue([
      {
        name: 'backup_one.zip',
        remotePath: '/LNReader/backup_one.zip',
        lastModified: '2026-12-07T10:00:00Z',
        size: 1024 * 1024 * 5,
      },
    ]);

    render(<WebDavModal visible theme={testTheme} closeModal={closeModal} />);

    fireEvent.press(screen.getByText('Restore'));

    await waitFor(() => {
      expect(screen.getByText('backup_one')).toBeTruthy();
    });

    fireEvent.press(screen.getByText('backup_one'));
    expect(backgroundTasks.enqueue).toHaveBeenCalledWith({
      name: 'WEBDAV_RESTORE',
      data: { remotePath: '/LNReader/backup_one.zip' },
    });
  });
});

describe('S3Modal', () => {
  const closeModal = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('opens directly to actions with zero network calls when already configured', () => {
    jest.mocked(useS3Backup).mockReturnValue({
      config: {
        endpoint: 'https://r2.example.com',
        region: 'auto',
        bucket: 'my-bucket',
        prefix: 'LNReader/',
        accessKeyId: 'key',
        forcePathStyle: true,
      },
      isConfigured: true,
      loadSecretAccessKey: jest.fn().mockResolvedValue('secret'),
      saveConfig: jest.fn(),
      clearConfig: jest.fn(),
    });

    render(<S3Modal visible theme={testTheme} closeModal={closeModal} />);

    expect(screen.getByText('Backup')).toBeTruthy();
    expect(screen.getByText('Restore')).toBeTruthy();
    expect(s3Api.testConnection).not.toHaveBeenCalled();
    expect(s3Api.listBackups).not.toHaveBeenCalled();
  });

  it('enqueues S3_RESTORE without credentials when a backup is selected', async () => {
    const fullConfig = {
      endpoint: 'https://r2.example.com',
      region: 'auto',
      bucket: 'my-bucket',
      prefix: 'LNReader/',
      accessKeyId: 'key',
      secretAccessKey: 'secret',
      forcePathStyle: true,
    };
    jest.mocked(useS3Backup).mockReturnValue({
      config: fullConfig,
      isConfigured: true,
      loadSecretAccessKey: jest.fn().mockResolvedValue('secret'),
      saveConfig: jest.fn(),
      clearConfig: jest.fn(),
    });
    jest.mocked(getS3Config).mockResolvedValue(fullConfig);
    jest.mocked(s3Api.listBackups).mockResolvedValue([
      {
        name: 's3_snapshot.zip',
        key: 'LNReader/s3_snapshot.zip',
        lastModified: '2026-12-07T10:00:00Z',
        size: 2048,
      },
    ]);

    render(<S3Modal visible theme={testTheme} closeModal={closeModal} />);

    fireEvent.press(screen.getByText('Restore'));

    await waitFor(() => {
      expect(screen.getByText('s3_snapshot')).toBeTruthy();
    });

    fireEvent.press(screen.getByText('s3_snapshot'));
    expect(backgroundTasks.enqueue).toHaveBeenCalledWith({
      name: 'S3_RESTORE',
      data: { objectKey: 'LNReader/s3_snapshot.zip' },
    });
  });

  it('falls back to Configure when MMKV config exists but SecureStore secret is missing', async () => {
    jest.mocked(useS3Backup).mockReturnValue({
      config: {
        endpoint: 'https://r2.example.com',
        region: 'auto',
        bucket: 'my-bucket',
        prefix: 'LNReader/',
        accessKeyId: 'key',
        forcePathStyle: true,
      },
      isConfigured: true,
      loadSecretAccessKey: jest.fn().mockResolvedValue(''),
      saveConfig: jest.fn(),
      clearConfig: jest.fn(),
    });

    render(<S3Modal visible theme={testTheme} closeModal={closeModal} />);

    await waitFor(() => {
      expect(screen.getByText('Connect')).toBeTruthy();
    });
  });
});

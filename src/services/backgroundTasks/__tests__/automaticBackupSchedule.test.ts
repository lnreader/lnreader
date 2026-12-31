import NativeBackgroundTasks from '@modules/native-background-tasks';
import { askForPostNotificationsPermission } from '@utils/askForPostNoftificationsPermission';
import {
  AUTOMATIC_BACKUP_INTERVALS,
  AUTOMATIC_BACKUP_MAX_COUNTS,
  DEFAULT_AUTOMATIC_BACKUP_MAX_COUNT,
  UNLIMITED_AUTOMATIC_BACKUP_MAX_COUNT,
  configureAutomaticBackups,
  getAutomaticBackupIntervalSettingsUpdate,
  getDefaultAutomaticBackupMaxCount,
  resolveAutomaticBackupMaxCount,
} from '../automaticBackupSchedule';

jest.mock('@modules/native-background-tasks', () => ({
  __esModule: true,
  default: {
    cancelAutomaticBackups: jest.fn(),
    scheduleAutomaticBackups: jest.fn(),
  },
}));

jest.mock('@utils/askForPostNoftificationsPermission', () => ({
  askForPostNotificationsPermission: jest.fn(),
}));

jest.mock('@i18n/translations', () => ({
  getString: (key: string) => key,
}));

const mockNativeBackgroundTasks = jest.mocked(NativeBackgroundTasks);
const mockAskForPostNotificationsPermission = jest.mocked(
  askForPostNotificationsPermission,
);

describe('automatic backup scheduling', () => {
  it('exposes the supported fixed intervals', () => {
    expect(AUTOMATIC_BACKUP_INTERVALS).toEqual([0, 6, 12, 24, 48, 168]);
  });

  it('cancels scheduled work when automatic backups are disabled', async () => {
    await configureAutomaticBackups(0);

    expect(
      mockNativeBackgroundTasks.cancelAutomaticBackups,
    ).toHaveBeenCalledTimes(1);
    expect(
      mockNativeBackgroundTasks.scheduleAutomaticBackups,
    ).not.toHaveBeenCalled();
    expect(mockAskForPostNotificationsPermission).not.toHaveBeenCalled();
  });

  it('requests notification permission and schedules the selected interval', async () => {
    await configureAutomaticBackups(12);

    expect(mockAskForPostNotificationsPermission).toHaveBeenCalledTimes(1);
    expect(
      mockNativeBackgroundTasks.scheduleAutomaticBackups,
    ).toHaveBeenCalledWith(
      12,
      'notifications.LOCAL_BACKUP',
      'common.preparing',
      '',
    );
  });

  it('passes the selected backup directory to native scheduling', async () => {
    await configureAutomaticBackups(24, 'content://backup-folder');

    expect(
      mockNativeBackgroundTasks.scheduleAutomaticBackups,
    ).toHaveBeenCalledWith(
      24,
      'notifications.LOCAL_BACKUP',
      'common.preparing',
      'content://backup-folder',
    );
  });

  it('exposes supported automatic backup retention limits and resolves defaults', () => {
    expect(AUTOMATIC_BACKUP_MAX_COUNTS).toEqual([1, 2, 3, 5, 10, 0]);
    expect(DEFAULT_AUTOMATIC_BACKUP_MAX_COUNT).toBe(5);
    expect(UNLIMITED_AUTOMATIC_BACKUP_MAX_COUNT).toBe(0);
    expect(
      resolveAutomaticBackupMaxCount(
        undefined,
        DEFAULT_AUTOMATIC_BACKUP_MAX_COUNT,
      ),
    ).toBe(5);
    expect(
      resolveAutomaticBackupMaxCount(
        undefined,
        UNLIMITED_AUTOMATIC_BACKUP_MAX_COUNT,
      ),
    ).toBe(0);
    expect(
      resolveAutomaticBackupMaxCount(0, DEFAULT_AUTOMATIC_BACKUP_MAX_COUNT),
    ).toBe(0);
    expect(
      resolveAutomaticBackupMaxCount(3, DEFAULT_AUTOMATIC_BACKUP_MAX_COUNT),
    ).toBe(3);
    expect(
      resolveAutomaticBackupMaxCount(5, UNLIMITED_AUTOMATIC_BACKUP_MAX_COUNT),
    ).toBe(5);
    expect(
      resolveAutomaticBackupMaxCount(3, UNLIMITED_AUTOMATIC_BACKUP_MAX_COUNT),
    ).toBe(3);
    expect(
      resolveAutomaticBackupMaxCount(-1, DEFAULT_AUTOMATIC_BACKUP_MAX_COUNT),
    ).toBe(5);
    expect(
      resolveAutomaticBackupMaxCount(-1, UNLIMITED_AUTOMATIC_BACKUP_MAX_COUNT),
    ).toBe(0);
    expect(
      resolveAutomaticBackupMaxCount(2.5, DEFAULT_AUTOMATIC_BACKUP_MAX_COUNT),
    ).toBe(5);
    expect(
      resolveAutomaticBackupMaxCount(2.5, UNLIMITED_AUTOMATIC_BACKUP_MAX_COUNT),
    ).toBe(0);
    expect(
      resolveAutomaticBackupMaxCount(
        Number.NaN,
        DEFAULT_AUTOMATIC_BACKUP_MAX_COUNT,
      ),
    ).toBe(5);
    expect(
      resolveAutomaticBackupMaxCount(
        Number.NaN,
        UNLIMITED_AUTOMATIC_BACKUP_MAX_COUNT,
      ),
    ).toBe(0);
  });

  it('defaults existing automatic backup setups to unlimited and new setups to 5', () => {
    expect(getDefaultAutomaticBackupMaxCount()).toBe(5);
    expect(getDefaultAutomaticBackupMaxCount({})).toBe(5);
    expect(
      getDefaultAutomaticBackupMaxCount({ automaticBackupIntervalHours: 0 }),
    ).toBe(5);
    expect(
      getDefaultAutomaticBackupMaxCount({
        automaticBackupIntervalHours: 0,
        lastAutomaticBackupAt: 0,
      }),
    ).toBe(5);
    expect(
      getDefaultAutomaticBackupMaxCount({
        automaticBackupIntervalHours: 0,
        lastAutomaticBackupAt: Number.NaN,
      }),
    ).toBe(5);
    expect(
      getDefaultAutomaticBackupMaxCount({ automaticBackupIntervalHours: 24 }),
    ).toBe(0);
    expect(
      getDefaultAutomaticBackupMaxCount({
        automaticBackupIntervalHours: 0,
        lastAutomaticBackupAt: 1700000000000,
      }),
    ).toBe(0);
  });

  it('persists the appropriate default retention when changing automatic backup frequency', () => {
    expect(
      getAutomaticBackupIntervalSettingsUpdate(24, {
        automaticBackupIntervalHours: 0,
      }),
    ).toEqual({
      automaticBackupIntervalHours: 24,
      automaticBackupMaxCount: 5,
    });

    expect(
      getAutomaticBackupIntervalSettingsUpdate(0, {
        automaticBackupIntervalHours: 0,
      }),
    ).toEqual({
      automaticBackupIntervalHours: 0,
    });

    expect(
      getAutomaticBackupIntervalSettingsUpdate(24, {
        automaticBackupIntervalHours: 0,
        automaticBackupMaxCount: 0,
      }),
    ).toEqual({
      automaticBackupIntervalHours: 24,
    });

    expect(
      getAutomaticBackupIntervalSettingsUpdate(24, {
        automaticBackupIntervalHours: 0,
        automaticBackupMaxCount: 3,
      }),
    ).toEqual({
      automaticBackupIntervalHours: 24,
    });

    expect(
      getAutomaticBackupIntervalSettingsUpdate(12, {
        automaticBackupIntervalHours: 24,
      }),
    ).toEqual({
      automaticBackupIntervalHours: 12,
      automaticBackupMaxCount: 0,
    });

    expect(
      getAutomaticBackupIntervalSettingsUpdate(0, {
        automaticBackupIntervalHours: 24,
      }),
    ).toEqual({
      automaticBackupIntervalHours: 0,
      automaticBackupMaxCount: 0,
    });

    expect(
      getAutomaticBackupIntervalSettingsUpdate(24, {
        automaticBackupIntervalHours: 0,
        lastAutomaticBackupAt: 1700000000000,
      }),
    ).toEqual({
      automaticBackupIntervalHours: 24,
      automaticBackupMaxCount: 0,
    });
  });
});

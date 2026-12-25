import NativeBackgroundTasks from '@modules/native-background-tasks';
import { askForPostNotificationsPermission } from '@utils/askForPostNoftificationsPermission';
import {
  AUTOMATIC_BACKUP_INTERVALS,
  AUTOMATIC_BACKUP_MAX_COUNTS,
  DEFAULT_AUTOMATIC_BACKUP_MAX_COUNT,
  configureAutomaticBackups,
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
    expect(resolveAutomaticBackupMaxCount()).toBe(5);
    expect(resolveAutomaticBackupMaxCount(0)).toBe(0);
    expect(resolveAutomaticBackupMaxCount(3)).toBe(3);
    expect(resolveAutomaticBackupMaxCount(-1)).toBe(5);
    expect(resolveAutomaticBackupMaxCount(2.5)).toBe(5);
    expect(resolveAutomaticBackupMaxCount(Number.NaN)).toBe(5);
  });
});

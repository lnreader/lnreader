import NativeBackgroundTasks from '@modules/native-background-tasks';
import { getString } from '@i18n/translations';
import { askForPostNotificationsPermission } from '@utils/askForPostNoftificationsPermission';

export const AUTOMATIC_BACKUP_INTERVALS = [0, 6, 12, 24, 48, 168] as const;

export type AutomaticBackupInterval =
  (typeof AUTOMATIC_BACKUP_INTERVALS)[number];

export const AUTOMATIC_BACKUP_MAX_COUNTS = [1, 2, 3, 5, 10, 0] as const;

export type AutomaticBackupMaxCount =
  (typeof AUTOMATIC_BACKUP_MAX_COUNTS)[number];

export const DEFAULT_AUTOMATIC_BACKUP_MAX_COUNT: AutomaticBackupMaxCount = 5;

export const UNLIMITED_AUTOMATIC_BACKUP_MAX_COUNT: AutomaticBackupMaxCount = 0;

export type AutomaticBackupRetentionSettings = {
  automaticBackupIntervalHours?: number;
  automaticBackupMaxCount?: number;
  lastAutomaticBackupAt?: number;
};

const isValidAutomaticBackupMaxCount = (
  maxCount?: number,
): maxCount is number =>
  typeof maxCount === 'number' && Number.isInteger(maxCount) && maxCount >= 0;

export const hasExistingAutomaticBackupSetup = (
  settings?: Pick<
    AutomaticBackupRetentionSettings,
    'automaticBackupIntervalHours' | 'lastAutomaticBackupAt'
  >,
): boolean =>
  (settings?.automaticBackupIntervalHours ?? 0) > 0 ||
  typeof settings?.lastAutomaticBackupAt === 'number';

export const getDefaultAutomaticBackupMaxCount = (
  settings?: Pick<
    AutomaticBackupRetentionSettings,
    'automaticBackupIntervalHours' | 'lastAutomaticBackupAt'
  >,
): AutomaticBackupMaxCount =>
  hasExistingAutomaticBackupSetup(settings)
    ? UNLIMITED_AUTOMATIC_BACKUP_MAX_COUNT
    : DEFAULT_AUTOMATIC_BACKUP_MAX_COUNT;

export const resolveAutomaticBackupMaxCount = (
  maxCount?: number,
  defaultMaxCount: AutomaticBackupMaxCount = DEFAULT_AUTOMATIC_BACKUP_MAX_COUNT,
): number =>
  isValidAutomaticBackupMaxCount(maxCount) ? maxCount : defaultMaxCount;

export const getAutomaticBackupIntervalSettingsUpdate = (
  intervalHours: AutomaticBackupInterval,
  currentSettings?: AutomaticBackupRetentionSettings,
): {
  automaticBackupIntervalHours: AutomaticBackupInterval;
  automaticBackupMaxCount?: AutomaticBackupMaxCount;
} => {
  if (
    isValidAutomaticBackupMaxCount(currentSettings?.automaticBackupMaxCount)
  ) {
    return { automaticBackupIntervalHours: intervalHours };
  }

  const defaultMaxCount = getDefaultAutomaticBackupMaxCount(currentSettings);
  if (
    intervalHours > 0 ||
    defaultMaxCount === UNLIMITED_AUTOMATIC_BACKUP_MAX_COUNT
  ) {
    return {
      automaticBackupIntervalHours: intervalHours,
      automaticBackupMaxCount: defaultMaxCount,
    };
  }

  return { automaticBackupIntervalHours: intervalHours };
};

export const configureAutomaticBackups = async (
  intervalHours: AutomaticBackupInterval,
  directoryUri?: string,
) => {
  if (intervalHours === 0) {
    await NativeBackgroundTasks.cancelAutomaticBackups();
    return;
  }

  await askForPostNotificationsPermission();
  await NativeBackgroundTasks.scheduleAutomaticBackups(
    intervalHours,
    getString('notifications.LOCAL_BACKUP'),
    getString('common.preparing'),
    directoryUri ?? '',
  );
};

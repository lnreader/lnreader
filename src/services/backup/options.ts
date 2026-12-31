export type BackupOptions = {
  library: boolean;
  settings: boolean;
  plugins: boolean;
  downloadedFiles: boolean;
};

export const DEFAULT_BACKUP_OPTIONS: BackupOptions = {
  library: true,
  settings: true,
  plugins: true,
  downloadedFiles: true,
};

export const DEFAULT_AUTOMATIC_BACKUP_OPTIONS: BackupOptions = {
  library: true,
  settings: true,
  plugins: true,
  downloadedFiles: false,
};

export const resolveBackupOptions = (
  options?: BackupOptions,
  defaults: BackupOptions = DEFAULT_BACKUP_OPTIONS,
): BackupOptions => {
  const resolved = {
    ...defaults,
    ...options,
  };

  return {
    ...resolved,
    downloadedFiles: resolved.library && resolved.downloadedFiles,
  };
};

export const resolveAutomaticBackupOptions = (
  options?: BackupOptions,
): BackupOptions =>
  resolveBackupOptions(options, DEFAULT_AUTOMATIC_BACKUP_OPTIONS);

export const hasSelectedBackupOption = (options: BackupOptions) =>
  Object.values(options).some(Boolean);

export const areAllBackupOptionsSelected = (options: BackupOptions) =>
  Object.values(options).every(Boolean);

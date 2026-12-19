export interface WebDavStoredConfig {
  url: string;
  remotePath: string;
  username: string;
  configVersion?: number;
}

export interface WebDavConfig extends WebDavStoredConfig {
  password: string;
}

export interface WebDavBackupItem {
  name: string;
  remotePath: string;
  lastModified?: string;
  size?: number;
}

export type TransferProgressCallback = (progress: {
  transferred: number;
  total: number;
}) => void;

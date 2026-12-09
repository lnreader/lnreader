export interface S3StoredConfig {
  endpoint: string;
  region: string;
  bucket: string;
  prefix: string;
  accessKeyId: string;
  forcePathStyle: boolean;
  configVersion?: number;
}

export interface S3Config extends S3StoredConfig {
  secretAccessKey: string;
}

export interface S3BackupItem {
  name: string;
  key: string;
  lastModified?: string;
  size?: number;
}

export type S3TransferProgressCallback = (progress: {
  transferred: number;
  total: number;
}) => void;

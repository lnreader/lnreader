import { requireNativeModule } from 'expo-modules-core';

export type ReadDirResult = {
  name: string;
  path: string;
  isDirectory: boolean;
};

export type DirectorySelection = {
  uri: string;
  name: string;
};

export type FileCopyResult = {
  uri: string;
  size: number;
};

type NativeFileModule = {
  DocumentDirectoryPath: string;
  ExternalDirectoryPath: string;
  ExternalCachesDirectoryPath: string;
  createDocument(filename: string, mimeType: string): Promise<string>;
  pickDocument(mimeType: string): Promise<string>;
  pickDirectory(): Promise<DirectorySelection>;
  writeFile(path: string, content: string): Promise<void>;
  readFile(path: string): Promise<string>;
  fileSize(path: string): Promise<number>;
  copyFile(filepath: string, destPath: string): Promise<void>;
  copyFileToDirectory(
    sourcePath: string,
    directoryUri: string,
    fileName: string,
    mimeType: string,
    replace: boolean,
  ): Promise<FileCopyResult>;
  moveFile(filepath: string, destPath: string): Promise<void>;
  exists(filepath: string): Promise<boolean>;
  mkdir(filepath: string): Promise<void>;
  unlink(filepath: string): Promise<void>;
  readDir(directory: string): Promise<ReadDirResult[]>;
  /**
   * Which of `fileNames` exist in each direct subdirectory of `directory`, as
   * relative paths like `123/index.html`. A missing directory gives []. Android only.
   */
  findInSubdirectories(
    directory: string,
    fileNames: string[],
  ): Promise<string[]>;
  downloadFile(
    url: string,
    destPath: string,
    method: string,
    headers: Record<string, string>,
    body?: string,
  ): Promise<void>;
};

export default requireNativeModule<NativeFileModule>('NativeFile');

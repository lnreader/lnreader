const {
  IOSConfig,
  withDangerousMod,
  withXcodeProject,
} = require('@expo/config-plugins');
const fs = require('fs');
const path = require('path');

const SUBDIRS = ['css', 'js', 'fonts'];
// A .bundle folder is copied whole, subfolders included
const IOS_BUNDLE_NAME = 'ReaderAssets.bundle';

const copyReaderAssets = (projectRoot, destRoot) => {
  const sourceRoot = path.join(projectRoot, 'assets', 'reader');
  fs.mkdirSync(destRoot, { recursive: true });
  for (const subdir of SUBDIRS) {
    const src = path.join(sourceRoot, subdir);
    const dest = path.join(destRoot, subdir);
    if (fs.existsSync(src)) {
      fs.cpSync(src, dest, { recursive: true });
    }
  }
};

const withAndroidReaderAssets = config =>
  withDangerousMod(config, [
    'android',
    config => {
      copyReaderAssets(
        config.modRequest.projectRoot,
        path.join(
          config.modRequest.platformProjectRoot,
          'app',
          'src',
          'main',
          'assets',
        ),
      );
      return config;
    },
  ]);

// iOS reader pages inline these, see readerAssets.ts
const withIosReaderAssets = config => {
  config = withDangerousMod(config, [
    'ios',
    config => {
      copyReaderAssets(
        config.modRequest.projectRoot,
        path.join(
          config.modRequest.platformProjectRoot,
          config.modRequest.projectName,
          IOS_BUNDLE_NAME,
        ),
      );
      return config;
    },
  ]);

  return withXcodeProject(config, config => {
    const { projectName } = config.modRequest;
    IOSConfig.XcodeUtils.addResourceFileToGroup({
      filepath: path.join(projectName, IOS_BUNDLE_NAME),
      groupName: projectName,
      isBuildFile: true,
      project: config.modResults,
    });
    return config;
  });
};

const withReaderAssets = config =>
  withIosReaderAssets(withAndroidReaderAssets(config));

module.exports = withReaderAssets;

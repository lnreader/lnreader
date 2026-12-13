module.exports = {
  dependency: {
    platforms: {
      // Android only: the app maintains no iOS target.
      ios: null,
      android: {
        // Custom shadow nodes (the specs are `interfaceOnly`), built together
        // with codegen's sources by this CMakeLists.
        componentDescriptors: [
          'LNChapterListViewComponentDescriptor',
          'LNGroupedChapterListViewComponentDescriptor',
        ],
        cmakeListsPath: 'src/main/jni/CMakeLists.txt',
      },
    },
  },
};

module.exports = {
  dependency: {
    platforms: {
      // Android only: the app maintains no iOS target.
      ios: null,
      android: {
        // Autolinking skips `interfaceOnly` components, so LNChapterListView,
        // whose shadow node is hand-written, has to be listed here.
        componentDescriptors: [
          'LNChapterListViewComponentDescriptor',
          'LNGroupedChapterListViewComponentDescriptor',
        ],
        cxxModuleCMakeListsPath: 'src/main/jni/CMakeLists.txt',
      },
    },
  },
};

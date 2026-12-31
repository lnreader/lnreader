# Adds the hand-written shadow node to the target that React Native's codegen
# defines for this module. Autolinking runs this file right after that one (see
# cxxModuleCMakeListsPath in react-native.config.js).

# `gradlew clean` deletes the generated code and then runs CMake once more;
# autolinking skips the generated target in that run.
if(NOT TARGET react_codegen_NitroChapterListSpec)
  return()
endif()

target_sources(
  react_codegen_NitroChapterListSpec
  PRIVATE
  ${CMAKE_CURRENT_SOURCE_DIR}/LNChapterListViewShadowNode.cpp
)

# BEFORE: this directory's NitroChapterListSpec.h has to be found first.
target_include_directories(
  react_codegen_NitroChapterListSpec
  BEFORE
  PUBLIC
  ${CMAKE_CURRENT_SOURCE_DIR}
)

# Builds React Native codegen's output for this module together with the
# hand-written shadow node. Autolinking uses this file instead of the generated
# one (see react-native.config.js), so it defines the same target.
cmake_minimum_required(VERSION 3.13)
set(CMAKE_VERBOSE_MAKEFILE ON)

set(CODEGEN_DIR ${CMAKE_CURRENT_SOURCE_DIR}/../../../build/generated/source/codegen/jni)
set(CODEGEN_COMPONENTS_DIR ${CODEGEN_DIR}/react/renderer/components/NitroChapterListSpec)

file(GLOB CUSTOM_SRCS CONFIGURE_DEPENDS *.cpp)
file(GLOB CODEGEN_SRCS CONFIGURE_DEPENDS ${CODEGEN_DIR}/*.cpp ${CODEGEN_COMPONENTS_DIR}/*.cpp)

add_library(
  react_codegen_NitroChapterListSpec
  OBJECT
  ${CUSTOM_SRCS}
  ${CODEGEN_SRCS}
)

# This directory comes first: its NitroChapterListSpec.h replaces the generated one.
target_include_directories(
  react_codegen_NitroChapterListSpec
  PUBLIC
  .
  ${CODEGEN_DIR}
  ${CODEGEN_COMPONENTS_DIR}
)

target_link_libraries(
  react_codegen_NitroChapterListSpec
  fbjni
  jsi
  reactnative
)

target_compile_reactnative_options(react_codegen_NitroChapterListSpec PRIVATE)

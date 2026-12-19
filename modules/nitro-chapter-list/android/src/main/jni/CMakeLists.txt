# Codegen's library target, plus the custom shadow nodes of the list hosts
# (see react-native.config.js). Mirrors the CMakeLists codegen generates.
cmake_minimum_required(VERSION 3.13)
set(CMAKE_VERBOSE_MAKEFILE on)

set(LIB_LITERAL NitroChapterListSpec)
set(LIB_TARGET_NAME react_codegen_${LIB_LITERAL})

set(LIB_CODEGEN_DIR ${CMAKE_CURRENT_SOURCE_DIR}/../../../build/generated/source/codegen/jni)
set(LIB_CODEGEN_COMPONENTS_DIR ${LIB_CODEGEN_DIR}/react/renderer/components/${LIB_LITERAL})

file(GLOB LIB_CUSTOM_SRCS CONFIGURE_DEPENDS ${CMAKE_CURRENT_SOURCE_DIR}/*.cpp)
file(GLOB LIB_CODEGEN_SRCS CONFIGURE_DEPENDS ${LIB_CODEGEN_DIR}/*.cpp ${LIB_CODEGEN_COMPONENTS_DIR}/*.cpp)

add_library(
  ${LIB_TARGET_NAME}
  OBJECT
  ${LIB_CUSTOM_SRCS}
  ${LIB_CODEGEN_SRCS}
)

# This directory first: its NitroChapterListSpec.h replaces codegen's.
target_include_directories(
  ${LIB_TARGET_NAME}
  PUBLIC
  ${CMAKE_CURRENT_SOURCE_DIR}
  ${LIB_CODEGEN_DIR}
  ${LIB_CODEGEN_COMPONENTS_DIR}
)

target_link_libraries(
  ${LIB_TARGET_NAME}
  fbjni
  jsi
  reactnative
)

target_compile_reactnative_options(${LIB_TARGET_NAME} PRIVATE)

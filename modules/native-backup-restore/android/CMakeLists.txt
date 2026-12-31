cmake_minimum_required(VERSION 3.13)
project(NativeBackupRestore)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

find_package(op-engineering_op-sqlite REQUIRED CONFIG)

add_library(native-backup-restore SHARED
  src/main/cpp/jni.cpp
  ../cpp/FileRegion.cpp
  ../cpp/JsonReader.cpp
  ../cpp/NovelRestoreWriter.cpp
)
target_include_directories(native-backup-restore PRIVATE
  ../cpp
  # op-sqlite publishes its headers, sqlite3.h among them, below this folder.
  $<TARGET_PROPERTY:op-engineering_op-sqlite::op-sqlite,INTERFACE_INCLUDE_DIRECTORIES>/op-engineering_op-sqlite
)
target_link_libraries(native-backup-restore op-engineering_op-sqlite::op-sqlite z)

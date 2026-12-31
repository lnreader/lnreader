#include "FileRegion.hpp"
#include "NovelRestoreWriter.hpp"

#include <jni.h>

#include <cmath>
#include <string>

using namespace lnreader::restore;

namespace {

struct Session {
  RestorePlan plan;
  NovelRestoreWriter writer;
  bool withChapterIds;

  Session(const std::string& databasePath, std::string planJson, bool withChapterIds)
      : plan(std::move(planJson)), writer(databasePath, plan), withChapterIds(withChapterIds) {}
};

template <typename T> T* fromHandle(jlong handle) {
  return reinterpret_cast<T*>(handle);
}

std::string toString(JNIEnv* env, jbyteArray bytes) {
  std::string result(env->GetArrayLength(bytes), '\0');
  env->GetByteArrayRegion(
      bytes, 0, static_cast<jsize>(result.size()), reinterpret_cast<jbyte*>(result.data()));
  return result;
}

// Bytes rather than NewStringUTF, which takes modified UTF-8.
jbyteArray toBytes(JNIEnv* env, std::string_view text) {
  jbyteArray bytes = env->NewByteArray(static_cast<jsize>(text.size()));
  if (bytes != nullptr) {
    env->SetByteArrayRegion(
        bytes, 0, static_cast<jsize>(text.size()), reinterpret_cast<const jbyte*>(text.data()));
  }
  return bytes;
}

jdoubleArray toDoubles(JNIEnv* env, const std::vector<double>& values) {
  jdoubleArray array = env->NewDoubleArray(static_cast<jsize>(values.size()));
  if (array != nullptr) {
    env->SetDoubleArrayRegion(array, 0, static_cast<jsize>(values.size()), values.data());
  }
  return array;
}

// C++ exceptions must not cross into the JVM.
template <typename Result, typename Body> Result guarded(JNIEnv* env, Result fallback, Body body) {
  try {
    return body();
  } catch (const std::exception& error) {
    env->ThrowNew(env->FindClass("java/io/IOException"), error.what());
  } catch (...) {
    env->ThrowNew(env->FindClass("java/io/IOException"), "Restore failed");
  }
  return fallback;
}

} // namespace

#define RESTORE_JNI(type, name)                                                                    \
  extern "C" JNIEXPORT type JNICALL                                                                \
      Java_expo_modules_nativebackuprestore_NovelRestoreNative_##name

RESTORE_JNI(jlong, open)
(JNIEnv* env, jobject, jbyteArray databasePath, jbyteArray plan, jboolean withChapterIds) {
  return guarded<jlong>(env, 0, [&] {
    return reinterpret_cast<jlong>(
        new Session(toString(env, databasePath), toString(env, plan), withChapterIds));
  });
}

RESTORE_JNI(void, close)(JNIEnv*, jobject, jlong session) {
  delete fromHandle<Session>(session);
}

RESTORE_JNI(jbyteArray, readFile)
(JNIEnv* env, jobject, jint descriptor, jlong offset, jlong storedSize, jlong size, jboolean isDeflated, jlong crc) {
  return guarded<jbyteArray>(env, nullptr, [&] {
    return toBytes(env, FileRegion{descriptor, offset, storedSize, size, isDeflated == JNI_TRUE, crc}.read());
  });
}

RESTORE_JNI(jlong, parseFile)
(JNIEnv* env, jobject, jlong session, jint descriptor, jlong offset, jlong storedSize, jlong size, jboolean isDeflated, jlong crc) {
  return guarded<jlong>(env, 0, [&]() -> jlong {
    std::string text = FileRegion{descriptor, offset, storedSize, size, isDeflated == JNI_TRUE, crc}.read();
    if (!isValidUtf8(text.data(), text.size())) return 0;
    const auto* restore = fromHandle<Session>(session);
    return reinterpret_cast<jlong>(
        BackupNovel::parse(std::move(text), restore->plan, restore->withChapterIds).release());
  });
}

RESTORE_JNI(void, extractFile)
(JNIEnv* env, jobject, jint descriptor, jlong offset, jlong storedSize, jlong size, jboolean isDeflated, jlong crc,
 jbyteArray temporary, jbyteArray destination) {
  guarded<int>(env, 0, [&] {
    FileRegion{descriptor, offset, storedSize, size, isDeflated == JNI_TRUE, crc}
        .extract(toString(env, temporary), toString(env, destination));
    return 0;
  });
}

RESTORE_JNI(jlong, parse)(JNIEnv* env, jobject, jlong session, jbyteArray text) {
  return guarded<jlong>(env, 0, [&] {
    const auto* restore = fromHandle<Session>(session);
    return reinterpret_cast<jlong>(
        BackupNovel::parse(toString(env, text), restore->plan, restore->withChapterIds).release());
  });
}

RESTORE_JNI(void, freeNovel)(JNIEnv*, jobject, jlong novel) {
  delete fromHandle<BackupNovel>(novel);
}

RESTORE_JNI(jboolean, isNovel)(JNIEnv*, jobject, jlong novel) {
  return fromHandle<BackupNovel>(novel)->isNovel;
}

RESTORE_JNI(jboolean, isRestorable)(JNIEnv*, jobject, jlong novel) {
  return fromHandle<BackupNovel>(novel)->isRestorable;
}

RESTORE_JNI(jboolean, hasStoredCover)(JNIEnv*, jobject, jlong novel) {
  return fromHandle<BackupNovel>(novel)->hasStoredCover;
}

RESTORE_JNI(jboolean, hasReadTime)(JNIEnv*, jobject, jlong novel) {
  return fromHandle<BackupNovel>(novel)->hasReadTime;
}

RESTORE_JNI(jint, chapterCount)(JNIEnv*, jobject, jlong novel) {
  return static_cast<jint>(fromHandle<BackupNovel>(novel)->chapterCount);
}

RESTORE_JNI(jdouble, backupId)(JNIEnv*, jobject, jlong novel) {
  const JsonValue& id = fromHandle<BackupNovel>(novel)->id;
  return id.kind == JsonValue::Kind::Number ? id.number : std::nan("");
}

RESTORE_JNI(jbyteArray, pluginId)(JNIEnv* env, jobject, jlong novel) {
  return toBytes(env, fromHandle<BackupNovel>(novel)->pluginId);
}

RESTORE_JNI(jbyteArray, path)(JNIEnv* env, jobject, jlong novel) {
  return toBytes(env, fromHandle<BackupNovel>(novel)->path);
}

RESTORE_JNI(jdoubleArray, backupChapterIds)(JNIEnv* env, jobject, jlong novel) {
  return toDoubles(env, fromHandle<BackupNovel>(novel)->backupChapterIds);
}

RESTORE_JNI(jdoubleArray, restoredChapterIds)(JNIEnv* env, jobject, jlong novel) {
  return toDoubles(env, fromHandle<BackupNovel>(novel)->restoredChapterIds);
}

RESTORE_JNI(void, begin)(JNIEnv* env, jobject, jlong session) {
  guarded<int>(env, 0, [&] { return fromHandle<Session>(session)->writer.begin(), 0; });
}

RESTORE_JNI(jlong, write)(JNIEnv* env, jobject, jlong session, jlong novel) {
  return guarded<jlong>(env, -1, [&] {
    return fromHandle<Session>(session)->writer.write(*fromHandle<BackupNovel>(novel));
  });
}

RESTORE_JNI(void, commit)(JNIEnv* env, jobject, jlong session) {
  guarded<int>(env, 0, [&] { return fromHandle<Session>(session)->writer.commit(), 0; });
}

RESTORE_JNI(void, rollback)(JNIEnv* env, jobject, jlong session) {
  guarded<int>(env, 0, [&] { return fromHandle<Session>(session)->writer.rollback(), 0; });
}

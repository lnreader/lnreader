package expo.modules.nativebackuprestore

import android.os.ParcelFileDescriptor
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.nativeziparchive.ArchiveReader
import expo.modules.nativeziparchive.ArchivedFile
import expo.modules.nativeziparchive.OpenArchives
import java.io.File
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger

class NativeBackupRestoreModule : Module() {
  private val sessions = ConcurrentHashMap<Int, NovelRestoreSession>()
  private val nextHandle = AtomicInteger()
  private val executor = Executors.newCachedThreadPool()

  private fun runTask(promise: Promise, task: () -> Any?) {
    executor.execute {
      try {
        promise.resolve(task())
      } catch (e: Throwable) {
        promise.reject("RESTORE_FAILED", e.message ?: "Restore failed", e)
      }
    }
  }

  private fun open(
    databasePath: String,
    plan: String,
    files: List<String>,
    withChapterIds: Boolean,
    source: BackupFiles,
  ): Int {
    System.loadLibrary("native-backup-restore")
    val readerCount = (Runtime.getRuntime().availableProcessors() - 1).coerceIn(MIN_READERS, MAX_READERS)
    val session = try {
      NovelRestoreSession(databasePath, plan, files, withChapterIds, readerCount, source)
    } catch (e: Throwable) {
      source.close()
      throw e
    }
    return nextHandle.incrementAndGet().also { sessions[it] = session }
  }

  override fun definition() = ModuleDefinition {
    Name("NativeBackupRestore")

    AsyncFunction("openFromArchive") { archive: Int, files: List<String>, databasePath: String, plan: String, withChapterIds: Boolean, promise: Promise ->
      runTask(promise) {
        open(databasePath, plan, files, withChapterIds, ArchiveFiles(OpenArchives.get(archive)))
      }
    }

    AsyncFunction("openFromFolder") { folder: String, files: List<String>, databasePath: String, plan: String, withChapterIds: Boolean, promise: Promise ->
      runTask(promise) {
        open(databasePath, plan, files, withChapterIds, FolderFiles(File(folder)))
      }
    }

    AsyncFunction("restoreNext") { handle: Int, promise: Promise ->
      runTask(promise) {
        val session = sessions[handle] ?: throw IOException("The restore is not open")
        session.restoreNext().map {
          mapOf(
            "pluginId" to it.pluginId,
            "path" to it.path,
            "backupNovelId" to it.backupNovelId,
            "restoredNovelId" to it.restoredNovelId?.toDouble(),
            "hasStoredCover" to it.hasStoredCover,
            "hasReadTime" to it.hasReadTime,
            "backupChapterIds" to it.backupChapterIds,
            "restoredChapterIds" to it.restoredChapterIds,
          )
        }
      }
    }

    AsyncFunction("takeCovers") { handle: Int, paths: List<String>, destinations: List<String>, promise: Promise ->
      runTask(promise) {
        val session = sessions[handle] ?: throw IOException("The restore is not open")
        session.takeCovers(paths, destinations)
      }
    }

    AsyncFunction("close") { handle: Int, promise: Promise ->
      runTask(promise) {
        sessions.remove(handle)?.close()
        null
      }
    }

    OnDestroy {
      sessions.keys.forEach { sessions.remove(it)?.close() }
      executor.shutdown()
    }
  }

  private companion object {
    // One more thread writes, and parsing is several times faster than writing.
    // Reading waits on storage, so two readers help even with few cores.
    const val MIN_READERS = 2
    const val MAX_READERS = 3
  }
}

/** Reads through its own descriptor, so closing the archive cannot cut off a read. */
private class ArchiveFiles(private val archive: ArchiveReader) : BackupFiles {
  private val descriptor = ParcelFileDescriptor.dup(archive.descriptor)

  private fun ArchivedFile.toBackupFile() =
    BackupFile(descriptor.fd, offset, storedSize, size, isDeflated, crc)

  override fun sizeOf(path: String): Long = archive.sizeOf(path) ?: 0

  override fun <T> withFile(path: String, use: (BackupFile) -> T): T =
    use(archive.locateReadable(path).toBackupFile())

  override fun take(path: String, destination: File): Boolean {
    val file = archive.locate(path) ?: return false
    file.toBackupFile().extract(destination)
    return true
  }

  override fun close() = descriptor.close()
}

/** An unpacked backup is a working copy, so its files are moved. */
internal class FolderFiles(private val root: File) : BackupFiles {
  override fun sizeOf(path: String): Long = File(root, path).length()

  override fun <T> withFile(path: String, use: (BackupFile) -> T): T =
    ParcelFileDescriptor.open(File(root, path), ParcelFileDescriptor.MODE_READ_ONLY).use {
      use(BackupFile(it.fd, offset = 0, storedSize = it.statSize, size = it.statSize))
    }

  override fun take(path: String, destination: File): Boolean {
    val file = File(root, path)
    if (!file.exists()) return false
    if (file.renameTo(destination)) return true
    val temporary = File(destination.parentFile, ".${destination.name}.tmp")
    try {
      file.copyTo(temporary, overwrite = true)
      if (!temporary.renameTo(destination)) {
        throw IOException("Could not replace ${destination.path}")
      }
    } finally {
      temporary.delete()
    }
    file.delete()
    return true
  }

  override fun close() {}
}

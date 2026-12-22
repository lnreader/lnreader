package expo.modules.nativeziparchive

import java.io.FileDescriptor
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap

/** Where an archived file's data is, for a caller that reads it itself. */
class ArchivedFile(
  val offset: Long,
  val storedSize: Long,
  val size: Long,
  val isDeflated: Boolean,
  val crc: Long,
)

/** Finds files in an archive opened with `openArchive`, under its limits. */
interface ArchiveReader {
  /** Closed with the archive; a caller that may outlive it needs a duplicate. */
  val descriptor: FileDescriptor

  /** A file `readArchiveFile` would read; throws when that would. */
  fun locateReadable(path: String): ArchivedFile

  /** From the archive's index, without reading the file. Null when there is no such file. */
  fun sizeOf(path: String): Long?

  /** Null when there is no such file. */
  fun locate(path: String): ArchivedFile?
}

/** Lets other native modules read the archives that are open. */
object OpenArchives {
  private val readers = ConcurrentHashMap<Int, ArchiveReader>()

  internal fun add(handle: Int, reader: ArchiveReader) {
    readers[handle] = reader
  }

  internal fun remove(handle: Int) {
    readers.remove(handle)
  }

  fun get(handle: Int): ArchiveReader =
    readers[handle] ?: throw IOException("Archive is not open")
}

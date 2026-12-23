package expo.modules.nativebackuprestore

import java.io.Closeable
import java.io.File
import java.io.IOException
import java.util.ArrayDeque
import java.util.UUID
import java.util.concurrent.Callable
import java.util.concurrent.ExecutionException
import java.util.concurrent.Executors
import java.util.concurrent.Future
import java.util.concurrent.TimeUnit

/** What became of one novel file. [pluginId] is null when it is not a novel. */
internal class RestoredNovel(
  val pluginId: String? = null,
  val path: String? = null,
  val backupNovelId: Double? = null,
  val restoredNovelId: Long? = null,
  val hasStoredCover: Boolean = false,
  val hasReadTime: Boolean = false,
  val backupChapterIds: DoubleArray? = null,
  val restoredChapterIds: DoubleArray? = null,
)

/** Where a file's data is; see FileRegion in ../cpp. */
internal class BackupFile(
  private val descriptor: Int,
  private val offset: Long,
  private val storedSize: Long,
  val size: Long,
  private val isDeflated: Boolean = false,
  /** -1 when nothing recorded it. */
  private val crc: Long = -1,
) {
  fun read(): ByteArray =
    NovelRestoreNative.readFile(descriptor, offset, storedSize, size, isDeflated, crc)

  fun parse(session: Long): Long =
    NovelRestoreNative.parseFile(session, descriptor, offset, storedSize, size, isDeflated, crc)

  /** An existing [destination] is replaced only by a complete, verified copy. */
  fun extract(destination: File) {
    val temporary = File(destination.parentFile, ".${destination.name}.${UUID.randomUUID()}.tmp")
    NovelRestoreNative.extractFile(
      descriptor, offset, storedSize, size, isDeflated, crc,
      temporary.path.toByteArray(), destination.path.toByteArray(),
    )
  }
}

/** Where a backup's files come from, by paths relative to its root. */
internal interface BackupFiles : Closeable {
  /** What reading the file will hold in memory; 0 when the backup has no such file. */
  fun sizeOf(path: String): Long

  /** The file is readable until [use] returns. */
  fun <T> withFile(path: String, use: (BackupFile) -> T): T

  /** Puts a file at [destination]; false when the backup has no such file. */
  fun take(path: String, destination: File): Boolean
}

/**
 * Restores novel files into the app's database: a few threads read and parse
 * them ahead, and the caller of [restoreNext] writes them in order. Reading
 * goes through [source], so its own size and entry checks apply.
 */
internal class NovelRestoreSession(
  databasePath: String,
  plan: String,
  private val files: List<String>,
  private val withChapterIds: Boolean,
  readerCount: Int,
  private val source: BackupFiles,
) : Closeable {
  private class Loaded(val novel: Long, val size: Long)

  private class Loading(val novel: Future<Long>, val size: Long)

  private val native = NovelRestoreNative
  private val session =
    native.open(databasePath.toByteArray(), plan.toByteArray(), withChapterIds)
  private val readers = Executors.newFixedThreadPool(readerCount)
  private val coverWriters = Executors.newFixedThreadPool(COVER_WRITERS)
  private val ahead = ArrayDeque<Loading>()
  private var aheadBytes = 0L
  private val maxAhead = readerCount * READ_AHEAD_PER_READER
  private var submitted = 0
  private var isClosed = false

  /**
   * Restores the next files in one transaction and returns what became of
   * each, in order; an empty list means there are none left.
   */
  @Synchronized
  fun restoreNext(): List<RestoredNovel> {
    if (isClosed) throw IOException("The restore was closed")
    readAhead()
    if (ahead.isEmpty()) return emptyList()
    native.begin(session)
    try {
      return restoreBatch()
    } catch (e: Throwable) {
      native.rollback(session)
      throw e
    }
  }

  private fun restoreBatch(): List<RestoredNovel> {
    val results = ArrayList<RestoredNovel>()
    var chapters = 0
    var bytes = 0L
    // Ends the batch's writes, but not its reads, once its transaction is lost.
    var isLost = false
    while (ahead.isNotEmpty() && results.size < MAX_NOVELS && chapters < MAX_CHAPTERS && bytes < MAX_BYTES) {
      val loaded = takeNext()
      readAhead()
      if (loaded == null) {
        results.add(RestoredNovel())
        continue
      }
      try {
        chapters += native.chapterCount(loaded.novel)
        bytes += loaded.size
        val canWrite = !isLost && native.isRestorable(loaded.novel)
        val id = try {
          if (canWrite) native.write(session, loaded.novel) else -1
        } catch (_: IOException) {
          isLost = true
          -1
        }
        results.add(describe(loaded.novel, id))
      } finally {
        native.freeNovel(loaded.novel)
      }
    }
    if (!isLost) {
      isLost = try {
        native.commit(session)
        false
      } catch (_: IOException) {
        true
      }
    }
    if (!isLost) return results
    native.rollback(session)
    return results.map { RestoredNovel(pluginId = it.pluginId) }
  }

  /**
   * Puts covers in place and returns which of them could not be written. One
   * the backup does not have is skipped. Covers with the same destination are
   * written in the order given, so the last one the backup has wins.
   */
  fun takeCovers(paths: List<String>, destinations: List<String>): List<Int> =
    paths.indices.groupBy { destinations[it] }
      .map { (destination, covers) ->
        coverWriters.submit(Callable {
          covers.filterNot { takeCover(paths[it], File(destination)) }
        })
      }
      .flatMap { it.get() }

  private fun takeCover(path: String, destination: File): Boolean =
    try {
      destination.parentFile?.mkdirs()
      source.take(path, destination)
      true
    } catch (_: Exception) {
      false
    }

  @Synchronized
  override fun close() {
    if (isClosed) return
    isClosed = true
    submitted = files.size
    // Readers hold the plan, so the session outlives the last of them.
    while (ahead.isNotEmpty()) takeNext()?.let { native.freeNovel(it.novel) }
    readers.shutdown()
    coverWriters.shutdown()
    // Covers are read through the source's descriptor.
    coverWriters.awaitTermination(1, TimeUnit.MINUTES)
    native.close(session)
    source.close()
  }

  private fun readAhead() {
    while (submitted < files.size && ahead.size < maxAhead) {
      val file = files[submitted]
      // Counted before it is read. A file larger than the limit is read alone.
      val size = source.sizeOf(file)
      if (ahead.isNotEmpty() && aheadBytes + size > MAX_AHEAD_BYTES) return
      submitted++
      aheadBytes += size
      ahead.add(Loading(readers.submit(Callable { load(file) }), size))
    }
  }

  private fun load(path: String): Long = source.withFile(path) { file ->
    var novel = file.parse(session)
    if (novel == 0L) {
      // Read as text, malformed bytes become replacement characters.
      novel = native.parse(session, String(file.read(), Charsets.UTF_8).toByteArray())
    }
    novel
  }

  /** Null when the file could not be read or is not a novel. */
  private fun takeNext(): Loaded? {
    val next = ahead.remove()
    aheadBytes -= next.size
    val novel = try {
      next.novel.get()
    } catch (_: ExecutionException) {
      return null
    }
    if (native.isNovel(novel)) return Loaded(novel, next.size)
    native.freeNovel(novel)
    return null
  }

  private fun describe(novel: Long, restoredNovelId: Long): RestoredNovel {
    val isRestored = restoredNovelId >= 0
    val withIds = withChapterIds && isRestored
    return RestoredNovel(
      pluginId = String(native.pluginId(novel), Charsets.UTF_8),
      path = String(native.path(novel), Charsets.UTF_8),
      backupNovelId = native.backupId(novel).takeUnless { it.isNaN() },
      restoredNovelId = restoredNovelId.takeIf { isRestored },
      hasStoredCover = native.hasStoredCover(novel),
      hasReadTime = native.hasReadTime(novel),
      backupChapterIds = if (withIds) native.backupChapterIds(novel) else null,
      restoredChapterIds = if (withIds) native.restoredChapterIds(novel) else null,
    )
  }

  private companion object {
    // The same bounds as the JavaScript restore: what one transaction holds is
    // what a kill or cancel can lose.
    const val MAX_NOVELS = 200
    const val MAX_CHAPTERS = 20_000
    const val MAX_BYTES = 32L * 1024 * 1024
    const val MAX_AHEAD_BYTES = 16L * 1024 * 1024
    const val READ_AHEAD_PER_READER = 8
    const val COVER_WRITERS = 4
  }
}

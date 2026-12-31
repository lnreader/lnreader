package expo.modules.nativebackuprestore

/** The C++ core in ../cpp. Handles are pointers: free each exactly once. */
internal object NovelRestoreNative {
  external fun open(databasePath: ByteArray, plan: ByteArray, withChapterIds: Boolean): Long
  external fun close(session: Long)

  // The file functions take a BackupFile's fields and check its length and CRC.
  external fun readFile(
    descriptor: Int, offset: Long, storedSize: Long, size: Long, isDeflated: Boolean, crc: Long,
  ): ByteArray
  external fun extractFile(
    descriptor: Int, offset: Long, storedSize: Long, size: Long, isDeflated: Boolean, crc: Long,
    temporary: ByteArray, destination: ByteArray,
  )
  /** 0 when the file is not valid UTF-8. Safe to call from several threads at once, like [parse]. */
  external fun parseFile(
    session: Long,
    descriptor: Int, offset: Long, storedSize: Long, size: Long, isDeflated: Boolean, crc: Long,
  ): Long

  external fun parse(session: Long, text: ByteArray): Long
  external fun freeNovel(novel: Long)
  external fun isNovel(novel: Long): Boolean
  external fun isRestorable(novel: Long): Boolean
  external fun hasStoredCover(novel: Long): Boolean
  external fun hasReadTime(novel: Long): Boolean
  external fun chapterCount(novel: Long): Int
  external fun backupId(novel: Long): Double
  external fun pluginId(novel: Long): ByteArray
  external fun path(novel: Long): ByteArray
  external fun backupChapterIds(novel: Long): DoubleArray
  external fun restoredChapterIds(novel: Long): DoubleArray

  external fun begin(session: Long)
  /** The restored novel's id, or -1 when it failed and was rolled back alone. */
  external fun write(session: Long, novel: Long): Long
  external fun commit(session: Long)
  external fun rollback(session: Long)
}

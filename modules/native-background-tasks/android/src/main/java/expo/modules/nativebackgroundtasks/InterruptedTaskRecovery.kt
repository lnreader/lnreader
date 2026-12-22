package expo.modules.nativebackgroundtasks

import androidx.room.RoomDatabase
import androidx.sqlite.db.SupportSQLiteDatabase

/**
 * Fails one-at-a-time tasks that were running when the app process was killed.
 * Nothing updates their rows, and a row that stays running blocks new tasks of
 * its type. Tasks that allow duplicates are left as they are.
 *
 * The database is opened once per process, before any worker can claim a task,
 * so every row that is running at that point was left by a dead process.
 */
internal object InterruptedTaskRecovery : RoomDatabase.Callback() {
    const val INTERRUPTED_MESSAGE = "Interrupted because the app was closed. You can start it again."

    // Repeats MULTIPLICABLE_TASKS in taskDefinitions.ts.
    val MULTIPLICABLE_TYPES = listOf("DOWNLOAD_CHAPTER", "IMPORT_EPUB", "EXPORT_EPUB", "MIGRATE_NOVEL")

    @Volatile
    var releasedTask = false
        private set

    /**
     * Killed tasks are not queued again. WorkManager starts their workers while
     * the app is still starting, when entering the foreground can be refused or
     * crash the app. Such a worker only reports a failed task.
     */
    override fun onOpen(db: SupportSQLiteDatabase) {
        val multiplicable = MULTIPLICABLE_TYPES.joinToString { "'$it'" }
        db.compileStatement(
            "UPDATE background_tasks SET state = 'failed', progressText = ?, updatedAt = ? " +
                "WHERE state = 'running' AND type NOT IN ($multiplicable)",
        ).use { statement ->
            statement.bindString(1, INTERRUPTED_MESSAGE)
            statement.bindLong(2, System.currentTimeMillis())
            releasedTask = statement.executeUpdateDelete() > 0
        }
    }
}

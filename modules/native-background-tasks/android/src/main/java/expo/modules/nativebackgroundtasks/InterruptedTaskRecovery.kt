package expo.modules.nativebackgroundtasks

import androidx.room.RoomDatabase
import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase

/**
 * Releases tasks that were running when the app process was killed. Nothing
 * updates their rows, and a row that stays running blocks new tasks of its type.
 *
 * The database is opened once per process, before any worker can claim a task,
 * so every row that is running at that point was left by a dead process.
 */
internal object InterruptedTaskRecovery : RoomDatabase.Callback() {
    const val INTERRUPTED_MESSAGE = "Interrupted because the app was closed. You can start it again."

    // Repeats MULTIPLICABLE_TASKS in taskDefinitions.ts. Paused tasks of any
    // other type would keep blocking new ones.
    private const val RESUMABLE_TYPES = "'DOWNLOAD_CHAPTER', 'IMPORT_EPUB', 'EXPORT_EPUB', 'MIGRATE_NOVEL'"

    /**
     * Killed tasks are not queued again. WorkManager starts their workers while
     * the app is still starting, when entering the foreground can be refused or
     * crash the app. Such a worker only reports a failed task.
     */
    override fun onOpen(db: SupportSQLiteDatabase) {
        val now = System.currentTimeMillis()
        db.execSQL(
            "UPDATE background_tasks SET state = 'paused', updatedAt = ? " +
                "WHERE state = 'running' AND type IN ($RESUMABLE_TYPES)",
            arrayOf<Any?>(now),
        )
        db.execSQL(
            "UPDATE background_tasks SET state = 'failed', progressText = ?, updatedAt = ? " +
                "WHERE state = 'running'",
            arrayOf<Any?>(INTERRUPTED_MESSAGE, now),
        )
    }

    /**
     * Older versions left killed tasks running for good, and their workers have
     * already finished. Clear those without continuing or reporting old work.
     */
    val MIGRATION_2_3 = object : Migration(2, 3) {
        override fun migrate(db: SupportSQLiteDatabase) {
            db.execSQL(
                "DELETE FROM background_tasks " +
                    "WHERE state = 'running' AND type NOT IN ($RESUMABLE_TYPES)",
            )
            db.execSQL("UPDATE background_tasks SET state = 'paused' WHERE state = 'running'")
        }
    }
}

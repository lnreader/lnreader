package expo.modules.nativebackgroundtasks

import androidx.sqlite.db.SupportSQLiteDatabase
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import java.lang.reflect.Proxy
import java.sql.Connection
import java.sql.DriverManager

class InterruptedTaskRecoveryTest {
    private lateinit var connection: Connection

    private val database = Proxy.newProxyInstance(
        javaClass.classLoader,
        arrayOf(SupportSQLiteDatabase::class.java),
    ) { _, method, args ->
        check(method.name == "execSQL") { "Unexpected call: ${method.name}" }
        execute(args[0] as String, *(args.getOrNull(1) as Array<*>? ?: emptyArray<Any?>()))
        null
    } as SupportSQLiteDatabase

    @Before
    fun setUp() {
        connection = DriverManager.getConnection("jdbc:sqlite::memory:")
        execute(
            "CREATE TABLE background_tasks " +
                "(id TEXT PRIMARY KEY, type TEXT, state TEXT, progressText TEXT, updatedAt INTEGER)",
        )
    }

    @After
    fun tearDown() = connection.close()

    @Test
    fun killedTasksAreReleasedByType() {
        insertAllTypes(BackgroundTaskState.RUNNING)

        InterruptedTaskRecovery.onOpen(database)

        val interrupted = "failed: ${InterruptedTaskRecovery.INTERRUPTED_MESSAGE}"
        assertEquals(
            mapOf(
                "LOCAL_RESTORE" to interrupted,
                "DRIVE_BACKUP" to interrupted,
                "UPDATE_LIBRARY" to interrupted,
                "DOWNLOAD_CHAPTER" to "paused: 1/2",
                "IMPORT_EPUB" to "paused: 1/2",
                "EXPORT_EPUB" to "paused: 1/2",
                "MIGRATE_NOVEL" to "paused: 1/2",
            ),
            tasks(),
        )
    }

    @Test
    fun tasksLeftByOlderVersionsNeitherContinueNorReport() {
        insertAllTypes(BackgroundTaskState.RUNNING)

        InterruptedTaskRecovery.MIGRATION_2_3.migrate(database)
        InterruptedTaskRecovery.onOpen(database)

        assertEquals(
            listOf("DOWNLOAD_CHAPTER", "IMPORT_EPUB", "EXPORT_EPUB", "MIGRATE_NOVEL")
                .associateWith { "paused: 1/2" },
            tasks(),
        )
    }

    @Test
    fun tasksThatWereNotRunningAreUnchanged() {
        listOf("queued", "paused", "succeeded", "failed", "cancelled").forEach { state ->
            execute("DELETE FROM background_tasks")
            insertAllTypes(state)
            val before = tasks()

            InterruptedTaskRecovery.MIGRATION_2_3.migrate(database)
            InterruptedTaskRecovery.onOpen(database)

            assertEquals(before, tasks())
        }
    }

    private fun insertAllTypes(state: String) = listOf(
        "LOCAL_RESTORE", "DRIVE_BACKUP", "UPDATE_LIBRARY",
        "DOWNLOAD_CHAPTER", "IMPORT_EPUB", "EXPORT_EPUB", "MIGRATE_NOVEL",
    ).forEach { type ->
        execute("INSERT INTO background_tasks VALUES (?, ?, ?, '1/2', 0)", type, type, state)
    }

    private fun execute(sql: String, vararg args: Any?) {
        connection.prepareStatement(sql).use { statement ->
            args.forEachIndexed { index, value -> statement.setObject(index + 1, value) }
            statement.execute()
        }
    }

    private fun tasks(): Map<String, String> = connection.createStatement().use { statement ->
        val rows = statement.executeQuery("SELECT type, state, progressText FROM background_tasks")
        buildMap { while (rows.next()) put(rows.getString(1), "${rows.getString(2)}: ${rows.getString(3)}") }
    }
}

package expo.modules.nativebackgroundtasks

import androidx.sqlite.db.SupportSQLiteDatabase
import androidx.sqlite.db.SupportSQLiteStatement
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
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
        check(method.name == "compileStatement") { "Unexpected call: ${method.name}" }
        statement(args[0] as String)
    } as SupportSQLiteDatabase

    private fun statement(sql: String): SupportSQLiteStatement {
        val prepared = connection.prepareStatement(sql)
        return Proxy.newProxyInstance(
            javaClass.classLoader,
            arrayOf(SupportSQLiteStatement::class.java),
        ) { _, method, args ->
            when (method.name) {
                "bindString", "bindLong" -> prepared.setObject(args[0] as Int, args[1])
                "executeUpdateDelete" -> prepared.executeUpdate()
                "close" -> prepared.close()
                else -> error("Unexpected call: ${method.name}")
            }
        } as SupportSQLiteStatement
    }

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
    fun onlyKilledOneAtATimeTasksFail() {
        insertAllTypes(BackgroundTaskState.RUNNING)

        InterruptedTaskRecovery.onOpen(database)

        val interrupted = "failed: ${InterruptedTaskRecovery.INTERRUPTED_MESSAGE}"
        assertEquals(
            mapOf(
                "LOCAL_RESTORE" to interrupted,
                "DRIVE_BACKUP" to interrupted,
                "UPDATE_LIBRARY" to interrupted,
                "DOWNLOAD_CHAPTER" to "running: 1/2",
                "IMPORT_EPUB" to "running: 1/2",
                "EXPORT_EPUB" to "running: 1/2",
                "MIGRATE_NOVEL" to "running: 1/2",
            ),
            tasks(),
        )
        assertTrue(InterruptedTaskRecovery.releasedTask)
    }

    @Test
    fun tasksThatWereNotRunningAreUnchanged() {
        listOf("queued", "paused", "succeeded", "failed", "cancelled").forEach { state ->
            execute("DELETE FROM background_tasks")
            insertAllTypes(state)
            val before = tasks()

            InterruptedTaskRecovery.onOpen(database)

            assertEquals(before, tasks())
            assertFalse(InterruptedTaskRecovery.releasedTask)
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

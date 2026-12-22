package expo.modules.nativebackgroundtasks

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DownloadRecoveryTest {
    private val row = BackgroundTaskEntity(
        id = "task",
        type = "DOWNLOAD_CHAPTER",
        payload = "{}",
        title = "Example",
        description = "",
        queueName = "example",
        state = BackgroundTaskState.RUNNING,
        progress = 0.5,
        progressText = "",
        checkpoint = """{"nextIndex":4,"translationIndex":1}""",
        attempt = 1,
        workId = "worker",
        createdAt = 0,
        updatedAt = 0,
    )

    @Test
    fun onlyTheOriginalWorkerMayRecoverAnInterruptedDownload() {
        assertTrue(row.canReclaim("worker"))
        assertTrue(row.copy(type = "TRANSLATE_NOVEL").canReclaim("worker"))
        assertFalse(row.canReclaim("other"))
        assertFalse(row.copy(type = "LOCAL_RESTORE").canReclaim("worker"))
        for (state in listOf("paused", "cancelled", "succeeded", "failed", "queued")) {
            assertFalse(row.copy(state = state).canReclaim("worker"))
        }
        TaskExecutionRegistry.register(row.id, 1)
        try {
            assertFalse(row.canReclaim("worker"))
        } finally {
            TaskExecutionRegistry.cancel(row.id, 1)
        }
        assertTrue(row.canReclaim("worker"))
    }

    @Test
    fun lateCallbacksCannotFinishOrCancelTheReplacementWorker() = runBlocking {
        val old = TaskExecutionRegistry.register(row.id, 1)
        TaskExecutionRegistry.cancel(row.id, 1)
        assertTrue(old.isCancelled)
        val current = TaskExecutionRegistry.register(row.id, 2)
        try {
            TaskExecutionRegistry.complete(row.id, 1, TaskExecutionResult.Success)
            TaskExecutionRegistry.cancel(row.id, 1)
            assertTrue(current.isActive)
            TaskExecutionRegistry.complete(row.id, 2, TaskExecutionResult.Success)
            assertTrue(current.isCompleted)
            assertEquals(TaskExecutionResult.Success, current.await())
        } finally {
            TaskExecutionRegistry.cancel(row.id, 2)
        }
    }
}

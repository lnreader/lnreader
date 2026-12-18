package expo.modules.nativebackgroundtasks

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import androidx.room.Transaction

data class BackgroundTaskSummary(
    val id: String,
    val type: String,
    val title: String,
    val description: String,
    val state: String,
    val progress: Double?,
    val progressText: String?,
    val attempt: Int,
    val createdAt: Long,
    val updatedAt: Long,
)

@Dao
interface BackgroundTaskDao {
    @Insert(onConflict = OnConflictStrategy.ABORT)
    suspend fun insert(task: BackgroundTaskEntity)

    @Query(
        "SELECT id, type, title, description, state, progress, progressText, " +
            "attempt, createdAt, updatedAt " +
            "FROM background_tasks " +
            "WHERE state IN ('queued', 'running', 'paused') ORDER BY createdAt ASC",
    )
    suspend fun getActive(): List<BackgroundTaskSummary>

    @Query(
        "DELETE FROM background_tasks " +
            "WHERE state IN ('succeeded', 'failed', 'cancelled') " +
            "AND updatedAt < :cutoff",
    )
    suspend fun deleteOldTerminal(cutoff: Long)

    @Query("DELETE FROM background_tasks WHERE id = :id AND state = :state")
    suspend fun deleteIfState(id: String, state: String): Int

    @Query("SELECT * FROM background_tasks WHERE id = :id LIMIT 1")
    suspend fun get(id: String): BackgroundTaskEntity?

    @Query("SELECT state FROM background_tasks WHERE id = :id")
    suspend fun getState(id: String): String?

    @Query("SELECT * FROM background_tasks WHERE type = :type AND state IN ('queued', 'running', 'paused') LIMIT 1")
    suspend fun getActiveByType(type: String): BackgroundTaskEntity?

    @Query("SELECT * FROM background_tasks WHERE queueName = :queueName AND state = 'queued' ORDER BY createdAt ASC")
    suspend fun getQueuedByQueueName(queueName: String): List<BackgroundTaskEntity>

    @Query(
        "UPDATE background_tasks SET state = 'paused', updatedAt = :updatedAt " +
            "WHERE id = :id AND state IN ('queued', 'running')",
    )
    suspend fun markPaused(id: String, updatedAt: Long): Int

    @Query(
        "UPDATE background_tasks SET state = 'queued', updatedAt = :updatedAt " +
            "WHERE id = :id AND state = 'paused'",
    )
    suspend fun markQueued(id: String, updatedAt: Long): Int

    @Query(
        "UPDATE background_tasks SET state = 'cancelled', updatedAt = :updatedAt " +
            "WHERE id = :id AND state IN ('queued', 'running', 'paused')",
    )
    suspend fun markCancelled(id: String, updatedAt: Long): Int

    @Query("UPDATE background_tasks SET state = :state, updatedAt = :updatedAt WHERE id = :id AND state = 'running' AND attempt = :attempt")
    suspend fun finishRunning(id: String, state: String, updatedAt: Long, attempt: Int): Int

    @Query(
        "UPDATE background_tasks " +
            "SET state = :state, progress = :progress, progressText = :progressText, updatedAt = :updatedAt " +
            "WHERE id = :id AND state = 'running' AND attempt = :attempt",
    )
    suspend fun finishRunningWithProgress(
        id: String,
        state: String,
        progress: Double?,
        progressText: String?,
        updatedAt: Long,
        attempt: Int,
    ): Int

    @Query("SELECT COUNT(*) FROM background_tasks WHERE type = :type AND state = 'running'")
    suspend fun countRunningByType(type: String): Int

    @Query("SELECT COUNT(*) FROM background_tasks WHERE queueName IN (:queueNames) AND state = 'running'")
    suspend fun countRunningByQueues(queueNames: List<String>): Int

    @Query(
        "SELECT EXISTS(" +
            "SELECT 1 FROM background_tasks " +
            "WHERE queueName IN (:queueNames) " +
            "AND state IN ('queued', 'running', 'paused') " +
            "AND (createdAt < :createdAt OR (createdAt = :createdAt AND id < :id))" +
            ")",
    )
    suspend fun hasEarlierActiveInQueues(
        queueNames: List<String>,
        createdAt: Long,
        id: String,
    ): Boolean

    @Query(
        "UPDATE background_tasks " +
            "SET state = :state, attempt = attempt + 1, updatedAt = :updatedAt " +
            "WHERE id = :id AND state = 'queued'",
    )
    suspend fun markRunning(id: String, state: String, updatedAt: Long): Int

    @Query(
        "UPDATE background_tasks SET attempt = attempt + 1, updatedAt = :updatedAt " +
            "WHERE id = :id AND workId = :workId AND state = 'running'",
    )
    suspend fun reclaimRunning(id: String, workId: String, updatedAt: Long): Int

    @Query(
        "UPDATE background_tasks SET state = 'queued', progressText = NULL, updatedAt = :updatedAt " +
            "WHERE id = :id AND workId = :workId AND attempt = :attempt AND state = 'running'",
    )
    suspend fun requeueInterrupted(id: String, workId: String, attempt: Int, updatedAt: Long): Int

    @Transaction
    suspend fun tryMarkRunning(
        id: String,
        state: String,
        updatedAt: Long,
        maxConcurrentDownloads: Int,
        workId: String,
    ): Int {
        val task = get(id) ?: return 0
        if (task.workId != workId) return 0
        // After process death WorkManager restarts the same request, while
        // Room still holds its running row and last committed checkpoint.
        if (task.canReclaim(workId)) {
            return reclaimRunning(id, workId, updatedAt)
        }
        if (task.state != BackgroundTaskState.QUEUED) return 0

        if (
            task.type == "DOWNLOAD_CHAPTER" &&
            countRunningByType("DOWNLOAD_CHAPTER") >= maxConcurrentDownloads
        ) {
            return 0
        }

        if (task.queueName in BackgroundTaskScheduler.BACKUP_QUEUES) {
            if (countRunningByQueues(BackgroundTaskScheduler.BACKUP_QUEUES) > 0) {
                return 0
            }
            // Restores never overtake an earlier backup/restore so an offline
            // remote backup won't later upload the restored state.
            if (
                task.type.endsWith("_RESTORE") &&
                hasEarlierActiveInQueues(
                    BackgroundTaskScheduler.BACKUP_QUEUES,
                    task.createdAt,
                    task.id,
                )
            ) {
                return 0
            }
        }

        return markRunning(id, state, updatedAt)
    }

    @Query("UPDATE background_tasks SET progress = :progress, progressText = :progressText, updatedAt = :updatedAt WHERE id = :id AND state = 'running' AND attempt = :attempt")
    suspend fun updateProgress(id: String, progress: Double?, progressText: String?, updatedAt: Long, attempt: Int): Int

    @Query("UPDATE background_tasks SET checkpoint = :checkpoint, updatedAt = :updatedAt WHERE id = :id AND state = 'running' AND attempt = :attempt")
    suspend fun updateCheckpoint(id: String, checkpoint: String?, updatedAt: Long, attempt: Int): Int

    @Query("UPDATE background_tasks SET workId = :workId, updatedAt = :updatedAt WHERE id = :id")
    suspend fun assignWork(id: String, workId: String, updatedAt: Long)
}

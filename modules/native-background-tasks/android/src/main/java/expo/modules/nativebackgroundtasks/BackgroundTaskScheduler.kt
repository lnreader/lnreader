package expo.modules.nativebackgroundtasks

import android.content.Context
import android.net.Uri
import android.provider.DocumentsContract
import androidx.work.BackoffPolicy
import androidx.work.Data
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkInfo
import androidx.work.await
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.first
import java.util.UUID
import java.util.concurrent.TimeUnit

object BackgroundTaskScheduler {
    const val TASK_ID = "taskId"
    const val ATTEMPT = "attempt"

    suspend fun enqueue(context: Context, taskId: String): UUID {
        val task = BackgroundTaskDatabase.get(context).tasks().get(taskId)
            ?: throw IllegalArgumentException("Unknown background task: $taskId")
        val requestBuilder = OneTimeWorkRequestBuilder<LNReaderTaskWorker>()
            .setInputData(Data.Builder().putString(TASK_ID, taskId).build())
            .addTag(taskId)
        if (task.type in NETWORK_TASKS) {
            requestBuilder.setConstraints(
                Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build(),
            )
        }
        if (task.queueName in BACKUP_QUEUES) {
            requestBuilder.setBackoffCriteria(BackoffPolicy.LINEAR, 30, TimeUnit.SECONDS)
        }
        val request = requestBuilder.build()
        BackgroundTaskDatabase.get(context).tasks()
            .assignWork(taskId, request.id.toString(), System.currentTimeMillis())
        WorkManager.getInstance(context).enqueueUniqueWork(
            task.queueName,
            ExistingWorkPolicy.APPEND_OR_REPLACE,
            request,
        )
        return request.id
    }

    // Check Room against WorkManager on app startup/resume. Never enqueue a
    // second copy of work already waiting for network or Android's scheduler.
    suspend fun reconcileDownloads(context: Context, dao: BackgroundTaskDao) {
        val manager = WorkManager.getInstance(context)
        for (row in dao.getActive()) {
            if (row.state != BackgroundTaskState.RUNNING ||
                (row.type != "DOWNLOAD_CHAPTER" && row.type != "TRANSLATE_NOVEL") ||
                TaskExecutionRegistry.isActive(row.id)
            ) continue
            val task = dao.get(row.id) ?: continue
            val workId = task.workId ?: continue
            val info = try {
                manager.getWorkInfoByIdFlow(UUID.fromString(workId)).first()
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                // Unknown scheduler state is not evidence that the work stopped.
                android.util.Log.w("LNReaderTasks", "Unable to check work status", error)
                continue
            }
            if (info?.state == WorkInfo.State.RUNNING || TaskExecutionRegistry.isActive(row.id)) continue
            if (dao.requeueInterrupted(row.id, workId, row.attempt, System.currentTimeMillis()) == 0) continue
            if (info == null || info.state.isFinished) enqueue(context, row.id)
        }
    }

    suspend fun cancel(context: Context, taskId: String, isRunning: Boolean) {
        // A queued worker must finish as a no-op so WorkManager does not cancel
        // every task chained after it.
        if (!isRunning) return

        val dao = BackgroundTaskDatabase.get(context).tasks()
        // The running worker may delete the row as it consumes cancellation.
        // Capture the queue before cancelling that worker.
        val queueName = dao.get(taskId)?.queueName ?: return
        WorkManager.getInstance(context).cancelAllWorkByTag(taskId).await()
        // Cancelling running work also cancels its dependents, so rebuild the
        // remaining queue after the worker has stopped.
        dao.getQueuedByQueueName(queueName).forEach { enqueue(context, it.id) }
    }

    suspend fun enqueueLibraryUpdate(
        context: Context,
        title: String,
        description: String,
    ): UUID? {
        val dao = BackgroundTaskDatabase.get(context).tasks()
        if (dao.getActiveByType(LIBRARY_UPDATE_TASK_TYPE) != null) {
            return null
        }

        val now = System.currentTimeMillis()
        val task = BackgroundTaskEntity(
            id = UUID.randomUUID().toString(),
            type = LIBRARY_UPDATE_TASK_TYPE,
            payload = """{"name":"$LIBRARY_UPDATE_TASK_TYPE"}""",
            title = title,
            description = description,
            queueName = "lnreader-background-task:task:$LIBRARY_UPDATE_TASK_TYPE",
            state = BackgroundTaskState.QUEUED,
            progress = null,
            progressText = null,
            checkpoint = null,
            attempt = 0,
            workId = null,
            createdAt = now,
            updatedAt = now,
        )
        dao.insert(task)
        return enqueue(context, task.id)
    }

    suspend fun enqueueAutomaticBackup(
        context: Context,
        title: String,
        description: String,
        directoryUri: String?,
    ): UUID? {
        val dao = BackgroundTaskDatabase.get(context).tasks()
        if (dao.getActiveByType(LOCAL_BACKUP_TASK_TYPE) != null) {
            return null
        }

        val filename = "lnreader_backup_${System.currentTimeMillis()}.zip"
        val destination = if (directoryUri != null) {
            val treeUri = Uri.parse(directoryUri)
            val documentId = DocumentsContract.getTreeDocumentId(treeUri)
            val parentUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, documentId)
            DocumentsContract.createDocument(
                context.contentResolver,
                parentUri,
                "application/zip",
                filename,
            )?.toString() ?: throw IllegalStateException(
                "Could not create a backup in the selected directory",
            )
        } else {
            val backupDirectory = context.getExternalFilesDir(null)?.resolve("Backups")
                ?: throw IllegalStateException("External files directory is unavailable")
            if (!backupDirectory.exists() && !backupDirectory.mkdirs()) {
                throw IllegalStateException("Could not create automatic backup directory")
            }
            backupDirectory.resolve(filename).absolutePath
        }
        val escapedDestination = destination
            .replace("\\", "\\\\")
            .replace("\"", "\\\"")
        val now = System.currentTimeMillis()
        val task = BackgroundTaskEntity(
            id = UUID.randomUUID().toString(),
            type = LOCAL_BACKUP_TASK_TYPE,
            payload = """{"name":"$LOCAL_BACKUP_TASK_TYPE","data":{"destinationUri":"$escapedDestination","automatic":true}}""",
            title = title,
            description = description,
            queueName = LOCAL_BACKUP_QUEUE,
            state = BackgroundTaskState.QUEUED,
            progress = null,
            progressText = null,
            checkpoint = null,
            attempt = 0,
            workId = null,
            createdAt = now,
            updatedAt = now,
        )
        dao.insert(task)
        return enqueue(context, task.id)
    }

    private val NETWORK_TASKS = setOf(
        LIBRARY_UPDATE_TASK_TYPE,
        "DRIVE_BACKUP",
        "DRIVE_RESTORE",
        "SELF_HOST_BACKUP",
        "SELF_HOST_RESTORE",
        "WEBDAV_BACKUP",
        "WEBDAV_RESTORE",
        "S3_BACKUP",
        "S3_RESTORE",
        "MIGRATE_NOVEL",
        "DOWNLOAD_CHAPTER",
        "TRANSLATE_NOVEL",
    )

    private const val LIBRARY_UPDATE_TASK_TYPE = "UPDATE_LIBRARY"
    private const val LOCAL_BACKUP_TASK_TYPE = "LOCAL_BACKUP"

    const val LOCAL_BACKUP_QUEUE = "lnreader-background-task:backup:local"
    const val REMOTE_BACKUP_QUEUE = "lnreader-background-task:backup:remote"
    val BACKUP_QUEUES = listOf(LOCAL_BACKUP_QUEUE, REMOTE_BACKUP_QUEUE)
}

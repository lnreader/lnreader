package expo.modules.nativebackgroundtasks

import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import androidx.work.CoroutineWorker
import androidx.work.ForegroundInfo
import androidx.work.WorkerParameters
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

class LNReaderTaskWorker(
    appContext: Context,
    workerParams: WorkerParameters,
) : CoroutineWorker(appContext, workerParams) {
    override suspend fun doWork(): Result {
        val taskId = inputData.getString(BackgroundTaskScheduler.TASK_ID) ?: return Result.failure()
        val dao = BackgroundTaskDatabase.get(applicationContext).tasks()
        val task = dao.get(taskId) ?: return Result.success()
        if (task.workId != id.toString()) return Result.success()
        if (task.state == BackgroundTaskState.CANCELLED) {
            consumeCancellation(dao, taskId)
            return Result.success()
        }
        if (task.state == BackgroundTaskState.PAUSED) {
            return Result.success()
        }

        val claimed = dao.tryMarkRunning(
            taskId,
            BackgroundTaskState.RUNNING,
            System.currentTimeMillis(),
            MAX_CONCURRENT_DOWNLOADS,
            id.toString(),
        )
        if (claimed == 0) {
            val current = dao.get(taskId)
            if (current == null || current.workId != id.toString()) return Result.success()
            return when (current.state) {
                BackgroundTaskState.QUEUED -> Result.retry()
                BackgroundTaskState.RUNNING -> if (current.resumable) Result.retry() else Result.success()
                BackgroundTaskState.CANCELLED -> {
                    consumeCancellation(dao, taskId)
                    Result.success()
                }
                else -> Result.success()
            }
        }
        val runningTask = dao.get(taskId) ?: return Result.success()
        if (runningTask.state != BackgroundTaskState.RUNNING) {
            if (runningTask.state == BackgroundTaskState.CANCELLED) {
                consumeCancellation(dao, taskId)
            }
            return Result.success()
        }

        val attempt = runningTask.attempt
        return try {
            val execution = TaskExecutionRegistry.register(taskId, attempt)
            // Promotion can itself fail or be cancelled after the row was claimed.
            setForeground(createForegroundInfo(runningTask))
            applicationContext.startService(
                Intent(applicationContext, LNReaderHeadlessTaskService::class.java).apply {
                    putExtra(BackgroundTaskScheduler.TASK_ID, runningTask.id)
                    putExtra(BackgroundTaskScheduler.ATTEMPT, attempt)
                },
            )

            when (val executionResult = awaitExecution(runningTask, dao, execution)) {
                TaskExecutionResult.Success -> {
                    if (dao.finishRunning(taskId, BackgroundTaskState.SUCCEEDED, System.currentTimeMillis(), attempt) > 0) {
                        postOwnedTerminal(taskId, dao, BackgroundTaskState.SUCCEEDED)
                    } else {
                        resultAfterLostOwnership(taskId, dao)
                    }
                    Result.success()
                }
                is TaskExecutionResult.Failure -> {
                    if (executionResult.shouldRetry) {
                        if (dao.finishRunning(taskId, BackgroundTaskState.QUEUED, System.currentTimeMillis(), attempt) > 0) {
                            Result.retry()
                        } else {
                            resultAfterLostOwnership(taskId, dao)
                        }
                    } else if (
                        dao.finishRunningWithProgress(
                            taskId, BackgroundTaskState.FAILED, null, executionResult.error, System.currentTimeMillis(), attempt,
                        ) > 0
                    ) {
                        postOwnedTerminal(taskId, dao, BackgroundTaskState.FAILED)
                        Result.success()
                    } else {
                        resultAfterLostOwnership(taskId, dao)
                    }
                }
            }
        } catch (error: CancellationException) {
            withContext(NonCancellable) {
                if (runningTask.resumable) {
                    NativeBackgroundTasksModule.emitInterruption(taskId, "retry", attempt)
                }
                when (dao.get(taskId)?.state) {
                    BackgroundTaskState.CANCELLED -> consumeCancellation(dao, taskId)
                    BackgroundTaskState.RUNNING -> dao.finishRunning(
                        taskId,
                        BackgroundTaskState.QUEUED,
                        System.currentTimeMillis(),
                        attempt,
                    )
                    else -> Unit
                }
            }
            throw error
        } catch (error: Exception) {
            val now = System.currentTimeMillis()
            val message = error.message ?: error.javaClass.simpleName
            if (runningTask.resumable && runAttemptCount < MAX_RETRIES &&
                dao.finishRunningWithProgress(taskId, BackgroundTaskState.QUEUED, runningTask.progress, message, now, attempt) > 0
            ) {
                NativeBackgroundTasksModule.emitInterruption(taskId, "retry", attempt)
                return Result.retry()
            }
            if (
                dao.finishRunningWithProgress(
                    taskId,
                    BackgroundTaskState.FAILED,
                    null,
                    message,
                    now,
                    attempt,
                ) > 0
            ) {
                postOwnedTerminal(taskId, dao, BackgroundTaskState.FAILED)
                // The failure has been reported. Don't fail every dependent
                // work request in the same download queue.
                if (runningTask.resumable) Result.success() else Result.failure()
            } else {
                when (dao.get(taskId)?.state) {
                    BackgroundTaskState.CANCELLED -> {
                        consumeCancellation(dao, taskId)
                        Result.success()
                    }
                    BackgroundTaskState.PAUSED -> Result.success()
                    else -> Result.failure()
                }
            }
        } finally {
            TaskExecutionRegistry.cancel(taskId, attempt)
        }
    }

    private suspend fun awaitExecution(
        task: BackgroundTaskEntity,
        dao: BackgroundTaskDao,
        execution: Deferred<TaskExecutionResult>,
    ): TaskExecutionResult {
        if (!task.resumable) return execution.await()
        // A dead JS runtime cannot settle its promise. Use progress/checkpoint
        // writes as a heartbeat, and never retry a pause or explicit cancel.
        while (true) {
            withTimeoutOrNull(60_000L) { execution.await() }?.let { return it }
            val current = dao.get(task.id)
            if (current?.state != BackgroundTaskState.RUNNING || current.attempt != task.attempt) {
                return TaskExecutionResult.Failure("Task interrupted", false)
            }
            if (System.currentTimeMillis() - current.updatedAt >= STALL_MS) {
                val retry = runAttemptCount < MAX_RETRIES
                NativeBackgroundTasksModule.emitInterruption(task.id, if (retry) "retry" else "cancel", task.attempt)
                return TaskExecutionResult.Failure("No download progress for five minutes", retry)
            }
        }
    }

    private suspend fun resultAfterLostOwnership(
        taskId: String,
        dao: BackgroundTaskDao,
    ): Result {
        return when (dao.get(taskId)?.state) {
            BackgroundTaskState.CANCELLED -> {
                consumeCancellation(dao, taskId)
                Result.success()
            }
            BackgroundTaskState.PAUSED -> {
                dao.get(taskId)?.let { TaskNotificationFactory.update(applicationContext, it) }
                Result.success()
            }
            else -> Result.success()
        }
    }

    private suspend fun postOwnedTerminal(
        taskId: String,
        dao: BackgroundTaskDao,
        state: String,
    ) {
        val terminalTask = dao.get(taskId) ?: return
        if (terminalTask.state != state) return
        TaskNotificationFactory.postTerminal(applicationContext, terminalTask)
        dao.deleteIfState(taskId, state)
    }

    private suspend fun consumeCancellation(dao: BackgroundTaskDao, taskId: String) {
        if (dao.deleteIfState(taskId, BackgroundTaskState.CANCELLED) > 0) {
            TaskNotificationFactory.dismiss(applicationContext, taskId)
        }
    }

    private fun createForegroundInfo(task: BackgroundTaskEntity): ForegroundInfo {
        val id = TaskNotificationFactory.notificationId(task.id)
        val notification = TaskNotificationFactory.build(applicationContext, task)
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ForegroundInfo(id, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            ForegroundInfo(id, notification)
        }
    }

    companion object {
        private const val MAX_CONCURRENT_DOWNLOADS = 3
        private const val MAX_RETRIES = 3
        private const val STALL_MS = 5 * 60_000L
    }
}

package expo.modules.nativebackgroundtasks

import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.modules.core.DeviceEventManagerModule
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import java.lang.ref.WeakReference
import java.util.UUID

class NativeBackgroundTasksModule : Module() {
    private var observedNetwork: ConnectivityManager? = null
    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) {
            sendEvent("InternetChanged", mapOf("available" to capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)))
        }

        override fun onLost(network: Network) {
            sendEvent("InternetChanged", mapOf("available" to false))
        }
    }

    private fun stopObservingNetwork() {
        observedNetwork?.unregisterNetworkCallback(networkCallback)
        observedNetwork = null
    }

    private val dao by lazy {
        BackgroundTaskDatabase.get(appContext.reactContext!!).tasks()
    }

    override fun definition() = ModuleDefinition {
        Name("NativeBackgroundTasks")

        Events("InternetChanged")

        AsyncFunction("isInternetAvailable") {
            val manager = requireNotNull(appContext.reactContext).getSystemService(ConnectivityManager::class.java)
            manager.getNetworkCapabilities(manager.activeNetwork)
                ?.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) == true
        }

        OnStartObserving("InternetChanged") {
            val manager = requireNotNull(appContext.reactContext).getSystemService(ConnectivityManager::class.java)
            manager.registerDefaultNetworkCallback(networkCallback)
            observedNetwork = manager
        }

        OnStopObserving("InternetChanged") { stopObservingNetwork() }

        // The worker already owns foreground execution. Its pacing must not
        // depend on animation frames when the activity is hidden.
        AsyncFunction("waitForDelay") Coroutine { milliseconds: Double ->
            delay(milliseconds.toLong().coerceIn(0L, 60_000L))
        }

        OnCreate {
            appContext.reactContext?.let { reactContextRef = WeakReference(it as ReactApplicationContext) }
        }

        OnDestroy {
            stopObservingNetwork()
            reactContextRef?.clear()
            reactContextRef = null
        }

        AsyncFunction("enqueue") { type: String, payload: String, title: String, description: String, allowsDuplicates: Boolean, queueName: String ->
            runBlocking(Dispatchers.IO) {
                if (!allowsDuplicates) {
                    dao.getActiveByType(type)?.let { return@runBlocking it.id }
                }
                val now = System.currentTimeMillis()
                val task = BackgroundTaskEntity(
                    id = UUID.randomUUID().toString(),
                    type = type,
                    payload = payload,
                    title = title,
                    description = description,
                    queueName = queueName,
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
                BackgroundTaskScheduler.enqueue(appContext.reactContext!!, task.id)
                task.id
            }
        }

        AsyncFunction("getTasks") {
            runBlocking(Dispatchers.IO) {
                dao.deleteOldTerminal(
                    System.currentTimeMillis() - TERMINAL_TASK_RETENTION_MS,
                )
                BackgroundTaskScheduler.reconcileDownloads(appContext.reactContext!!, dao)
                dao.getActive().map(::toSummary)
            }
        }

        AsyncFunction("getTask") { taskId: String ->
            runBlocking(Dispatchers.IO) {
                dao.get(taskId)?.let(::toRecord)
            }
        }

        AsyncFunction("pause") { taskId: String ->
            runBlocking(Dispatchers.IO) {
                requireTask(taskId)
                if (dao.markPaused(taskId, System.currentTimeMillis()) > 0) {
                    if (TaskExecutionRegistry.isActive(taskId)) {
                        emitInterruption(taskId, "pause")
                    }
                    dao.get(taskId)?.let { TaskNotificationFactory.update(appContext.reactContext!!, it) }
                }
            }
        }

        AsyncFunction("resume") { taskId: String ->
            runBlocking(Dispatchers.IO) {
                requireTask(taskId)
                if (TaskExecutionRegistry.isActive(taskId)) {
                    throw IllegalStateException("Task is still pausing; try resuming again shortly")
                }
                if (dao.markQueued(taskId, System.currentTimeMillis()) > 0) {
                    BackgroundTaskScheduler.enqueue(appContext.reactContext!!, taskId)
                }
            }
        }

        AsyncFunction("cancel") { taskId: String ->
            runBlocking(Dispatchers.IO) {
                val task = requireTask(taskId)
                val isRunning = task.state == BackgroundTaskState.RUNNING ||
                    TaskExecutionRegistry.isActive(taskId)
                if (dao.markCancelled(taskId, System.currentTimeMillis()) == 0) {
                    TaskNotificationFactory.dismiss(appContext.reactContext!!, taskId)
                    return@runBlocking
                }
                if (isRunning) {
                    emitInterruption(taskId, "cancel")
                }
                BackgroundTaskScheduler.cancel(appContext.reactContext!!, taskId, isRunning)
                TaskNotificationFactory.dismiss(appContext.reactContext!!, taskId)
                if (!isRunning && task.state != BackgroundTaskState.QUEUED) {
                    dao.deleteIfState(taskId, BackgroundTaskState.CANCELLED)
                }
            }
        }

        AsyncFunction("updateProgress") { taskId: String, progress: Double, progressText: String, attempt: Int ->
            runBlocking(Dispatchers.IO) {
                val updated = dao.updateProgress(
                    taskId,
                    progress.takeUnless { it < 0 },
                    progressText.ifEmpty { null },
                    System.currentTimeMillis(),
                    attempt,
                )
                if (updated > 0) {
                    dao.get(taskId)?.let { TaskNotificationFactory.update(appContext.reactContext!!, it) }
                }
            }
        }

        AsyncFunction("updateCheckpoint") { taskId: String, checkpoint: String, attempt: Int ->
            runBlocking(Dispatchers.IO) {
                check(dao.updateCheckpoint(taskId, checkpoint, System.currentTimeMillis(), attempt) > 0) {
                    "Download attempt is no longer running"
                }
            }
        }

        AsyncFunction("postWarning") Coroutine { taskId: String, title: String, message: String ->
            val context = requireNotNull(appContext.reactContext).applicationContext
            if (dao.getState(taskId) in BackgroundTaskState.active) {
                TaskNotificationFactory.postWarning(context, taskId, title, message)
                // Cancellation can dismiss the warning between the state check and posting it.
                if (dao.getState(taskId) !in BackgroundTaskState.active) {
                    TaskNotificationFactory.dismissWarning(context, taskId)
                }
            }
        }

        AsyncFunction("complete") { taskId: String, completionText: String, attempt: Int ->
            runBlocking(Dispatchers.IO) {
                val now = System.currentTimeMillis()
                dao.updateProgress(taskId, null, completionText, now, attempt)
                TaskExecutionRegistry.complete(taskId, attempt, TaskExecutionResult.Success)
            }
        }

        AsyncFunction("fail") { taskId: String, error: String, shouldRetry: Boolean, attempt: Int ->
            runBlocking(Dispatchers.IO) {
                val progress = if (shouldRetry) dao.get(taskId)?.progress else null
                dao.updateProgress(taskId, progress, error, System.currentTimeMillis(), attempt)
                TaskExecutionRegistry.complete(taskId, attempt, TaskExecutionResult.Failure(error, shouldRetry))
            }
        }

        AsyncFunction("scheduleLibraryUpdates") { intervalHours: Long, title: String, description: String ->
            LibraryUpdateScheduler.schedule(
                appContext.reactContext!!,
                intervalHours,
                title,
                description,
            )
        }

        AsyncFunction("cancelLibraryUpdates") {
            LibraryUpdateScheduler.cancel(appContext.reactContext!!)
        }

        AsyncFunction("scheduleAutomaticBackups") { intervalHours: Long, title: String, description: String, directoryUri: String ->
            AutomaticBackupScheduler.schedule(
                appContext.reactContext!!,
                intervalHours,
                title,
                description,
                directoryUri.ifEmpty { null },
            )
        }

        AsyncFunction("cancelAutomaticBackups") {
            AutomaticBackupScheduler.cancel(appContext.reactContext!!)
        }
    }

    private suspend fun requireTask(taskId: String): BackgroundTaskEntity =
        dao.get(taskId) ?: throw IllegalArgumentException("Unknown background task: $taskId")

    private fun toSummary(task: BackgroundTaskSummary): Map<String, Any?> = mapOf(
        "id" to task.id,
        "type" to task.type,
        "title" to task.title,
        "description" to task.description,
        "state" to task.state,
        "progress" to task.progress,
        "progressText" to task.progressText,
        "attempt" to task.attempt,
        "createdAt" to task.createdAt.toDouble(),
        "updatedAt" to task.updatedAt.toDouble(),
    )

    private fun toRecord(task: BackgroundTaskEntity): Map<String, Any?> = mapOf(
        "id" to task.id,
        "type" to task.type,
        "title" to task.title,
        "description" to task.description,
        "state" to task.state,
        "progress" to task.progress,
        "progressText" to task.progressText,
        "attempt" to task.attempt,
        "createdAt" to task.createdAt.toDouble(),
        "updatedAt" to task.updatedAt.toDouble(),
        "payload" to task.payload,
        "checkpoint" to task.checkpoint,
    )

    companion object {
        private const val TERMINAL_TASK_RETENTION_MS = 24 * 60 * 60 * 1000L
        @Volatile
        private var reactContextRef: WeakReference<ReactApplicationContext>? = null

        fun emitInterruption(taskId: String, action: String, attempt: Int? = null) {
            try {
                reactContextRef?.get()?.takeIf { it.hasActiveReactInstance() }?.let { ctx ->
                    ctx.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                        ?.emit("LNReaderTaskInterrupted", Arguments.createMap().apply {
                            putString("taskId", taskId)
                            putString("action", action)
                            attempt?.let { putInt("attempt", it) }
                        })
                }
            } catch (error: RuntimeException) {
                // The runtime may be torn down between the active check and emission.
                // The worker must still persist its state if no listener survives.
                android.util.Log.w("LNReaderTasks", "Unable to notify JS of interruption", error)
            }
        }
    }
}

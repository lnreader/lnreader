package expo.modules.nativebackgroundtasks

import android.content.Intent
import android.os.Bundle
import com.facebook.react.HeadlessJsTaskService
import com.facebook.react.bridge.Arguments
import com.facebook.react.jstasks.HeadlessJsTaskConfig

class LNReaderHeadlessTaskService : HeadlessJsTaskService() {
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val startMode = super.onStartCommand(intent, flags, startId)
        // The default redelivers the intent after the process is killed, which
        // would run a released task again without a worker that owns it.
        return if (isMultiplicable(intent?.extras)) startMode else START_NOT_STICKY
    }

    override fun getTaskConfig(intent: Intent?): HeadlessJsTaskConfig? {
        val extras = intent?.extras ?: return null
        if (!extras.containsKey(BackgroundTaskScheduler.TASK_ID)) return null
        val taskId = extras.getString(BackgroundTaskScheduler.TASK_ID).orEmpty()
        if (!isMultiplicable(extras) && !TaskExecutionRegistry.isActive(taskId)) return null
        return HeadlessJsTaskConfig(
            "LNReaderBackgroundTask",
            Arguments.fromBundle(Bundle(extras).apply { remove(BackgroundTaskScheduler.TASK_TYPE) }),
            0,
            true,
        )
    }

    private fun isMultiplicable(extras: Bundle?): Boolean =
        extras?.getString(BackgroundTaskScheduler.TASK_TYPE) in InterruptedTaskRecovery.MULTIPLICABLE_TYPES
}

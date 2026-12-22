package expo.modules.nativebackgroundtasks

import android.content.Intent
import com.facebook.react.HeadlessJsTaskService
import com.facebook.react.bridge.Arguments
import com.facebook.react.jstasks.HeadlessJsTaskConfig

class LNReaderHeadlessTaskService : HeadlessJsTaskService() {
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        super.onStartCommand(intent, flags, startId)
        // The default redelivers the intent after the process is killed, which
        // would run the task again without a worker that owns it.
        return START_NOT_STICKY
    }

    override fun getTaskConfig(intent: Intent?): HeadlessJsTaskConfig? {
        val extras = intent?.extras ?: return null
        val taskId = extras.getString(BackgroundTaskScheduler.TASK_ID) ?: return null
        if (!TaskExecutionRegistry.isActive(taskId)) return null
        return HeadlessJsTaskConfig(
            "LNReaderBackgroundTask",
            Arguments.fromBundle(extras),
            0,
            true,
        )
    }
}

package expo.modules.nativebackgroundtasks

import android.content.Intent
import com.facebook.react.HeadlessJsTaskService
import com.facebook.react.bridge.Arguments
import com.facebook.react.jstasks.HeadlessJsTaskConfig

class LNReaderHeadlessTaskService : HeadlessJsTaskService() {
    override fun getTaskConfig(intent: Intent?): HeadlessJsTaskConfig? {
        val extras = intent?.extras ?: return null
        val taskId = extras.getString(BackgroundTaskScheduler.TASK_ID) ?: return null
        // Only WorkManager may restart an interrupted job. An Android service
        // intent redelivered on its own no longer owns a worker or wake lock.
        if (!TaskExecutionRegistry.isActive(taskId)) return null
        return HeadlessJsTaskConfig(
            "LNReaderBackgroundTask",
            Arguments.fromBundle(extras),
            0,
            true,
        )
    }
}

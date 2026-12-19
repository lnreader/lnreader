package expo.modules.nativebackgroundtasks

import kotlinx.coroutines.CompletableDeferred
import java.util.concurrent.ConcurrentHashMap

sealed interface TaskExecutionResult {
    data object Success : TaskExecutionResult
    data class Failure(val error: String, val shouldRetry: Boolean) : TaskExecutionResult
}

object TaskExecutionRegistry {
    private class Execution(val attempt: Int) {
        val result = CompletableDeferred<TaskExecutionResult>()
    }

    private val executions = ConcurrentHashMap<String, Execution>()

    fun register(taskId: String, attempt: Int): CompletableDeferred<TaskExecutionResult> {
        val execution = Execution(attempt)
        check(executions.putIfAbsent(taskId, execution) == null)
        return execution.result
    }

    fun complete(taskId: String, attempt: Int, result: TaskExecutionResult) {
        val execution = executions[taskId] ?: return
        if (execution.attempt == attempt) execution.result.complete(result)
    }

    fun cancel(taskId: String, attempt: Int) {
        val execution = executions[taskId] ?: return
        if (execution.attempt == attempt && executions.remove(taskId, execution)) {
            execution.result.cancel()
        }
    }

    fun isActive(taskId: String): Boolean = executions.containsKey(taskId)
}

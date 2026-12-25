package expo.modules.nativetranslator

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import com.google.mlkit.common.MlKit
import com.google.mlkit.common.MlKitException
import com.google.mlkit.common.model.DownloadConditions
import com.google.mlkit.common.model.RemoteModelManager
import com.google.mlkit.nl.languageid.LanguageIdentification
import com.google.mlkit.nl.languageid.LanguageIdentifier
import com.google.mlkit.nl.translate.TranslateLanguage
import com.google.mlkit.nl.translate.TranslateRemoteModel
import com.google.mlkit.nl.translate.Translation
import com.google.mlkit.nl.translate.Translator
import com.google.mlkit.nl.translate.TranslatorOptions
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.io.File

class NativeTranslatorModule : Module() {
  private class OpenTranslator(val source: String, val target: String, val client: Translator)

  private val context: Context
    get() = requireNotNull(appContext.reactContext) { "React context is not available" }.applicationContext

  private val modelManager by lazy {
    startMlKit(context)
    RemoteModelManager.getInstance()
  }

  @Volatile
  private var destroyed = false

  /**
   * Keeps an ML Kit client from being closed while it is in use. Waiting for a
   * running call would block the thread that destroys the module, so that call
   * closes the client when it ends.
   */
  private inner class ClientGuard(private val close: () -> Unit) {
    private val lock = Mutex()

    suspend fun <T> use(action: suspend () -> T): T {
      try {
        return lock.withLock {
          if (destroyed) throw CodedException("ERR_MODULE_DESTROYED", "The translator was closed", null)
          action()
        }
      } finally {
        if (destroyed) closeIfFree()
      }
    }

    fun closeIfFree() {
      if (!lock.tryLock()) return
      try {
        close()
      } finally {
        lock.unlock()
      }
    }
  }

  private var languageIdentifier: LanguageIdentifier? = null
  private val identifierGuard = ClientGuard {
    languageIdentifier?.close()
    languageIdentifier = null
  }

  // Loading a model takes far longer than translating a paragraph, so the last
  // translator stays open.
  private var openTranslator: OpenTranslator? = null
  private val translatorGuard = ClientGuard { closeTranslator() }

  private fun closeTranslator() {
    openTranslator?.client?.close()
    openTranslator = null
  }

  private fun identifier(): LanguageIdentifier {
    startMlKit(context)
    return languageIdentifier ?: LanguageIdentification.getClient().also { languageIdentifier = it }
  }

  private fun translatorFor(source: String, target: String): Translator {
    openTranslator?.let { if (it.source == source && it.target == target) return it.client }
    closeTranslator()
    startMlKit(context)
    val options = TranslatorOptions.Builder()
      .setSourceLanguage(source)
      .setTargetLanguage(target)
      .build()
    return Translation.getClient(options).also { openTranslator = OpenTranslator(source, target, it) }
  }

  private fun modelFor(language: String): TranslateRemoteModel {
    if (language !in TranslateLanguage.getAllLanguages()) {
      throw CodedException("ERR_UNSUPPORTED_LANGUAGE", "Unsupported language: $language", null)
    }
    return TranslateRemoteModel.Builder(language).build()
  }

  private fun networkProblem(wifiOnly: Boolean): CodedException? {
    val manager = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
    val capabilities = manager.getNetworkCapabilities(manager.activeNetwork)
    return when {
      capabilities?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) != true ->
        CodedException("ERR_NO_NETWORK", "There is no internet connection", null)
      wifiOnly && !capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ->
        CodedException("ERR_NO_WIFI", "The device is not connected to Wi-Fi", null)
      else -> null
    }
  }

  // ML Kit waits for a suitable network instead of failing, both before a
  // download starts and when the connection drops, so the waiting is limited
  // here. A download given up on may still finish; asking again joins it.
  private suspend fun downloadModel(language: String, wifiOnly: Boolean) {
    networkProblem(wifiOnly)?.let { throw it }
    val conditions = DownloadConditions.Builder()
      .apply { if (wifiOnly) requireWifi() }
      .build()
    val download = modelManager.download(modelFor(language), conditions)
    var checksWithoutNetwork = 0
    repeat(MAX_DOWNLOAD_CHECKS) {
      val finished = withTimeoutOrNull(DOWNLOAD_CHECK_INTERVAL_MS) {
        download.await()
        true
      }
      if (finished == true) return
      val problem = networkProblem(wifiOnly)
      checksWithoutNetwork = if (problem == null) 0 else checksWithoutNetwork + 1
      if (problem != null && checksWithoutNetwork >= MAX_CHECKS_WITHOUT_NETWORK) throw problem
    }
    throw CodedException("ERR_DOWNLOAD_TIMEOUT", "The download took too long", null)
  }

  private fun downloadError(error: MlKitException): CodedException {
    val code = when (error.errorCode) {
      MlKitException.NOT_ENOUGH_SPACE -> "ERR_NO_SPACE"
      MlKitException.NETWORK_ISSUE -> "ERR_NO_NETWORK"
      else -> "ERR_DOWNLOAD_FAILED"
    }
    return CodedException(code, error.message ?: "The download failed", error)
  }

  // ML Kit has no API for the size and does not document where models are
  // kept, so this takes the files below any folder named after the language.
  private fun modelFiles(language: String): List<File> {
    val root = context.noBackupFilesDir
    return root.listFiles { file -> file.name.startsWith("com.google.mlkit.translate") }.orEmpty()
      .flatMap { it.walkTopDown() }
      .filter { it.isFile && language in it.parentFile!!.relativeTo(root).path.split('/', '_') }
  }

  override fun definition() = ModuleDefinition {
    Name("NativeTranslator")

    OnDestroy {
      destroyed = true
      translatorGuard.closeIfFree()
      identifierGuard.closeIfFree()
    }

    Function("getSupportedLanguages") {
      TranslateLanguage.getAllLanguages()
    }

    AsyncFunction("getDownloadedModels") Coroutine { ->
      val models = modelManager.getDownloadedModels(TranslateRemoteModel::class.java).await()
      (models.map { it.language } + TranslateLanguage.ENGLISH).distinct()
    }

    AsyncFunction("getModelSize") Coroutine { language: String ->
      // Every model translates to and from English, so all of them match it.
      if (language == TranslateLanguage.ENGLISH) return@Coroutine 0.0
      withContext(Dispatchers.IO) { modelFiles(language).sumOf { it.length() }.toDouble() }
    }

    AsyncFunction("downloadModel") Coroutine { language: String, wifiOnly: Boolean ->
      try {
        downloadModel(language, wifiOnly)
      } catch (e: MlKitException) {
        throw downloadError(e)
      }
    }

    AsyncFunction("deleteModel") Coroutine { language: String ->
      translatorGuard.use {
        openTranslator?.let { if (language == it.source || language == it.target) closeTranslator() }
        modelManager.deleteDownloadedModel(modelFor(language)).await()
        // ML Kit leaves about a third of a model on disk. All
        // models match English, which can't be deleted.
        if (language != TranslateLanguage.ENGLISH) {
          withContext(Dispatchers.IO) { modelFiles(language).forEach { it.delete() } }
        }
      }
      Unit
    }

    AsyncFunction("identifyLanguage") Coroutine { text: String ->
      identifierGuard.use { identifier().identifyLanguage(text).await() }
    }

    AsyncFunction("translate") Coroutine { texts: List<String>, sourceLanguage: String, targetLanguage: String ->
      translatorGuard.use {
        val translator = translatorFor(sourceLanguage, targetLanguage)
        texts.map { translator.translate(it).await() }
      }
    }
  }

  private companion object {
    const val DOWNLOAD_CHECK_INTERVAL_MS = 5_000L
    const val MAX_CHECKS_WITHOUT_NETWORK = 6
    const val MAX_DOWNLOAD_CHECKS = 120

    private var started = false

    // The manifest removes ML Kit's own start-up, so it starts on first use.
    @Synchronized
    fun startMlKit(context: Context) {
      if (started) return
      MlKit.initialize(context)
      started = true
    }
  }
}

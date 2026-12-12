package expo.modules.nativedoh

import android.webkit.CookieManager
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl

internal interface WebViewCookieStore {
    fun getCookie(url: String): String?
    fun setCookie(url: String, cookie: String)
}

private object AndroidWebViewCookieStore : WebViewCookieStore {
    override fun getCookie(url: String): String? =
        CookieManager.getInstance().getCookie(url)

    override fun setCookie(url: String, cookie: String) {
        CookieManager.getInstance().setCookie(url, cookie)
    }
}

internal class WebViewCookieJar(
    private val cookieStore: WebViewCookieStore = AndroidWebViewCookieStore,
) : CookieJar {
    override fun loadForRequest(url: HttpUrl): List<Cookie> {
        val rawCookies = try {
            cookieStore.getCookie(url.toString())
        } catch (_: Throwable) {
            return emptyList()
        }

        if (rawCookies.isNullOrBlank()) {
            return emptyList()
        }

        return rawCookies
            .split(';')
            .mapNotNull { pair ->
                val trimmed = pair.trim()
                if (trimmed.isEmpty()) {
                    null
                } else {
                    try {
                        Cookie.parse(url, trimmed)
                    } catch (_: Throwable) {
                        null
                    }
                }
            }
    }

    override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) {
        if (cookies.isEmpty()) return
        val urlString = url.toString()
        for (cookie in cookies) {
            try {
                cookieStore.setCookie(urlString, cookie.toString())
            } catch (_: Throwable) {
                // Ignore WebView unavailability or provider errors when persisting cookies.
            }
        }
    }
}

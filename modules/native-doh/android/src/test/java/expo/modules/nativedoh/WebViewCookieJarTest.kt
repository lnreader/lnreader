package expo.modules.nativedoh

import okhttp3.Cookie
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class WebViewCookieJarTest {
    private val testUrl = "https://example.com/covers/novel.jpg".toHttpUrl()

    private fun fakeStore(
        onGet: (String) -> String? = { null },
        onSet: (String, String) -> Unit = { _, _ -> },
    ): WebViewCookieStore = object : WebViewCookieStore {
        override fun getCookie(url: String): String? = onGet(url)
        override fun setCookie(url: String, cookie: String) = onSet(url, cookie)
    }

    private fun buildCookie(
        name: String,
        value: String,
        secure: Boolean = false,
        httpOnly: Boolean = false,
    ): Cookie = Cookie.Builder()
        .domain("example.com")
        .path("/")
        .name(name)
        .value(value)
        .apply {
            if (secure) secure()
            if (httpOnly) httpOnly()
        }
        .build()

    @Test
    fun loadsMultipleCookiesFromStore() {
        val jar = WebViewCookieJar(
            fakeStore(onGet = { "cf_clearance=token123; session=abc; theme=dark" }),
        )

        val cookies = jar.loadForRequest(testUrl)

        assertEquals(3, cookies.size)
        assertEquals("cf_clearance" to "token123", cookies[0].name to cookies[0].value)
        assertEquals("session" to "abc", cookies[1].name to cookies[1].value)
        assertEquals("theme" to "dark", cookies[2].name to cookies[2].value)
    }

    @Test
    fun returnsEmptyListForNullOrBlankCookieStrings() {
        for (raw in listOf<String?>(null, "", "   ", " ; ; ")) {
            val jar = WebViewCookieJar(fakeStore(onGet = { raw }))

            assertTrue(jar.loadForRequest(testUrl).isEmpty())
        }
    }

    @Test
    fun skipsMalformedCookiesWhileKeepingValidOnes() {
        val jar = WebViewCookieJar(
            fakeStore(onGet = { " ; malformed; cf_clearance=valid_token; =missing_name; " }),
        )

        val cookies = jar.loadForRequest(testUrl)

        assertEquals(1, cookies.size)
        assertEquals("cf_clearance", cookies[0].name)
        assertEquals("valid_token", cookies[0].value)
    }

    @Test
    fun savesCookiesToStore() {
        val saved = mutableListOf<Pair<String, String>>()
        val jar = WebViewCookieJar(
            fakeStore(onSet = { url, cookie -> saved.add(url to cookie) }),
        )

        jar.saveFromResponse(testUrl, emptyList())
        assertTrue(saved.isEmpty())

        val first = buildCookie("cf_clearance", "abc", secure = true, httpOnly = true)
        val second = buildCookie("prefs", "1")

        jar.saveFromResponse(testUrl, listOf(first, second))

        assertEquals(
            listOf(
                testUrl.toString() to first.toString(),
                testUrl.toString() to second.toString(),
            ),
            saved,
        )
    }

    @Test
    fun handlesStoreExceptionsSafely() {
        val attemptedCookies = mutableListOf<String>()
        val jar = WebViewCookieJar(
            fakeStore(
                onGet = { throw IllegalStateException("WebView unavailable") },
                onSet = { _, cookie ->
                    attemptedCookies.add(cookie)
                    if (attemptedCookies.size == 1) {
                        throw UnsatisfiedLinkError("WebView provider missing")
                    }
                },
            ),
        )

        assertTrue(jar.loadForRequest(testUrl).isEmpty())

        jar.saveFromResponse(
            testUrl,
            listOf(buildCookie("first", "1"), buildCookie("second", "2")),
        )

        assertEquals(2, attemptedCookies.size)
    }
}

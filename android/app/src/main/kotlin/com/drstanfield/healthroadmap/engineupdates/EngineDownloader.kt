package com.drstanfield.healthroadmap.engineupdates

import android.content.Context
import com.drstanfield.healthroadmap.BuildConfig
import com.drstanfield.healthroadmap.bridge.EngineBridge
import java.io.ByteArrayOutputStream
import java.net.Proxy
import java.time.Instant
import java.util.concurrent.TimeUnit.SECONDS
import kotlinx.serialization.json.Json
import okhttp3.Call
import okhttp3.CookieJar
import okhttp3.OkHttpClient
import okhttp3.Request

private const val base = "https://raw.githubusercontent.com/DrBradStanfield/roadmap/main/ios/engine-release/bridge-${EngineBridge.BRIDGE}/"

internal fun releaseClient() = OkHttpClient.Builder()
    .proxy(Proxy.NO_PROXY)
    .followRedirects(false)
    .followSslRedirects(false)
    .retryOnConnectionFailure(false)
    .cookieJar(CookieJar.NO_COOKIES)
    .connectTimeout(15, SECONDS)
    .readTimeout(15, SECONDS)
    .writeTimeout(15, SECONDS)
    .callTimeout(60, SECONDS)
    .addInterceptor { chain ->
        val request = chain.request()
        check(request.headers.size == 0)
        val name = request.url.pathSegments.last()
        require(request.url.toString() == base + name && request.method == "GET" && request.body == null)
        require(name == "manifest.json" || name == "manifest.sig" || name.matches(Regex("[0-9a-f]{64}[.]js")))
        chain.proceed(request)
    }
    .addNetworkInterceptor { chain ->
        val request = chain.request().newBuilder()
            .removeHeader("User-Agent").removeHeader("Accept-Encoding").removeHeader("Connection").build()
        check(request.headers.names() == setOf("Host") && request.method == "GET")
        chain.proceed(request)
    }.build()

internal class EngineDownloader(
    private val store: EngineStore,
    private val bundled: Bundled,
    pins: Map<String, String>,
    private val client: Call.Factory,
    private val clock: () -> Instant = Instant::now,
) {
    private val verifier = Verifier(bundled, pins)

    companion object {
        fun forApp(context: Context): EngineDownloader {
            check(BuildConfig.ENGINE_UPDATES)
            return EngineDownloader(
                EngineStore(context),
                Json.decodeFromString<Bundled>(context.asset("health-engine.json")),
                Json.decodeFromString<Map<String, String>>(context.asset("engine-pins.json")),
                releaseClient(),
            )
        }
    }

    enum class Outcome { NotDue, Current, Staged, Failed }

    fun checkIfDue(): Outcome = checkRelease { }

    fun foreground(): Outcome = checkRelease { checked(it) }

    private fun checkRelease(claim: EngineStore.Session.(Long) -> Unit): Outcome = try {
        fetch(claim)
    } catch (_: Exception) {
        Outcome.Failed
    }

    private fun fetch(claim: EngineStore.Session.(Long) -> Unit): Outcome {
        val start = store.locked(bundled.version) {
            val at = clock().epochSecond
            if (!ledger.check.due(at)) return@locked null
            claim(at)
            ledger
        } ?: return Outcome.NotDue

        val bytes = get("manifest.json", smallLimit)
        val signature = get("manifest.sig", smallLimit)
        val manifest = verifier.signed(bytes, signature)
        if (manifest.version <= maxOf(bundled.version, start.marks.high)) {
            return store.locked(bundled.version) {
                if (ledger.check != start.check) return@locked Outcome.NotDue
                checked(clock().epochSecond)
                Outcome.Current
            }
        }

        require(start.marks.mayStage(manifest.version, bundled.version))
        manifest.checkInstall(clock())
        val bundle = get("${manifest.sha256}.js", manifest.size)
        manifest.checkBundle(bundle)
        return store.locked(bundled.version) {
            if (ledger.check != start.check) return@locked Outcome.NotDue
            val now = clock()
            manifest.checkInstall(now)
            stage(manifest, bytes, signature, bundle, now.epochSecond)
            Outcome.Staged
        }
    }

    private fun get(name: String, limit: Int): ByteArray {
        val request = Request.Builder().url(base + name).get().build()
        client.newCall(request).execute().use { response ->
            require(response.code == 200)
            val body = checkNotNull(response.body)
            val length = body.contentLength()
            require(length <= limit)
            val input = body.byteStream()
            val buffer = ByteArray(8192)
            val data = ByteArrayOutputStream()
            while (true) {
                val count = input.read(buffer, 0, minOf(buffer.size, limit - data.size() + 1))
                if (count < 0) break
                require(data.size() + count <= limit)
                data.write(buffer, 0, count)
            }
            require(length == -1L || length == data.size().toLong())
            return data.toByteArray()
        }
    }
}

internal fun Context.asset(name: String) = assets.open(name).bufferedReader().use { it.readText() }

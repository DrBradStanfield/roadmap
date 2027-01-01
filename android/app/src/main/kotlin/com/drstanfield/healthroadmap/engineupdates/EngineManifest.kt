package com.drstanfield.healthroadmap.engineupdates

import com.drstanfield.healthroadmap.bridge.EngineBridge
import com.google.crypto.tink.subtle.Ed25519Verify
import java.security.GeneralSecurityException
import java.security.MessageDigest
import java.time.Instant
import java.time.LocalDateTime
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.time.format.ResolverStyle
import java.util.Base64
import java.util.Locale
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

// Level 22 draws the supplement list. Android shows no product by design and must disconnect any future health store on erase.
internal const val nativeCompatBuild = 22
internal const val smallLimit = 16 * 1024
internal const val bundleLimit = 8 * 1024 * 1024
private val domain = "health-roadmap-engine-manifest/v1\n".encodeToByteArray()
private val minute = DateTimeFormatter.ofPattern("uuuuMMddHHmm", Locale.ROOT).withResolverStyle(ResolverStyle.STRICT)

internal fun digest(bytes: ByteArray) =
    MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

@Serializable
internal data class Bundled(val bridge: String, val schemaVersion: Int, val version: Long) {
    init {
        require(bridge == EngineBridge.BRIDGE && schemaVersion > 0 && version >= 0)
    }
}

// Declaration order is the release script's sorted key order.
@Serializable
internal data class EngineManifest(
    val appId: String, val bridge: String, val channel: String, val format: Int,
    val issuedAt: String, val keyId: String, val minAppBuild: Int, val minVersion: Long,
    val notAfter: String, val schemaVersion: Int, val sha256: String, val size: Int, val version: Long,
) {
    fun versionDate(): Instant {
        require(version.toString().length == 12)
        return LocalDateTime.parse(version.toString(), minute).toInstant(ZoneOffset.UTC)
    }

    fun checkBundle(bytes: ByteArray) {
        require(bytes.size == size && digest(bytes) == sha256)
    }

    fun checkInstall(now: Instant) {
        require(minAppBuild <= nativeCompatBuild)
        val latest = now.plusSeconds(2 * 86400L)
        require(Instant.parse(issuedAt) <= latest && now < Instant.parse(notAfter))
        require(versionDate() <= latest)
    }
}

internal class Verifier(private val expectedBridge: String, private val expectedSchema: Int, pins: Map<String, String>) {
    constructor(bundled: Bundled, pins: Map<String, String>) : this(bundled.bridge, bundled.schemaVersion, pins)

    private val keys = pins.mapValues { Ed25519Verify(Base64.getDecoder().decode(it.value)) }

    fun verify(bytes: ByteArray, file: ByteArray, now: Instant): EngineManifest =
        signed(bytes, file).also { it.checkInstall(now) }

    fun signed(bytes: ByteArray, file: ByteArray): EngineManifest {
        require(bytes.size <= smallLimit && file.size <= smallLimit)
        val text = file.decodeToString(throwOnInvalidSequence = true).trim()
        // Java accepts truncated base64 padding. The release file includes it.
        require(text.length % 4 == 0)
        val signature = Base64.getDecoder().decode(text)
        val signed = domain + bytes
        val signers = keys.filterValues {
            try {
                it.verify(signature, signed)
                true
            } catch (_: GeneralSecurityException) {
                false
            }
        }
        require(signers.isNotEmpty())
        val manifest = Json.decodeFromString<EngineManifest>(bytes.decodeToString(throwOnInvalidSequence = true))
        require(Json.encodeToString(manifest).encodeToByteArray().contentEquals(bytes))
        with(manifest) {
            require(keyId in signers && format == 1 && appId == "com.drstanfield.healthroadmap")
            require(channel == "production" && bridge == expectedBridge && schemaVersion == expectedSchema && schemaVersion > 0)
            require(minVersion <= version)
            versionDate()
            require(size in 1..bundleLimit && sha256.matches(Regex("[0-9a-f]{64}")))
        }
        return manifest
    }
}

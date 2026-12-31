package com.drstanfield.healthroadmap.chat

import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyInfo
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.MessageDigest
import java.security.PrivateKey
import java.security.Signature
import java.security.UnrecoverableKeyException
import java.security.spec.ECGenParameterSpec
import java.util.Base64

internal fun ByteArray.digest() = MessageDigest.getInstance("SHA-256").digest(this).toHexString()
internal fun ByteArray.base64(): String = Base64.getEncoder().encodeToString(this)

internal class Proof(val key: PrivateKey, publicBytes: ByteArray, val chain: List<ByteArray>) {
    val id = publicBytes.digest()

    fun headers(counter: Long, body: ByteArray): Map<String, String> {
        val line = "android\nPOST\n${Route.Chat.path}\n$counter\n${body.digest()}"
        val signature = Signature.getInstance("SHA256withECDSA").run {
            initSign(key)
            update(line.toByteArray())
            sign()
        }
        return mapOf("X-Android-Key" to id, "X-Android-Counter" to "$counter", "X-Android-Signature" to signature.base64())
    }
}

internal interface PhoneKey {
    fun delete()
    fun read(): Proof?
    fun create(challenge: ByteArray): Proof
}

internal fun PhoneKey.readForSend(): Proof? = try {
    read()
} catch (failure: Exception) {
    val causes = generateSequence<Throwable>(failure) { it.cause }
    if (causes.none { it is UnrecoverableKeyException || it is KeyPermanentlyInvalidatedException }) throw failure
    null
}

internal class HardwareKey(private val alias: String = "chat-signing") : PhoneKey {
    private val store get() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

    override fun delete() = store.deleteEntry(alias)

    override fun read(): Proof? {
        val entry = store.getEntry(alias, null) as? KeyStore.PrivateKeyEntry ?: return null
        val key = entry.privateKey
        val info = KeyFactory.getInstance("EC", "AndroidKeyStore").getKeySpec(key, KeyInfo::class.java)
        @Suppress("DEPRECATION")
        val hardware = if (Build.VERSION.SDK_INT >= 31) {
            info.securityLevel == KeyProperties.SECURITY_LEVEL_STRONGBOX ||
                info.securityLevel == KeyProperties.SECURITY_LEVEL_TRUSTED_ENVIRONMENT
        } else info.isInsideSecureHardware
        if (!hardware || info.keySize != 256) return null
        return Proof(key, entry.certificate.publicKey.encoded, entry.certificateChain.map { it.encoded })
    }

    override fun create(challenge: ByteArray): Proof = hardwareProof(::delete) { strongBox ->
        generate(challenge, strongBox)
        read()
    }

    internal fun generate(challenge: ByteArray, strongBox: Boolean) {
        val spec = KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
            .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
            .setDigests(KeyProperties.DIGEST_SHA256)
            .setIsStrongBoxBacked(strongBox)
            .setAttestationChallenge(challenge)
            .build()
        KeyPairGenerator.getInstance("EC", "AndroidKeyStore").apply {
            initialize(spec)
            generateKeyPair()
        }
    }
}

internal fun hardwareProof(delete: () -> Unit, generate: (Boolean) -> Proof?): Proof {
    // StrongBox may be present but unable to attest this key.
    val strongBox = try { generate(true) } catch (_: Exception) { null }
    if (strongBox != null) return strongBox
    delete()
    return checkNotNull(generate(false))
}

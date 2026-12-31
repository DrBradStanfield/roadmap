package com.drstanfield.healthroadmap.cloud

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties.BLOCK_MODE_GCM
import android.security.keystore.KeyProperties.ENCRYPTION_PADDING_NONE
import android.security.keystore.KeyProperties.KEY_ALGORITHM_AES
import android.security.keystore.KeyProperties.PURPOSE_DECRYPT
import android.security.keystore.KeyProperties.PURPOSE_ENCRYPT
import com.drstanfield.healthroadmap.record.RecordFile
import com.drstanfield.healthroadmap.record.RecordResult
import com.drstanfield.healthroadmap.record.SyncFile
import java.security.KeyStore
import java.util.Base64
import javax.crypto.BadPaddingException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

private const val STORE = "AndroidKeyStore"
private const val IV_BYTES = 12
private const val TAG_BITS = 128

internal sealed interface Opened {
    class Text(val value: String) : Opened
    data object Lost : Opened
    data object Unavailable : Opened
}

internal interface SealingKeys {
    fun current(): SecretKey?
    fun generate(): SecretKey
}

/** The attempt and tokens share one key. Only a lost key can be replaced. */
internal class SealedFiles(private val file: RecordFile, private val keys: SealingKeys) {
    constructor(file: RecordFile, alias: String = "cloud") : this(file, PhoneKeys(alias))

    fun read(small: SyncFile): Opened = when (val found = file.read(small)) {
        RecordResult.Absent, RecordResult.Damaged -> Opened.Lost
        RecordResult.DidNotLoad -> Opened.Unavailable
        is RecordResult.Record -> open(small, found.text)
    }

    private fun open(small: SyncFile, text: String): Opened {
        val bytes = try {
            Base64.getDecoder().decode(text)
        } catch (_: IllegalArgumentException) {
            return Opened.Lost
        }
        if (bytes.size < IV_BYTES + TAG_BITS / 8) return Opened.Lost
        return try {
            val key = keys.current() ?: return Opened.Lost
            val cipher = cipher(small) { init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(TAG_BITS, bytes, 0, IV_BYTES)) }
            Opened.Text(cipher.doFinal(bytes, IV_BYTES, bytes.size - IV_BYTES).decodeToString())
        } catch (_: KeyPermanentlyInvalidatedException) {
            Opened.Lost
        } catch (_: BadPaddingException) {
            Opened.Lost
        } catch (_: Exception) {
            Opened.Unavailable
        }
    }

    @Synchronized
    fun keep(small: SyncFile, text: String): Boolean {
        val sealed = runCatching {
            val existing = try {
                keys.current()?.let { seal(small, text, it) }
            } catch (_: KeyPermanentlyInvalidatedException) {
                null
            }
            existing ?: seal(small, text, keys.generate())
        }.getOrNull()
        return sealed != null && file.keep(small, sealed)
    }

    fun drop(small: SyncFile): Boolean = file.drop(small)

    private fun seal(small: SyncFile, text: String, key: SecretKey): String {
        val cipher = cipher(small) { init(Cipher.ENCRYPT_MODE, key) }
        return Base64.getEncoder().encodeToString(cipher.iv + cipher.doFinal(text.encodeToByteArray()))
    }

    /** Each file is bound to its own name, so one cannot be read as the other. */
    private fun cipher(small: SyncFile, begin: Cipher.() -> Unit): Cipher =
        Cipher.getInstance("AES/GCM/NoPadding").apply { begin(); updateAAD(small.fileName.encodeToByteArray()) }
}

private class PhoneKeys(private val alias: String) : SealingKeys {
    override fun current(): SecretKey? = KeyStore.getInstance(STORE).apply { load(null) }.getKey(alias, null) as SecretKey?

    override fun generate(): SecretKey = KeyGenerator.getInstance(KEY_ALGORITHM_AES, STORE).run {
        init(
            KeyGenParameterSpec.Builder(alias, PURPOSE_ENCRYPT or PURPOSE_DECRYPT)
                .setBlockModes(BLOCK_MODE_GCM).setEncryptionPaddings(ENCRYPTION_PADDING_NONE).setKeySize(256).build(),
        )
        generateKey()
    }
}

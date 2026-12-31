package com.drstanfield.healthroadmap.cloud

import android.security.keystore.KeyGenParameterSpec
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
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

private const val STORE = "AndroidKeyStore"
private const val IV_BYTES = 12
private const val TAG_BITS = 128

/** Small files sealed with a key that never leaves this phone's Keystore. One whose key is lost reads as not there. */
internal class SealedFiles(private val file: RecordFile, private val alias: String = "cloud") {

    fun read(small: SyncFile): String? = (file.read(small) as? RecordResult.Record)?.let { sealed ->
        runCatching {
            val bytes = Base64.getDecoder().decode(sealed.text)
            val cipher = cipher(small) { init(Cipher.DECRYPT_MODE, checkNotNull(key()), GCMParameterSpec(TAG_BITS, bytes, 0, IV_BYTES)) }
            cipher.doFinal(bytes, IV_BYTES, bytes.size - IV_BYTES).decodeToString()
        }.getOrNull()
    }

    fun keep(small: SyncFile, text: String): Boolean {
        val sealed = runCatching { seal(small, text, key() ?: newKey()) }.recoverCatching { seal(small, text, newKey()) }.getOrNull()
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

    private fun key(): SecretKey? = KeyStore.getInstance(STORE).apply { load(null) }.getKey(alias, null) as SecretKey?

    private fun newKey(): SecretKey = KeyGenerator.getInstance(KEY_ALGORITHM_AES, STORE).run {
        init(
            KeyGenParameterSpec.Builder(alias, PURPOSE_ENCRYPT or PURPOSE_DECRYPT)
                .setBlockModes(BLOCK_MODE_GCM).setEncryptionPaddings(ENCRYPTION_PADDING_NONE).setKeySize(256).build(),
        )
        generateKey()
    }
}

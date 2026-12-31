package com.drstanfield.healthroadmap.chat

import java.security.KeyStore
import java.security.SecureRandom
import java.security.cert.X509Certificate
import java.security.interfaces.ECPublicKey
import org.junit.Assert.*
import org.junit.Test

/** US-84 AC2. */
class HardwareKeyTest {
    @Test fun invalidatedEntryNeedsRegistration() {
        val key = object : PhoneKey by HardwareKey() {
            override fun read(): Proof? = throw android.security.keystore.KeyPermanentlyInvalidatedException()
        }
        assertNull(key.readForSend())
    }

    @Test fun attestedChainWithoutRegistration() {
        val alias = "chat-chain-test"
        val key = HardwareKey(alias)
        val challenge = ByteArray(56).also { SecureRandom().nextBytes(it) }
        try {
            // The emulator can attest with software. Only test chain creation here.
            key.generate(challenge, false)
            val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
            val chain = checkNotNull(store.getCertificateChain(alias))
            assertTrue(chain.size >= 2)
            val leaf = chain.first() as X509Certificate
            assertEquals(256, (leaf.publicKey as ECPublicKey).params.curve.field.fieldSize)
            val extension = checkNotNull(leaf.getExtensionValue("1.3.6.1.4.1.11129.2.1.17"))
            assertTrue(extension.toList().windowed(challenge.size).contains(challenge.toList()))
            chain.toList().zipWithNext { certificate, issuer -> certificate.verify(issuer.publicKey) }
        } finally {
            key.delete()
        }
    }
}

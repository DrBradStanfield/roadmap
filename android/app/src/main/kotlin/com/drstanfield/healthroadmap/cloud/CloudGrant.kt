package com.drstanfield.healthroadmap.cloud

import com.drstanfield.healthroadmap.engine.HttpSender
import com.drstanfield.healthroadmap.engine.TokenAnswer
import com.drstanfield.healthroadmap.record.CloudFiles
import com.drstanfield.healthroadmap.record.Kept
import com.drstanfield.healthroadmap.record.Link
import com.drstanfield.healthroadmap.record.RecordFile
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.withContext

internal interface CloudGrant {
    val provider: String
    val files: CloudFiles
    val state: StateFlow<SignInState>
    suspend fun begin(key: Long = 0): String?

    suspend fun prepare(key: Long): suspend () -> String? {
        val address = begin(key)
        return { address }
    }

    suspend fun leave(): Boolean
    suspend fun notKept()
    suspend fun accessToken(force: Boolean): TokenAnswer
    fun endGrant(): Boolean

    suspend fun isAnotherAccount(signedIn: SignedIn): Boolean = withContext(Dispatchers.IO) {
        (files.link() as? Link.Connected)?.let { it.provider == provider && it.account != signedIn.account } ?: false
    }

    suspend fun keep(signedIn: SignedIn, firstConnect: Boolean): Kept = withContext(Dispatchers.IO) {
        synchronized(this@CloudGrant) {
            if ((state.value as? SignInState.Done)?.signedIn !== signedIn) Kept.NO
            else files.connect(provider, signedIn.account, firstConnect, signedIn.keepTokens)
        }
    }
}

internal class CloudProviders(val file: RecordFile, val http: HttpSender, val files: CloudFiles, vararg providers: CloudGrant) {
    val grants = providers.associateBy { it.provider }

    init {
        require(grants.isNotEmpty() && grants.size == providers.size && providers.all { it.files === files })
    }

    suspend fun leave(except: String? = null) = grants.values.map { it.provider == except || it.leave() }.all { it }

    fun clearExcept(provider: String? = null) = grants.values.map { it.provider == provider || it.endGrant() }.all { it }
}

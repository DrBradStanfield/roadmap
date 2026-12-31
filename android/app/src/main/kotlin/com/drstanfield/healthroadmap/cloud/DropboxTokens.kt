package com.drstanfield.healthroadmap.cloud

import com.drstanfield.healthroadmap.cloud.DropboxWeb.Granted
import com.drstanfield.healthroadmap.engine.HttpSender
import com.drstanfield.healthroadmap.engine.TokenAnswer
import com.drstanfield.healthroadmap.engine.TokenCause
import com.drstanfield.healthroadmap.record.SyncFile
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** Never a data class: its text would print the tokens. `expiresAt` is in milliseconds since 1970. */
@Serializable
internal class SavedTokens(val access: String, val refresh: String, val expiresAt: Long)

/** The connected Dropbox's tokens. Only the sender's requests carry one. */
internal class DropboxTokens(private val sealed: SealedFiles, private val http: HttpSender, private val now: () -> Long = System::currentTimeMillis) {
    private val refreshing = Mutex()

    @Synchronized
    fun keep(tokens: SavedTokens): Boolean = sealed.keep(SyncFile.TOKENS, Json.encodeToString(tokens))

    private fun saved(): SavedTokens? = sealed.read(SyncFile.TOKENS)?.let { runCatching { Json.decodeFromString<SavedTokens>(it) }.getOrNull() }

    /** `force` after Dropbox refused the last one. */
    suspend fun accessToken(force: Boolean): TokenAnswer = withContext(Dispatchers.IO) {
        val seen = saved() ?: return@withContext SIGN_IN
        if (!force && seen.isFresh()) return@withContext TokenAnswer.Token(seen.access)
        refreshing.withLock {
            val now = saved()
            when {
                now == null -> SIGN_IN
                // Another caller refreshed it while this one waited.
                now.access != seen.access && now.isFresh() -> TokenAnswer.Token(now.access)
                else -> refresh(now)
            }
        }
    }

    private fun SavedTokens.isFresh() = now() < expiresAt - MARGIN_MILLIS

    private suspend fun refresh(old: SavedTokens): TokenAnswer = when (val granted = DropboxWeb.refresh(http, old.refresh, REFRESH_MILLIS)) {
        is Granted.Tokens -> {
            val reply = granted.reply
            replace(old, SavedTokens(reply.access, reply.refresh ?: old.refresh, expiry(reply)))
        }
        Granted.Refused -> SIGN_IN
        Granted.NoAnswer -> TokenAnswer.Failed(TokenCause.NO_ANSWER)
        Granted.Other -> TokenAnswer.Failed(TokenCause.OTHER)
    }

    fun expiry(reply: TokenReply): Long = now() + (reply.expiresIn * 1000).toLong()

    /** Another sign-in, or a disconnect, while Dropbox answered: saving would undo it. */
    @Synchronized
    private fun replace(old: SavedTokens, next: SavedTokens): TokenAnswer = when {
        saved()?.refresh != old.refresh -> SIGN_IN
        keep(next) -> TokenAnswer.Token(next.access)
        else -> TokenAnswer.Failed(TokenCause.OTHER)
    }

    private companion object {
        const val MARGIN_MILLIS = 60_000L
        const val REFRESH_MILLIS = 5_000L
        val SIGN_IN = TokenAnswer.Failed(TokenCause.SIGN_IN)
    }
}

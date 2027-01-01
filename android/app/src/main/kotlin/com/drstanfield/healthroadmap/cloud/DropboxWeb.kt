package com.drstanfield.healthroadmap.cloud

import com.drstanfield.healthroadmap.engine.HttpReply
import com.drstanfield.healthroadmap.engine.HttpRequest
import com.drstanfield.healthroadmap.engine.HttpSender
import java.net.URLEncoder
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull

/** One sign-in's own secrets (RFC 7636). */
@Serializable
internal class Pkce(val verifier: String, val state: String) {
    val challenge: String get() = MessageDigest.getInstance("SHA-256").digest(verifier.encodeToByteArray()).base64Url()

    companion object {
        fun random() = Pkce(random(32), random(16))

        private fun random(bytes: Int) = ByteArray(bytes).also(SecureRandom()::nextBytes).base64Url()
    }
}

private fun ByteArray.base64Url(): String = Base64.getUrlEncoder().withoutPadding().encodeToString(this)

/** What the token endpoint gave. Never a data class: its text would print the tokens. */
internal class TokenReply(val access: String, val refresh: String?, val expiresIn: Double, val account: String?) {
    companion object {
        /** Null for anything short of a token and a number of seconds (health-core token-reply.ts). */
        fun read(body: String): TokenReply? {
            val answer = runCatching { Json.parseToJsonElement(body) }.getOrNull() as? JsonObject ?: return null
            fun text(name: String) = (answer[name] as? JsonPrimitive)?.takeIf { it.isString && it.content.isNotEmpty() }?.content
            val expiresIn = (answer["expires_in"] as? JsonPrimitive)?.takeIf { !it.isString }?.doubleOrNull?.takeIf(Double::isFinite)
            return TokenReply(text("access_token") ?: return null, text("refresh_token"), expiresIn ?: return null, text("account_id"))
        }
    }
}

/** Dropbox's sign-in, as the iPhone asks for it (CloudProvider.swift, OAuthClient.swift). */
internal object DropboxWeb {
    const val ID = "dropbox"

    /** Public by design: a phone holds no client secret. */
    private const val APP_KEY = "xf96vqvjotm5xhx"
    const val REDIRECT = "db-$APP_KEY://2/token"
    private const val TOKEN = "https://api.dropboxapi.com/oauth2/token"

    fun signInAddress(pkce: Pkce): String = "https://www.dropbox.com/oauth2/authorize?" + form(
        "client_id" to APP_KEY,
        "response_type" to "code",
        "redirect_uri" to REDIRECT,
        "code_challenge" to pkce.challenge,
        "code_challenge_method" to "S256",
        "state" to pkce.state,
        "token_access_type" to "offline",
    )

    sealed interface Granted {
        class Tokens(val reply: TokenReply) : Granted

        /** Only signing in again helps. */
        data object Refused : Granted
        data object NoAnswer : Granted
        data object Other : Granted
    }

    suspend fun exchange(http: HttpSender, code: String, verifier: String): Granted =
        ask(http, 60_000, "grant_type" to "authorization_code", "code" to code, "redirect_uri" to REDIRECT, "code_verifier" to verifier)

    suspend fun refresh(http: HttpSender, refresh: String, millis: Long): Granted =
        ask(http, millis, "grant_type" to "refresh_token", "refresh_token" to refresh)

    private suspend fun ask(http: HttpSender, millis: Long, vararg fields: Pair<String, String>): Granted {
        val body = form(*fields, "client_id" to APP_KEY).encodeToByteArray()
        val request = HttpRequest("POST", TOKEN, mapOf("content-type" to "application/x-www-form-urlencoded"), body)
        val reply = withTimeoutOrNull(millis) { http.send(request) } as? HttpReply.Answered ?: return Granted.NoAnswer
        return when (reply.status) {
            200 -> TokenReply.read(reply.body.decodeToString())?.let(Granted::Tokens) ?: Granted.Other
            400, 401 -> Granted.Refused
            else -> Granted.Other
        }
    }

    private fun form(vararg fields: Pair<String, String>) = fields.joinToString("&") { (name, value) -> "$name=${URLEncoder.encode(value, "UTF-8")}" }
}

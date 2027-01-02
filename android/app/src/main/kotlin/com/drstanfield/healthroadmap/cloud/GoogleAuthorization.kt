package com.drstanfield.healthroadmap.cloud

import android.accounts.Account
import android.content.Context
import android.content.Intent
import android.content.IntentSender
import com.drstanfield.healthroadmap.BuildConfig
import com.google.android.gms.auth.api.identity.AuthorizationRequest
import com.google.android.gms.auth.api.identity.AuthorizationResult
import com.google.android.gms.auth.api.identity.ClearTokenRequest
import com.google.android.gms.auth.api.identity.Identity
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.android.gms.common.api.ApiException
import com.google.android.gms.common.api.CommonStatusCodes
import com.google.android.gms.common.api.Scope
import com.google.android.gms.tasks.Task
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull

internal sealed interface Authorization {
    class Token(val value: String, val scopes: List<String>) : Authorization
    class Consent(val sender: () -> IntentSender) : Authorization
    class Failed(val why: SignInFailure) : Authorization
}

internal enum class AuthorizationUse { SignIn, Renew }

internal interface GoogleAuthorization {
    fun available(): Boolean = true
    suspend fun authorize(hint: String?, rejected: String?, use: AuthorizationUse): Authorization
    fun returned(data: Intent): Authorization
}

private const val GOOGLE_TASK_MS = 30_000L

internal fun driveRequest(hint: String?, use: AuthorizationUse): AuthorizationRequest {
    val request = AuthorizationRequest.builder().setRequestedScopes(listOf(Scope(BuildConfig.GOOGLE_DRIVE_SCOPE)))
    if (hint != null) request.setAccount(Account(hint, "com.google"))
    else if (use == AuthorizationUse.SignIn) request.setPrompt(AuthorizationRequest.Prompt.SELECT_ACCOUNT)
    return request.build()
}

internal fun playUnavailable(code: Int) = when (code) {
    ConnectionResult.SERVICE_UPDATING -> SignInFailure.NO_ANSWER
    else -> SignInFailure.UNAVAILABLE
}

internal fun playFailure(code: Int?) = when (code) {
    CommonStatusCodes.NETWORK_ERROR, CommonStatusCodes.TIMEOUT -> SignInFailure.NO_ANSWER
    CommonStatusCodes.SIGN_IN_REQUIRED -> SignInFailure.REFUSED
    CommonStatusCodes.CANCELED -> SignInFailure.DECLINED
    else -> SignInFailure.OTHER
}

internal class PlayAuthorization(private val context: Context) : GoogleAuthorization {
    private val client by lazy { Identity.getAuthorizationClient(context) }

    private fun availability() = GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(context)

    override fun available() = runCatching { availability() == ConnectionResult.SUCCESS }.getOrDefault(false)

    override suspend fun authorize(hint: String?, rejected: String?, use: AuthorizationUse) = answer {
        val availability = availability()
        if (availability != ConnectionResult.SUCCESS) return@answer Authorization.Failed(playUnavailable(availability))
        withTimeoutOrNull(GOOGLE_TASK_MS) {
            if (rejected != null) client.clearToken(ClearTokenRequest.builder().setToken(rejected).build()).resultOnce()
            checkNotNull(client.authorize(driveRequest(hint, use)).resultOnce()).read()
        } ?: Authorization.Failed(SignInFailure.NO_ANSWER)
    }

    override fun returned(data: Intent) = answer { client.getAuthorizationResultFromIntent(data).read() }

    private fun AuthorizationResult.read(): Authorization {
        if (hasResolution()) pendingIntent?.let { return Authorization.Consent { it.intentSender } }
        val token = accessToken
        return if (token.isNullOrBlank()) Authorization.Failed(SignInFailure.OTHER)
        else Authorization.Token(token, grantedScopes)
    }

    private inline fun answer(work: () -> Authorization): Authorization = try {
        work()
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (error: Exception) {
        Authorization.Failed(playFailure((error as? ApiException)?.statusCode))
    }

    private suspend fun <T> Task<T>.resultOnce(): T? = suspendCancellableCoroutine { waiting ->
        addOnCompleteListener { task ->
            when {
                task.isCanceled -> waiting.resumeWithException(ApiException(com.google.android.gms.common.api.Status.RESULT_CANCELED))
                task.isSuccessful -> waiting.resume(task.result)
                else -> waiting.resumeWithException(task.exception ?: IllegalStateException())
            }
        }
    }
}

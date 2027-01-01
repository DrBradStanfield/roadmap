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

internal sealed interface Authorization {
    class Token(val value: String, val scopes: List<String>) : Authorization
    class Consent(val sender: () -> IntentSender) : Authorization
    class Failed(val why: SignInFailure) : Authorization
}

internal interface GoogleAuthorization {
    suspend fun authorize(hint: String?, rejected: String?): Authorization
    fun returned(data: Intent): Authorization
}

internal class PlayAuthorization(private val context: Context) : GoogleAuthorization {
    private val client by lazy { Identity.getAuthorizationClient(context) }

    override suspend fun authorize(hint: String?, rejected: String?) = answer {
        if (GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(context) != ConnectionResult.SUCCESS) {
            return@answer Authorization.Failed(SignInFailure.UNAVAILABLE)
        }
        if (rejected != null) client.clearToken(ClearTokenRequest.builder().setToken(rejected).build()).resultOnce()
        val request = AuthorizationRequest.builder().setRequestedScopes(listOf(Scope(BuildConfig.GOOGLE_DRIVE_SCOPE)))
        if (hint != null) request.setAccount(Account(hint, "com.google"))
        checkNotNull(client.authorize(request.build()).resultOnce()).read()
    }

    override fun returned(data: Intent) = answer { client.getAuthorizationResultFromIntent(data).read() }

    private fun AuthorizationResult.read(): Authorization {
        if (hasResolution()) pendingIntent?.let { return Authorization.Consent { it.intentSender } }
        val token = accessToken
        return if (token.isNullOrBlank()) Authorization.Failed(SignInFailure.REFUSED)
        else Authorization.Token(token, grantedScopes)
    }

    private inline fun answer(work: () -> Authorization): Authorization = try {
        work()
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (error: Exception) {
        Authorization.Failed(when ((error as? ApiException)?.statusCode) {
            CommonStatusCodes.NETWORK_ERROR, CommonStatusCodes.TIMEOUT -> SignInFailure.NO_ANSWER
            CommonStatusCodes.CANCELED -> SignInFailure.DECLINED
            else -> SignInFailure.REFUSED
        })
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

package com.drstanfield.healthroadmap.healthconnect

import android.content.Context
import android.content.pm.PackageManager
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.Record
import androidx.health.connect.client.records.RestingHeartRateRecord
import androidx.health.connect.client.records.SleepSessionRecord
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.records.Vo2MaxRecord
import androidx.health.connect.client.request.AggregateGroupByDurationRequest
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import java.time.Duration
import java.time.Instant
import kotlin.reflect.KClass

internal const val provider = "com.google.android.apps.healthdata"

internal val permissions = mapOf(
    Metric.steps to HealthPermission.getReadPermission(StepsRecord::class),
    Metric.restingHeartRate to HealthPermission.getReadPermission(RestingHeartRateRecord::class),
    Metric.vo2Max to HealthPermission.getReadPermission(Vo2MaxRecord::class),
    Metric.sleep to HealthPermission.getReadPermission(SleepSessionRecord::class),
)

internal fun granted(answer: Set<String>): Grants = permissions.filterValues { it in answer }.keys

internal class PhoneReader(private val context: Context) : LiveReader {
    private val client by lazy { HealthConnectClient.getOrCreate(context) }

    override suspend fun availability() = when (HealthConnectClient.getSdkStatus(context)) {
        HealthConnectClient.SDK_AVAILABLE -> Availability.Available
        HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED -> try {
            context.packageManager.getPackageInfo(provider, 0)
            Availability.Missing.Update
        } catch (_: PackageManager.NameNotFoundException) {
            Availability.Missing.Install
        }
        else -> Availability.Missing.Unsupported
    }

    override suspend fun grants() = granted(client.permissionController.getGrantedPermissions())

    override suspend fun revoke() {
        if (availability() == Availability.Available) client.permissionController.revokeAllPermissions()
    }

    override suspend fun read(metrics: Grants, from: Instant, until: Instant): Readings {
        val range = TimeRangeFilter.between(from, until)
        val rows = mutableMapOf<Metric, List<LivePoint>>()
        val sleep = mutableListOf<SleepSession>()
        for (metric in metrics) readRange(metric, ::grants) {
            when (metric) {
                Metric.steps -> rows[metric] = steps(range)
                Metric.restingHeartRate -> rows[metric] = pages(RestingHeartRateRecord::class, range) {
                    LivePoint(it.time, it.beatsPerMinute.toDouble())
                }
                Metric.vo2Max -> rows[metric] = pages(Vo2MaxRecord::class, range) {
                    LivePoint(it.time, it.vo2MillilitersPerMinuteKilogram)
                }
                Metric.sleep -> sleep += pages(SleepSessionRecord::class, range) { session ->
                    SleepSession(session.startTime, session.endTime, session.startZoneOffset,
                        session.stages.map { SleepStage(it.startTime, it.endTime, it.stage) }, session.metadata.dataOrigin.packageName)
                }
            }
        }
        return Readings(rows, sleep)
    }

    private suspend fun steps(range: TimeRangeFilter): List<LivePoint> {
        val count = StepsRecord.COUNT_TOTAL
        val request = AggregateGroupByDurationRequest(setOf(count), range, Duration.ofHours(1))
        return client.aggregateGroupByDuration(request).mapNotNull { bucket ->
            bucket.result[count]?.let { LivePoint(bucket.startTime, it.toDouble()) }
        }
    }

    private suspend fun <R : Record, T> pages(type: KClass<R>, range: TimeRangeFilter, take: (R) -> T): List<T> {
        val rows = mutableListOf<T>()
        forEachPage { token ->
            val page = client.readRecords(ReadRecordsRequest(type, range, pageToken = token))
            page.records.mapTo(rows, take)
            page.pageToken
        }
        return rows
    }
}

internal suspend fun forEachPage(fetch: suspend (String?) -> String?) {
    val seen = mutableSetOf<String>()
    var token: String? = null
    do {
        token = fetch(token)
    } while (!token.isNullOrEmpty() && seen.add(token))
}

internal suspend fun readRange(metric: Metric, grants: suspend () -> Grants, read: suspend () -> Unit) {
    try {
        read()
    } catch (error: Exception) {
        if (error !is SecurityException && error !is IllegalArgumentException) throw error
        if (metric !in grants()) throw LostGrant(metric)
        // Still granted: say the read failed, never that there is no data.
        throw IllegalStateException(error)
    }
}

package com.imaz.gymcoach

import android.content.Context
import android.content.Intent
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.request.AggregateGroupByPeriodRequest
import androidx.health.connect.client.time.TimeRangeFilter
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import java.time.LocalDate
import java.time.Period

/**
 * Reads daily step totals from Health Connect. Health Connect merges the phone's own steps
 * with Fitbit / watch data and removes duplicates, so the numbers match the Pixel's health app.
 * All methods block: call them from a background thread.
 */
object HealthSteps {
    private const val PROVIDER = "com.google.android.apps.healthdata"
    val PERMISSIONS: Set<String> = setOf(HealthPermission.getReadPermission(StepsRecord::class))

    /** 3 = available, 2 = needs install/update, 1 = not supported on this phone. */
    @JvmStatic
    fun sdkStatus(ctx: Context): Int = HealthConnectClient.getSdkStatus(ctx, PROVIDER)

    @JvmStatic
    fun isAvailable(ctx: Context): Boolean = sdkStatus(ctx) == HealthConnectClient.SDK_AVAILABLE

    @JvmStatic
    fun hasPermission(ctx: Context): Boolean {
        if (!isAvailable(ctx)) return false
        return try {
            runBlocking {
                HealthConnectClient.getOrCreate(ctx).permissionController.getGrantedPermissions().containsAll(PERMISSIONS)
            }
        } catch (e: Exception) {
            false
        }
    }

    @JvmStatic
    fun permissionIntent(ctx: Context): Intent =
        PermissionController.createRequestPermissionResultContract(PROVIDER).createIntent(ctx, PERMISSIONS)

    @JvmStatic
    fun grantedFromResult(resultCode: Int, data: Intent?): Boolean =
        PermissionController.createRequestPermissionResultContract(PROVIDER).parseResult(resultCode, data).containsAll(PERMISSIONS)

    /** Daily step totals for the last [days] days (including today), keyed "yyyy-MM-dd". */
    @JvmStatic
    fun readDays(ctx: Context, days: Int): JSONObject {
        val out = JSONObject()
        val today = LocalDate.now()
        val start = today.minusDays((days - 1).toLong()).atStartOfDay()
        val end = today.plusDays(1).atStartOfDay()
        runBlocking {
            val client = HealthConnectClient.getOrCreate(ctx)
            val res = client.aggregateGroupByPeriod(
                AggregateGroupByPeriodRequest(
                    metrics = setOf(StepsRecord.COUNT_TOTAL),
                    timeRangeFilter = TimeRangeFilter.between(start, end),
                    timeRangeSlicer = Period.ofDays(1)
                )
            )
            for (r in res) {
                val c = r.result[StepsRecord.COUNT_TOTAL] ?: 0L
                out.put(r.startTime.toLocalDate().toString(), c)
            }
        }
        return out
    }
}

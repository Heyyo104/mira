package com.mira.adhd

import android.content.Context
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.ExerciseSessionRecord
import androidx.health.connect.client.records.HeartRateVariabilityRmssdRecord
import androidx.health.connect.client.records.RestingHeartRateRecord
import androidx.health.connect.client.records.SleepSessionRecord
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import org.json.JSONArray
import org.json.JSONObject
import java.time.Duration
import java.time.LocalDate
import java.time.ZoneId
import kotlin.math.roundToInt

class HealthConnectManager(private val context: Context) {

    val requiredPermissions = setOf(
        HealthPermission.getReadPermission(SleepSessionRecord::class),
        HealthPermission.getReadPermission(StepsRecord::class),
        HealthPermission.getReadPermission(RestingHeartRateRecord::class),
        HealthPermission.getReadPermission(HeartRateVariabilityRmssdRecord::class),
        HealthPermission.getReadPermission(ExerciseSessionRecord::class)
    )

    fun isAvailable(): Boolean {
        val status = HealthConnectClient.getSdkStatus(context)
        return status == HealthConnectClient.SDK_AVAILABLE
    }

    private fun clientOrNull(): HealthConnectClient? =
        if (isAvailable()) HealthConnectClient.getOrCreate(context) else null

    suspend fun hasAnyPermission(): Boolean {
        val client = clientOrNull() ?: return false
        val granted = client.permissionController.getGrantedPermissions()
        return granted.any { it in requiredPermissions }
    }

    suspend fun hasAllPermissions(): Boolean {
        val client = clientOrNull() ?: return false
        val granted = client.permissionController.getGrantedPermissions()
        return granted.containsAll(requiredPermissions)
    }

    /**
     * Reads last 7 days of smartwatch signals from Android Health Connect
     * (compatible with Samsung Health / Galaxy Watch, Wear OS, Garmin, Fitbit)
     * and posts them to MİRA's /api/health-metrics/sync endpoint.
     */
    suspend fun readLast7DaysJsonArray(): JSONArray {
        val client = clientOrNull() ?: return JSONArray()
        val granted = client.permissionController.getGrantedPermissions()
        if (granted.isEmpty()) return JSONArray()

        val zone = ZoneId.systemDefault()
        val today = LocalDate.now(zone)
        val startInstant = today.minusDays(6).atStartOfDay(zone).toInstant()
        val endInstant = today.plusDays(1).atStartOfDay(zone).toInstant()
        val range = TimeRangeFilter.between(startInstant, endInstant)

        val sleepByDate = mutableMapOf<String, Double>()
        val stepsByDate = mutableMapOf<String, Long>()
        val rhrByDate = mutableMapOf<String, MutableList<Long>>()
        val hrvByDate = mutableMapOf<String, MutableList<Double>>()
        val activeMinByDate = mutableMapOf<String, Long>()

        if (granted.contains(HealthPermission.getReadPermission(SleepSessionRecord::class))) {
            val res = client.readRecords(ReadRecordsRequest(SleepSessionRecord::class, range))
            for (rec in res.records) {
                val wakeDate = rec.endTime.atZone(zone).toLocalDate().toString()
                val hrs = Duration.between(rec.startTime, rec.endTime).toMinutes() / 60.0
                if (hrs in 0.5..18.0) sleepByDate[wakeDate] = (sleepByDate[wakeDate] ?: 0.0) + hrs
            }
        }
        if (granted.contains(HealthPermission.getReadPermission(StepsRecord::class))) {
            val res = client.readRecords(ReadRecordsRequest(StepsRecord::class, range))
            for (rec in res.records) {
                val d = rec.startTime.atZone(zone).toLocalDate().toString()
                stepsByDate[d] = (stepsByDate[d] ?: 0L) + rec.count
            }
        }
        if (granted.contains(HealthPermission.getReadPermission(RestingHeartRateRecord::class))) {
            val res = client.readRecords(ReadRecordsRequest(RestingHeartRateRecord::class, range))
            for (rec in res.records) {
                val d = rec.time.atZone(zone).toLocalDate().toString()
                rhrByDate.getOrPut(d) { mutableListOf() }.add(rec.beatsPerMinute)
            }
        }
        if (granted.contains(HealthPermission.getReadPermission(HeartRateVariabilityRmssdRecord::class))) {
            val res = client.readRecords(ReadRecordsRequest(HeartRateVariabilityRmssdRecord::class, range))
            for (rec in res.records) {
                val d = rec.time.atZone(zone).toLocalDate().toString()
                hrvByDate.getOrPut(d) { mutableListOf() }.add(rec.heartRateVariabilityMillis)
            }
        }
        if (granted.contains(HealthPermission.getReadPermission(ExerciseSessionRecord::class))) {
            val res = client.readRecords(ReadRecordsRequest(ExerciseSessionRecord::class, range))
            for (rec in res.records) {
                val d = rec.startTime.atZone(zone).toLocalDate().toString()
                val mins = Duration.between(rec.startTime, rec.endTime).toMinutes().coerceAtLeast(0L)
                activeMinByDate[d] = (activeMinByDate[d] ?: 0L) + mins
            }
        }

        val allDates = (sleepByDate.keys + stepsByDate.keys + rhrByDate.keys + hrvByDate.keys + activeMinByDate.keys).sorted()
        val entries = JSONArray()
        for (d in allDates) {
            val obj = JSONObject().put("metric_date", d).put("source", "health_connect")
            sleepByDate[d]?.let { obj.put("sleep_hours", (it * 10.0).roundToInt() / 10.0) }
            stepsByDate[d]?.let { obj.put("steps", it.toInt()) }
            rhrByDate[d]?.takeIf { it.isNotEmpty() }?.let { obj.put("resting_hr", it.average().roundToInt()) }
            hrvByDate[d]?.takeIf { it.isNotEmpty() }?.let { obj.put("hrv_ms", it.average().roundToInt()) }
            activeMinByDate[d]?.let { obj.put("active_minutes", it.toInt()) }
            entries.put(obj)
        }
        return entries
    }

    suspend fun syncLast7DaysToBackend(api: MiraApiClient): Int {
        val entries = readLast7DaysJsonArray()
        if (entries.length() == 0) return 0
        val payload = JSONObject()
            .put("entries", entries)
            .put("source", "health_connect")
            .put("tz_offset_minutes", api.tzOffsetMinutes())
        val resp = api.postJson("/api/health-metrics/sync", payload)
        return resp?.optInt("synced", 0) ?: 0
    }
}

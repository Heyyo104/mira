package com.mira.adhd

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.UUID

class MiraPrefs(context: Context) {
    private val prefs = context.getSharedPreferences("mira_android_prefs", Context.MODE_PRIVATE)

    /** True by default: phone runs 100% locally & offline using bundled MİRA engine without needing a PC! */
    var useOfflineStandalone: Boolean
        get() = prefs.getBoolean("use_offline_standalone", true)
        set(value) { prefs.edit().putBoolean("use_offline_standalone", value).apply() }

    var serverUrl: String
        get() = (prefs.getString("server_url", DEFAULT_SERVER_URL) ?: DEFAULT_SERVER_URL).trimEnd('/')
        set(value) { prefs.edit().putString("server_url", value.trim().trimEnd('/')).apply() }

    /** Bearer token obtained via 6-digit pairing PIN. */
    var apiToken: String
        get() = (prefs.getString("api_token", "") ?: "").trim()
        set(value) { prefs.edit().putString("api_token", value.trim()).apply() }

    /** Verified host to which apiToken is bound — prevents leaking token if serverUrl changes. */
    var apiTokenHost: String
        get() = (prefs.getString("api_token_host", "") ?: "").trim().lowercase()
        set(value) { prefs.edit().putString("api_token_host", value.trim().lowercase()).apply() }

    /** Optional paired HTTPS server URL for background offline<->server sync. */
    var syncServerUrl: String
        get() = (prefs.getString("sync_server_url", "") ?: "").trim().trimEnd('/')
        set(value) { prefs.edit().putString("sync_server_url", value.trim().trimEnd('/')).apply() }

    var focusRunning: Boolean
        get() = prefs.getBoolean("focus_running", false)
        set(value) { prefs.edit().putBoolean("focus_running", value).apply() }

    var focusTaskTitle: String
        get() = prefs.getString("focus_task_title", "Odak oturumu") ?: "Odak oturumu"
        set(value) { prefs.edit().putString("focus_task_title", value).apply() }

    var focusLeaveNudgeSec: Int
        get() = prefs.getInt("focus_leave_nudge_sec", 45)
        set(value) { prefs.edit().putInt("focus_leave_nudge_sec", value).apply() }

    var cachedLimitsJson: String
        get() = prefs.getString("cached_limits_json", "[]") ?: "[]"
        set(value) { prefs.edit().putString("cached_limits_json", value).apply() }

    var cachedRoutinesJson: String
        get() = prefs.getString("cached_routines_json", "[]") ?: "[]"
        set(value) { prefs.edit().putString("cached_routines_json", value).apply() }

    var cachedMedsJson: String
        get() = prefs.getString("cached_meds_json", "[]") ?: "[]"
        set(value) { prefs.edit().putString("cached_meds_json", value).apply() }

    /** Tracks active AlarmManager request keys so deleted routines/meds are cancelled reliably. */
    var scheduledAlarmKeys: Set<String>
        get() = prefs.getStringSet("scheduled_alarm_keys", emptySet())?.toSet() ?: emptySet()
        set(value) { prefs.edit().putStringSet("scheduled_alarm_keys", value.toSet()).apply() }

    var cachedNextTaskTitle: String
        get() = prefs.getString("cached_next_task_title", "MİRA'yı açıp ilk adımını seç") ?: "MİRA'yı açıp ilk adımını seç"
        set(value) { prefs.edit().putString("cached_next_task_title", value).apply() }

    var cachedNextTaskStep: String
        get() = prefs.getString("cached_next_task_step", "Küçük bir başlangıç yeterli.") ?: "Küçük bir başlangıç yeterli."
        set(value) { prefs.edit().putString("cached_next_task_step", value).apply() }

    var cachedLowBattery: Boolean
        get() = prefs.getBoolean("cached_low_battery", false)
        set(value) { prefs.edit().putBoolean("cached_low_battery", value).apply() }

    var pendingUsageSnapshotJson: String
        get() = prefs.getString("pending_usage_json", "[]") ?: "[]"
        set(value) { prefs.edit().putString("pending_usage_json", value).apply() }

    var pendingHealthSnapshotJson: String
        get() = prefs.getString("pending_health_json", "[]") ?: "[]"
        set(value) { prefs.edit().putString("pending_health_json", value).apply() }

    var pendingMedLogsJson: String
        get() = prefs.getString("pending_med_logs_json", "[]") ?: "[]"
        set(value) { prefs.edit().putString("pending_med_logs_json", value).apply() }

    fun enqueuePendingMedLog(medId: String, scheduledTime: String, action: String = "taken") {
        synchronized(MED_LOCK) {
            val todayIso = LocalDate.now(ZoneId.systemDefault()).toString()
            val arr = try { JSONArray(pendingMedLogsJson) } catch (_: Exception) { JSONArray() }
            // Idempotency guard: prevent duplicate entries for the same med + scheduledTime + action on the same day
            for (i in 0 until arr.length()) {
                val existing = arr.optJSONObject(i) ?: continue
                if (existing.optString("medication_id") == medId &&
                    existing.optString("scheduled_time") == scheduledTime &&
                    existing.optString("action") == action &&
                    existing.optString("logged_at").startsWith(todayIso)
                ) {
                    return
                }
            }
            arr.put(
                JSONObject()
                    .put("id", UUID.randomUUID().toString())
                    .put("medication_id", medId)
                    .put("scheduled_time", scheduledTime)
                    .put("action", action)
                    .put("logged_at", Instant.now().toString())
            )
            pendingMedLogsJson = arr.toString()
        }
    }

    fun clearPendingMedLogs() {
        synchronized(MED_LOCK) {
            pendingMedLogsJson = "[]"
        }
    }

    fun clearPendingUsageSnapshot() {
        pendingUsageSnapshotJson = "[]"
    }

    fun clearPendingHealthSnapshot() {
        pendingHealthSnapshotJson = "[]"
    }

    fun clearPendingTelemetrySnapshots() {
        pendingUsageSnapshotJson = "[]"
        pendingHealthSnapshotJson = "[]"
    }

    fun getLimitsArray(): JSONArray = try { JSONArray(cachedLimitsJson) } catch (_: Exception) { JSONArray() }

    fun getSnoozeUntil(appName: String): Long = prefs.getLong("snooze_${appName.lowercase()}", 0L)

    fun setSnoozeMinutes(appName: String, minutes: Int) {
        prefs.edit().putLong("snooze_${appName.lowercase()}", System.currentTimeMillis() + minutes * 60_000L).apply()
    }

    companion object {
        const val DEFAULT_SERVER_URL = ""
        private val MED_LOCK = Any()
    }
}

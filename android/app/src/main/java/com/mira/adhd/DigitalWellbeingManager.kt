package com.mira.adhd

import android.app.AppOpsManager
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Process
import android.provider.Settings
import org.json.JSONArray
import org.json.JSONObject
import java.util.Calendar

data class AppUsageEntry(
    val packageName: String,
    val appName: String,
    val category: String,
    val minutes: Int,
    val lateNightMinutes: Int
)

class DigitalWellbeingManager(private val context: Context) {

    fun hasUsagePermission(): Boolean {
        val appOps = context.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
        val mode = appOps.unsafeCheckOpNoThrow(
            AppOpsManager.OPSTR_GET_USAGE_STATS,
            Process.myUid(),
            context.packageName
        )
        return mode == AppOpsManager.MODE_ALLOWED
    }

    fun openUsagePermissionSettings() {
        val intent = Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
    }

    /**
     * Reads exact foreground session durations for today via UsageEvents (more accurate than queryUsageStats).
     * Also measures minutes spent after 23:00 for ADHD sleep-wind-down insight.
     */
    fun readTodayUsage(): List<AppUsageEntry> {
        if (!hasUsagePermission()) return emptyList()
        val usm = context.getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager

        val cal = Calendar.getInstance().apply {
            set(Calendar.HOUR_OF_DAY, 0)
            set(Calendar.MINUTE, 0)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
        }
        val startMs = cal.timeInMillis
        val nowMs = System.currentTimeMillis()
        val lateNightStartMs = Calendar.getInstance().apply {
            set(Calendar.HOUR_OF_DAY, 23)
            set(Calendar.MINUTE, 0)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
        }.timeInMillis

        val events = usm.queryEvents(startMs, nowMs)
        val ev = UsageEvents.Event()
        val activeStart = mutableMapOf<String, Long>()
        val seenPkgToday = mutableSetOf<String>()
        val totalMsMap = mutableMapOf<String, Long>()
        val lateMsMap = mutableMapOf<String, Long>()

        while (events.hasNextEvent()) {
            events.getNextEvent(ev)
            val pkg = ev.packageName ?: continue
            if (pkg == context.packageName) continue
            when (ev.eventType) {
                UsageEvents.Event.ACTIVITY_RESUMED -> {
                    seenPkgToday.add(pkg)
                    activeStart[pkg] = ev.timeStamp
                }
                UsageEvents.Event.ACTIVITY_PAUSED, UsageEvents.Event.ACTIVITY_STOPPED -> {
                    val s = activeStart.remove(pkg) ?: if (seenPkgToday.add(pkg)) startMs else continue
                    val dur = (ev.timeStamp - s).coerceAtLeast(0L)
                    if (dur in 1_000L..43_200_000L) {
                        totalMsMap[pkg] = (totalMsMap[pkg] ?: 0L) + dur
                        if (ev.timeStamp > lateNightStartMs) {
                            val lateOverlap = ev.timeStamp - maxOf(s, lateNightStartMs)
                            if (lateOverlap > 0L) {
                                lateMsMap[pkg] = (lateMsMap[pkg] ?: 0L) + lateOverlap
                            }
                        }
                    }
                }
            }
        }
        // Account for currently active foreground app (up to 12h continuous + late-night 23:00+ slice)
        for ((pkg, s) in activeStart) {
            val dur = (nowMs - s).coerceAtLeast(0L)
            if (dur in 1_000L..43_200_000L) {
                totalMsMap[pkg] = (totalMsMap[pkg] ?: 0L) + dur
                if (nowMs > lateNightStartMs) {
                    val lateOverlap = nowMs - maxOf(s, lateNightStartMs)
                    if (lateOverlap > 0L) {
                        lateMsMap[pkg] = (lateMsMap[pkg] ?: 0L) + lateOverlap
                    }
                }
            }
        }

        val pm = context.packageManager
        return totalMsMap.entries
            .mapNotNull { (pkg, ms) ->
                val mins = (ms / 60_000L).toInt()
                if (mins < 1) return@mapNotNull null
                val lateMins = ((lateMsMap[pkg] ?: 0L) / 60_000L).toInt()
                val label = resolveAppLabel(pm, pkg)
                val cat = classifyCategory(pkg, label)
                AppUsageEntry(pkg, label, cat, mins, lateMins)
            }
            .sortedByDescending { it.minutes }
            .take(30)
    }

    /** Returns the package name of the app currently in foreground (or null). */
    fun getCurrentForegroundPackage(): String? {
        if (!hasUsagePermission()) return null
        val usm = context.getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
        val now = System.currentTimeMillis()
        val events = usm.queryEvents(now - 15_000L, now)
        val ev = UsageEvents.Event()
        var lastPkg: String? = null
        while (events.hasNextEvent()) {
            events.getNextEvent(ev)
            if (ev.eventType == UsageEvents.Event.ACTIVITY_RESUMED) {
                lastPkg = ev.packageName
            }
        }
        return lastPkg
    }

    fun resolveAppLabel(pm: PackageManager, pkg: String): String {
        KNOWN_APPS[pkg]?.first?.let { return it }
        return try {
            val info = pm.getApplicationInfo(pkg, 0)
            pm.getApplicationLabel(info).toString()
        } catch (_: Exception) {
            pkg.substringAfterLast('.').replaceFirstChar { it.uppercase() }
        }
    }

    private fun classifyCategory(pkg: String, label: String): String {
        KNOWN_APPS[pkg]?.second?.let { return it }
        val lower = "${pkg.lowercase()} ${label.lowercase()}"
        return when {
            listOf("instagram", "tiktok", "twitter", "reddit", "facebook", "snapchat", "threads").any { it in lower } -> "social"
            listOf("youtube", "netflix", "twitch", "primevideo", "disney", "kick").any { it in lower } -> "video"
            listOf("whatsapp", "telegram", "discord", "messenger", "signal").any { it in lower } -> "messaging"
            listOf("game", "valorant", "riot", "minecraft", "supercell", "pubg", "okey").any { it in lower } -> "game"
            listOf("docs", "sheets", "notion", "obsidian", "calendar", "gmail", "outlook", "classroom").any { it in lower } -> "work"
            else -> "other"
        }
    }

    fun readTodayUsageJsonArray(): JSONArray {
        val arr = JSONArray()
        for (item in readTodayUsage()) {
            arr.put(
                JSONObject()
                    .put("app_name", item.appName)
                    .put("category", item.category)
                    .put("minutes", item.minutes)
                    .put("late_night_minutes", item.lateNightMinutes)
                    .put("source", "android_usage_stats")
            )
        }
        return arr
    }

    fun syncToBackend(api: MiraApiClient): Int {
        val arr = readTodayUsageJsonArray()
        if (arr.length() == 0) return 0
        val payload = JSONObject()
            .put("entries", arr)
            .put("source", "android_usage_stats")
            .put("tz_offset_minutes", api.tzOffsetMinutes())
        val resp = api.postJson("/api/digital-wellbeing/sync", payload)
        return resp?.optInt("synced", 0) ?: 0
    }

    companion object {
        private val KNOWN_APPS = mapOf(
            "com.instagram.android" to ("Instagram" to "social"),
            "com.google.android.youtube" to ("YouTube" to "video"),
            "com.zhiliaoapp.musically" to ("TikTok" to "social"),
            "com.ss.android.ugc.trill" to ("TikTok" to "social"),
            "com.twitter.android" to ("X (Twitter)" to "social"),
            "com.whatsapp" to ("WhatsApp" to "messaging"),
            "org.telegram.messenger" to ("Telegram" to "messaging"),
            "com.discord" to ("Discord" to "messaging"),
            "com.reddit.frontpage" to ("Reddit" to "social"),
            "com.netflix.mediaclient" to ("Netflix" to "video"),
            "tv.twitch.android.app" to ("Twitch" to "video"),
            "com.spotify.music" to ("Spotify" to "other")
        )
    }
}

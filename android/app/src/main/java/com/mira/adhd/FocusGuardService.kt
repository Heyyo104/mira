package com.mira.adhd

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.util.Calendar

class FocusGuardService : Service() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var monitorJob: Job? = null

    private lateinit var prefs: MiraPrefs
    private lateinit var wellbeing: DigitalWellbeingManager
    private lateinit var overlay: LimitOverlayController
    private lateinit var powerManager: PowerManager

    private var awaySinceMs: Long = 0L
    private var lastAwayApp: String = ""
    private var lastNudgeSentMs: Long = 0L
    private var nudgeIdx: Int = 0
    private var lastKnownFgPkg: String? = null
    private val lastLimitAlertByApp = mutableMapOf<String, Long>()

    // Daily usage baseline cache (avoids scanning full midnight->now UsageEvents every 4s)
    private var cachedDayKey: String = ""
    private var cachedUsageFetchedAtMs: Long = 0L
    private val cachedBaseMinutesByApp = mutableMapOf<String, Int>()
    private var activeLimitedAppKey: String = ""
    private var activeLimitedLastTickMs: Long = 0L
    private val activeDeltaMsByApp = mutableMapOf<String, Long>()

    override fun onCreate() {
        super.onCreate()
        prefs = MiraPrefs(this)
        wellbeing = DigitalWellbeingManager(this)
        overlay = LimitOverlayController(this)
        powerManager = getSystemService(Context.POWER_SERVICE) as PowerManager
        createChannels()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                overlay.dismiss()
                stopSelf()
                return START_NOT_STICKY
            }
        }

        val notif = buildForegroundNotification()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(FG_NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(FG_NOTIF_ID, notif)
        }

        startMonitoringLoop()
        return START_STICKY
    }

    private fun startMonitoringLoop() {
        monitorJob?.cancel()
        monitorJob = scope.launch {
            while (isActive) {
                val screenOn = try { powerManager.isInteractive } catch (_: Exception) { true }
                if (!screenOn) {
                    awaySinceMs = 0L
                    lastAwayApp = ""
                    lastKnownFgPkg = null
                    activeLimitedAppKey = ""
                    activeLimitedLastTickMs = 0L
                    delay(POLL_SCREEN_OFF_MS)
                    continue
                }
                try {
                    checkForegroundApp()
                } catch (_: Exception) {
                }
                val intervalMs = if (prefs.focusRunning && prefs.focusLeaveNudgeSec > 0) {
                    POLL_FOCUS_ACTIVE_MS
                } else {
                    POLL_LIMITS_ONLY_MS
                }
                delay(intervalMs)
            }
        }
    }

    private fun currentDayKey(): String {
        val cal = Calendar.getInstance()
        return "${cal.get(Calendar.YEAR)}-${cal.get(Calendar.DAY_OF_YEAR)}"
    }

    private fun getCachedTodayMinutes(targetAppName: String, nowMs: Long): Int {
        val appKey = targetAppName.lowercase()
        val dayKey = currentDayKey()
        val cacheExpired = (dayKey != cachedDayKey) ||
            (cachedUsageFetchedAtMs == 0L) ||
            (nowMs - cachedUsageFetchedAtMs >= USAGE_CACHE_TTL_MS)

        if (cacheExpired) {
            val todayUsage = wellbeing.readTodayUsage()
            cachedBaseMinutesByApp.clear()
            activeDeltaMsByApp.clear()
            for (entry in todayUsage) {
                cachedBaseMinutesByApp[entry.appName.lowercase()] = entry.minutes
            }
            cachedDayKey = dayKey
            cachedUsageFetchedAtMs = nowMs
            activeLimitedAppKey = appKey
            activeLimitedLastTickMs = nowMs
            return cachedBaseMinutesByApp[appKey] ?: 0
        }

        // Accumulate elapsed delta per app so A -> B -> A switches never lose elapsed time before cache refresh
        if (activeLimitedLastTickMs > 0L && activeLimitedAppKey.isNotEmpty()) {
            val tickDelta = (nowMs - activeLimitedLastTickMs).coerceIn(0L, USAGE_CACHE_TTL_MS)
            activeDeltaMsByApp[activeLimitedAppKey] = (activeDeltaMsByApp[activeLimitedAppKey] ?: 0L) + tickDelta
        }
        activeLimitedAppKey = appKey
        activeLimitedLastTickMs = nowMs

        val baseMinutes = cachedBaseMinutesByApp[appKey] ?: 0
        val extraMin = ((activeDeltaMsByApp[appKey] ?: 0L) / 60_000L).toInt()
        return baseMinutes + extraMin
    }

    private fun checkForegroundApp() {
        if (!wellbeing.hasUsagePermission()) return
        val queriedPkg = wellbeing.getCurrentForegroundPackage()
        if (queriedPkg != null) {
            lastKnownFgPkg = queriedPkg
        }
        val fgPkg = lastKnownFgPkg ?: return
        val now = System.currentTimeMillis()

        // 1) Friendly, playful Focus-Leave Nudge when focus is running & user drifts to another app
        if (prefs.focusRunning && prefs.focusLeaveNudgeSec > 0) {
            val isSelfOrLauncher = fgPkg == packageName || fgPkg.contains("launcher") || fgPkg == "com.android.systemui"
            if (isSelfOrLauncher) {
                awaySinceMs = 0L
                lastAwayApp = ""
            } else {
                val appLabel = wellbeing.resolveAppLabel(packageManager, fgPkg)
                if (awaySinceMs == 0L || lastAwayApp != appLabel) {
                    awaySinceMs = now
                    lastAwayApp = appLabel
                }
                val awaySec = (now - awaySinceMs) / 1000L
                val cooldownOk = (now - lastNudgeSentMs) >= 120_000L
                if (awaySec >= prefs.focusLeaveNudgeSec && cooldownOk) {
                    lastNudgeSentMs = now
                    val template = FRIENDLY_NUDGES[nudgeIdx % FRIENDLY_NUDGES.size]
                    nudgeIdx++
                    val body = template
                        .replace("{app}", appLabel)
                        .replace("{task}", prefs.focusTaskTitle)
                    sendGentleNudge("MİRA · Odak Yoklaması", body, DRIFT_NOTIF_ID)
                }
            }
        } else {
            awaySinceMs = 0L
        }

        // 2) Gentle App Daily Limits (uses 45s cached baseline instead of rescanning full day every tick)
        val limits = prefs.getLimitsArray()
        if (limits.length() == 0 || fgPkg == packageName) {
            activeLimitedAppKey = ""
            return
        }
        val fgLabel = wellbeing.resolveAppLabel(packageManager, fgPkg)
        var matchedAnyLimit = false
        for (i in 0 until limits.length()) {
            val lim = limits.optJSONObject(i) ?: continue
            if (!lim.optBoolean("enabled", true)) continue
            val targetName = lim.optString("app_name", "")
            if (!targetName.equals(fgLabel, ignoreCase = true)) continue

            matchedAnyLimit = true
            val limitMin = lim.optInt("daily_limit_minutes", 30)
            if (now < prefs.getSnoozeUntil(targetName)) continue

            val usedMinutes = getCachedTodayMinutes(targetName, now)
            if (usedMinutes >= limitMin) {
                val lastAlert = lastLimitAlertByApp[targetName.lowercase()] ?: 0L
                if (now - lastAlert >= 300_000L) {
                    lastLimitAlertByApp[targetName.lowercase()] = now
                    if (overlay.canDrawOverlay()) {
                        overlay.showGentleLimitCard(targetName, limitMin) {
                            prefs.setSnoozeMinutes(targetName, 5)
                        }
                    } else {
                        sendGentleNudge(
                            "MİRA · $targetName Sınırı",
                            "$targetName için $limitMin dk hedefine ulaştın (şu an $usedMinutes dk). Yargı yok — istersen MİRA'ya dönüp küçük adımla devam edelim.",
                            LIMIT_NOTIF_ID + i
                        )
                    }
                }
            }
        }
        if (!matchedAnyLimit) {
            activeLimitedAppKey = ""
            activeLimitedLastTickMs = 0L
        }
    }

    private fun buildForegroundNotification(): Notification {
        val openIntent = PendingIntent.getActivity(
            this, 0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        val text = if (prefs.focusRunning) {
            "Odak aktif: ${prefs.focusTaskTitle}"
        } else {
            "Nazik uygulama sınırları arka planda izleniyor"
        }
        return NotificationCompat.Builder(this, CHANNEL_GUARD)
            .setSmallIcon(R.drawable.ic_mira_logo)
            .setContentTitle("MİRA Odak & Denge")
            .setContentText(text)
            .setContentIntent(openIntent)
            .setOngoing(true)
            .setSilent(true)
            .build()
    }

    private fun sendGentleNudge(title: String, body: String, notifId: Int) {
        val openIntent = PendingIntent.getActivity(
            this, notifId,
            Intent(this, MainActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            },
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val notif = NotificationCompat.Builder(this, CHANNEL_NUDGE)
            .setSmallIcon(R.drawable.ic_mira_logo)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setContentIntent(openIntent)
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .build()
        nm.notify(notifId, notif)
    }

    private fun createChannels() {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL_GUARD, "MİRA Arka Plan Koruyucu", NotificationManager.IMPORTANCE_LOW)
        )
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL_NUDGE, "MİRA Nazik Hatırlatmalar", NotificationManager.IMPORTANCE_HIGH)
        )
    }

    override fun onDestroy() {
        overlay.dismiss()
        scope.cancel()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    companion object {
        const val CHANNEL_GUARD = "mira_guard_channel"
        const val CHANNEL_NUDGE = "mira_nudge_channel"
        const val FG_NOTIF_ID = 4101
        const val DRIFT_NOTIF_ID = 4102
        const val LIMIT_NOTIF_ID = 4200
        const val ACTION_STOP = "com.mira.adhd.STOP_GUARD"

        private const val POLL_FOCUS_ACTIVE_MS = 5_000L
        private const val POLL_LIMITS_ONLY_MS = 10_000L
        private const val POLL_SCREEN_OFF_MS = 15_000L
        private const val USAGE_CACHE_TTL_MS = 45_000L

        private val FRIENDLY_NUDGES = listOf(
            "Psst! {app} tarafına dalmış gibisin — yargı yok ama '{task}' masada seni bekliyor 🙂",
            "Odağın {app} içinde küçük bir tatile çıkmış olabilir; 2 dakikalığına '{task}' işine dönelim mi? 🧭",
            "Hey, sayaç hâlâ çalışıyor! Mola istiyorsan duraklatıp rahatça dinlen, yoksa '{task}' için buradayım ☕",
            "Küçük dost hatırlatması: {app} güzel ama '{task}' adımını bitirince çok rahatlayacaksın ✨"
        )

        fun startOrUpdate(context: Context) {
            val prefs = MiraPrefs(context)
            val hasLimits = prefs.getLimitsArray().length() > 0
            if (!prefs.focusRunning && !hasLimits) {
                context.stopService(Intent(context, FocusGuardService::class.java))
                return
            }
            val intent = Intent(context, FocusGuardService::class.java)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
        }
    }
}

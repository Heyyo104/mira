package com.mira.adhd

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import java.util.concurrent.TimeUnit

/**
 * Periodically syncs Android Digital Wellbeing (UsageStats) and Health Connect (Samsung Health / Smartwatch)
 * every 30 minutes in the background — works both in 100% Offline Standalone mode and Server Sync mode!
 */
class MiraBackgroundSyncWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result {
        val prefs = MiraPrefs(applicationContext)
        val api = MiraApiClient(prefs)
        val wellbeing = DigitalWellbeingManager(applicationContext)
        val health = HealthConnectManager(applicationContext)

        try {
            if (wellbeing.hasUsagePermission()) {
                val usageArr = wellbeing.readTodayUsageJsonArray()
                if (usageArr.length() > 0) {
                    prefs.pendingUsageSnapshotJson = usageArr.toString()
                    if (!prefs.useOfflineStandalone || api.hasPairedRemoteServer()) {
                        val synced = wellbeing.syncToBackend(api)
                        if (synced > 0 && !prefs.useOfflineStandalone) {
                            prefs.pendingUsageSnapshotJson = "[]"
                        }
                    }
                }
            }

            if (health.isAvailable() && health.hasAnyPermission()) {
                val healthArr = health.readLast7DaysJsonArray()
                if (healthArr.length() > 0) {
                    prefs.pendingHealthSnapshotJson = healthArr.toString()
                    if (!prefs.useOfflineStandalone || api.hasPairedRemoteServer()) {
                        val synced = health.syncLast7DaysToBackend(api)
                        if (synced > 0 && !prefs.useOfflineStandalone) {
                            prefs.pendingHealthSnapshotJson = "[]"
                        }
                    }
                }
            }

            if (!prefs.useOfflineStandalone) {
                api.fetchBootstrap()?.let { boot ->
                    boot.optJSONArray("limits")?.let { prefs.cachedLimitsJson = it.toString() }
                    boot.optJSONArray("routines")?.let { prefs.cachedRoutinesJson = it.toString() }
                    boot.optJSONArray("medications")?.let { prefs.cachedMedsJson = it.toString() }
                    boot.optJSONObject("next_task")?.let { nt ->
                        prefs.cachedNextTaskTitle = nt.optString("title", prefs.cachedNextTaskTitle)
                        prefs.cachedNextTaskStep = nt.optString("next_step", prefs.cachedNextTaskStep)
                    }
                    ReminderScheduler.scheduleAllFromPrefs(applicationContext)
                }
            }
            FocusGuardService.startOrUpdate(applicationContext)
            MiraAppWidgetProvider.requestUpdate(applicationContext)
            return Result.success()
        } catch (_: Exception) {
            return Result.retry()
        }
    }

    companion object {
        private const val UNIQUE_WORK_NAME = "mira_periodic_bg_sync"

        fun schedulePeriodic(context: Context) {
            val req = PeriodicWorkRequestBuilder<MiraBackgroundSyncWorker>(30, TimeUnit.MINUTES)
                .build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(
                UNIQUE_WORK_NAME,
                ExistingPeriodicWorkPolicy.KEEP,
                req
            )
        }
    }
}

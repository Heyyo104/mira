package com.mira.adhd

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Dedicated exported receiver ONLY for system boot / app-update broadcasts so
 * alarms, focus guard, and widgets recover reliably after device reboot while
 * keeping ReminderAlarmReceiver (ACTION_REMINDER_FIRE / ACTION_MED_TAKEN) private.
 */
class BootCompletedReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action ?: return
        if (action == Intent.ACTION_BOOT_COMPLETED || action == Intent.ACTION_MY_PACKAGE_REPLACED) {
            ReminderScheduler.scheduleAllFromPrefs(context)
            FocusGuardService.startOrUpdate(context)
            MiraBackgroundSyncWorker.schedulePeriodic(context)
            MiraAppWidgetProvider.requestUpdate(context)
        }
    }
}

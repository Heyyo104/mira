package com.mira.adhd

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

class ReminderAlarmReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            ACTION_MED_TAKEN -> {
                val medId = intent.getStringExtra("item_id") ?: return
                val stime = intent.getStringExtra("scheduled_time") ?: "09:00"
                val notifId = intent.getIntExtra("notif_id", 0)
                val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                nm.cancel(notifId)
                val pending = goAsync()
                CoroutineScope(Dispatchers.IO).launch {
                    try {
                        val prefs = MiraPrefs(context)
                        val sentToServer = if (!prefs.useOfflineStandalone) {
                            MiraApiClient(prefs).logMedicationTaken(medId, stime)
                        } else {
                            false
                        }
                        if (!sentToServer) {
                            // Persist locally in offline queue so MainActivity/offline_engine.js ingests it with zero data loss!
                            prefs.enqueuePendingMedLog(medId, stime, "taken")
                            val syncIntent = Intent(ACTION_PENDING_MED_LOGGED).setPackage(context.packageName)
                            context.sendBroadcast(syncIntent)
                        }
                    } finally {
                        pending.finish()
                    }
                }
            }
            ACTION_FIRE -> {
                val kind = intent.getStringExtra("kind") ?: "routine"
                val itemId = intent.getStringExtra("item_id") ?: ""
                val title = intent.getStringExtra("title") ?: "MİRA Hatırlatıcı"
                val body = intent.getStringExtra("body") ?: ""
                val stime = intent.getStringExtra("scheduled_time") ?: "09:00"
                val notifId = "${kind}_${itemId}_${stime}".hashCode()

                val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                nm.createNotificationChannel(
                    NotificationChannel(CHANNEL_ALARM, "MİRA Rutin ve İlaç", NotificationManager.IMPORTANCE_HIGH)
                )

                val openPi = PendingIntent.getActivity(
                    context, notifId,
                    Intent(context, MainActivity::class.java),
                    PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
                )

                val prefix = if (kind == "med") "İlaç: " else "Rutin: "
                val builder = NotificationCompat.Builder(context, CHANNEL_ALARM)
                    .setSmallIcon(R.drawable.ic_mira_logo)
                    .setContentTitle("$prefix$title ($stime)")
                    .setContentText(body)
                    .setContentIntent(openPi)
                    .setAutoCancel(true)
                    .setPriority(NotificationCompat.PRIORITY_HIGH)

                if (kind == "med" && itemId.isNotBlank()) {
                    val takenIntent = Intent(context, ReminderAlarmReceiver::class.java).apply {
                        action = ACTION_MED_TAKEN
                        putExtra("item_id", itemId)
                        putExtra("scheduled_time", stime)
                        putExtra("notif_id", notifId)
                    }
                    val takenPi = PendingIntent.getBroadcast(
                        context, notifId + 1, takenIntent,
                        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
                    )
                    builder.addAction(0, "Aldım ✓", takenPi)
                }

                nm.notify(notifId, builder.build())
                ReminderScheduler.scheduleAllFromPrefs(context)
            }
        }
    }

    companion object {
        const val CHANNEL_ALARM = "mira_alarm_channel"
        const val ACTION_FIRE = "com.mira.adhd.ACTION_REMINDER_FIRE"
        const val ACTION_MED_TAKEN = "com.mira.adhd.ACTION_MED_TAKEN"
        const val ACTION_PENDING_MED_LOGGED = "com.mira.adhd.ACTION_PENDING_MED_LOGGED"
    }
}

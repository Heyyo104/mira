package com.mira.adhd

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import org.json.JSONArray
import java.util.Calendar

object ReminderScheduler {

    @Synchronized
    fun scheduleAllFromPrefs(context: Context) {
        val prefs = MiraPrefs(context)
        val previousKeys = prefs.scheduledAlarmKeys
        val activeKeys = mutableSetOf<String>()

        val routines = try { JSONArray(prefs.cachedRoutinesJson) } catch (_: Exception) { JSONArray() }
        val meds = try { JSONArray(prefs.cachedMedsJson) } catch (_: Exception) { JSONArray() }

        for (i in 0 until routines.length()) {
            val r = routines.optJSONObject(i) ?: continue
            if (!r.optBoolean("enabled", true)) continue
            val id = r.optString("id")
            val title = r.optString("title", "Rutin")
            val details = r.optString("details", "Şimdi küçük bir adım atma zamanı.")
            val times = r.optJSONArray("times") ?: continue
            val days = r.optJSONArray("weekdays") ?: continue
            for (t in 0 until times.length()) {
                val hhmm = times.optString(t)
                val key = scheduleNextOccurrence(context, "routine", id, title, details, hhmm, days)
                if (key != null) activeKeys.add(key)
            }
        }

        for (i in 0 until meds.length()) {
            val m = meds.optJSONObject(i) ?: continue
            if (!m.optBoolean("enabled", true)) continue
            val id = m.optString("id")
            val name = m.optString("name", "İlaç")
            val instr = m.optString("prescribed_instructions", "Reçetelediğin saatin geldi.")
            val times = m.optJSONArray("times") ?: continue
            val days = m.optJSONArray("weekdays") ?: continue
            for (t in 0 until times.length()) {
                val hhmm = times.optString(t)
                val key = scheduleNextOccurrence(context, "med", id, name, instr, hhmm, days)
                if (key != null) activeKeys.add(key)
            }
        }

        // Cancel any previously scheduled alarms that were deleted or disabled (prevents ghost med alarms!)
        val staleKeys = previousKeys - activeKeys
        if (staleKeys.isNotEmpty()) {
            val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
            for (oldKey in staleKeys) {
                val reqCode = oldKey.hashCode()
                val intent = Intent(context, ReminderAlarmReceiver::class.java).apply {
                    action = ReminderAlarmReceiver.ACTION_FIRE
                }
                val pi = PendingIntent.getBroadcast(
                    context, reqCode, intent,
                    PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE
                )
                if (pi != null) {
                    am.cancel(pi)
                    pi.cancel()
                }
            }
        }
        prefs.scheduledAlarmKeys = activeKeys
    }

    private fun scheduleNextOccurrence(
        context: Context,
        kind: String,
        itemId: String,
        title: String,
        body: String,
        hhmm: String,
        weekdays: JSONArray
    ): String? {
        val parts = hhmm.split(":")
        if (parts.size != 2) return null
        val hour = parts[0].toIntOrNull() ?: return null
        val minute = parts[1].toIntOrNull() ?: return null
        if (hour !in 0..23 || minute !in 0..59) return null

        val allowedPyDays = mutableSetOf<Int>()
        for (i in 0 until weekdays.length()) {
            val d = weekdays.optInt(i, -1)
            if (d in 0..6) allowedPyDays.add(d)
        }
        if (allowedPyDays.isEmpty()) return null

        val now = Calendar.getInstance()
        var target: Calendar? = null
        for (addDay in 0..7) {
            val cand = (now.clone() as Calendar).apply {
                add(Calendar.DAY_OF_YEAR, addDay)
                set(Calendar.HOUR_OF_DAY, hour)
                set(Calendar.MINUTE, minute)
                set(Calendar.SECOND, 0)
                set(Calendar.MILLISECOND, 0)
            }
            // Calendar.MONDAY = 2 -> Python weekday 0
            val pyDay = (cand.get(Calendar.DAY_OF_WEEK) + 5) % 7
            if (pyDay in allowedPyDays && cand.timeInMillis > now.timeInMillis + 5_000L) {
                target = cand
                break
            }
        }
        val fireAt = target?.timeInMillis ?: return null
        val alarmKey = "${kind}_${itemId}_${hhmm}"
        val reqCode = alarmKey.hashCode()

        val intent = Intent(context, ReminderAlarmReceiver::class.java).apply {
            action = ReminderAlarmReceiver.ACTION_FIRE
            putExtra("kind", kind)
            putExtra("item_id", itemId)
            putExtra("title", title)
            putExtra("body", body)
            putExtra("scheduled_time", hhmm)
        }
        val pi = PendingIntent.getBroadcast(
            context, reqCode, intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !am.canScheduleExactAlarms()) {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, fireAt, pi)
            } else {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, fireAt, pi)
            }
        } catch (_: SecurityException) {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, fireAt, pi)
        }
        return alarmKey
    }
}

package com.mira.adhd

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

class MiraAppWidgetProvider : AppWidgetProvider() {

    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        val pending = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            try {
                val prefs = MiraPrefs(context)
                val data = if (prefs.useOfflineStandalone) null else MiraApiClient(prefs).fetchWidget()
                val title = data?.optJSONObject("next_task")?.optString("title") ?: prefs.cachedNextTaskTitle
                val step = data?.optString("active_micro_step") ?: prefs.cachedNextTaskStep
                val lowBat = data?.optBoolean("low_battery_mode", prefs.cachedLowBattery) ?: prefs.cachedLowBattery

                for (widgetId in appWidgetIds) {
                    val views = RemoteViews(context.packageName, R.layout.widget_mira).apply {
                        setTextViewText(R.id.wTaskTitle, title)
                        setTextViewText(R.id.wTaskStep, step)
                        setTextViewText(R.id.wModeBadge, if (lowBat) "🔋 Düşük Pil" else "Normal")
                        setOnClickPendingIntent(R.id.wBtnOpen, deepLinkPi(context, 1, ""))
                        setOnClickPendingIntent(R.id.wBtnVoice, deepLinkPi(context, 2, "voice"))
                        setOnClickPendingIntent(R.id.wBtnSupport, deepLinkPi(context, 3, "support"))
                    }
                    appWidgetManager.updateAppWidget(widgetId, views)
                }
            } finally {
                pending.finish()
            }
        }
    }

    private fun deepLinkPi(context: Context, reqCode: Int, actionParam: String): PendingIntent {
        val intent = Intent(context, MainActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            if (actionParam.isNotBlank()) putExtra("mira_action", actionParam)
        }
        return PendingIntent.getActivity(
            context, reqCode, intent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
    }

    companion object {
        fun requestUpdate(context: Context) {
            val mgr = AppWidgetManager.getInstance(context)
            val ids = mgr.getAppWidgetIds(ComponentName(context, MiraAppWidgetProvider::class.java))
            if (ids.isEmpty()) return
            val intent = Intent(context, MiraAppWidgetProvider::class.java).apply {
                action = AppWidgetManager.ACTION_APPWIDGET_UPDATE
                putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids)
            }
            context.sendBroadcast(intent)
        }
    }
}

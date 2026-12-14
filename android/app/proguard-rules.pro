# MİRA v1.9 ProGuard / R8 Rules
# Keep JavaScript bridge methods exposed to WebView
-keepclassmembers class com.mira.adhd.MiraJsBridge {
    @android.webkit.JavascriptInterface <methods>;
}
-keepattributes *Annotation*

# Keep BroadcastReceivers, Services and AppWidgetProvider referenced in AndroidManifest.xml
-keep class com.mira.adhd.FocusGuardService { *; }
-keep class com.mira.adhd.BootCompletedReceiver { *; }
-keep class com.mira.adhd.ReminderAlarmReceiver { *; }
-keep class com.mira.adhd.MiraAppWidgetProvider { *; }
-keep class com.mira.adhd.MiraBackgroundSyncWorker { *; }

# Health Connect & Kotlin Coroutines safety
-keep class androidx.health.connect.client.** { *; }
-dontwarn androidx.health.connect.client.**

package com.mira.adhd

import android.webkit.JavascriptInterface

class MiraJsBridge(private val activity: MainActivity) {

    private fun isTrusted(): Boolean = activity.isTrustedBridgeOrigin()

    @JavascriptInterface
    fun isNativeAndroid(): Boolean = true

    @JavascriptInterface
    fun getPlatform(): String = "android"

    @JavascriptInterface
    fun getPermissionStatusJson(): String {
        if (!isTrusted()) return "{}"
        return activity.buildPermissionStatusJson()
    }

    @JavascriptInterface
    fun setThemeMode(mode: String) {
        if (!isTrusted()) return
        activity.applySystemBarTheme(mode == "dark")
    }

    @JavascriptInterface
    fun onFocusStateChanged(running: Boolean, taskTitle: String, leaveSec: Int) {
        if (!isTrusted()) return
        val prefs = MiraPrefs(activity)
        prefs.focusRunning = running
        prefs.focusTaskTitle = taskTitle.take(120)
        prefs.focusLeaveNudgeSec = leaveSec.coerceIn(0, 300)
        FocusGuardService.startOrUpdate(activity)
    }

    @JavascriptInterface
    fun mirrorOfflineState(jsonStr: String) {
        if (!isTrusted()) return
        activity.ingestOfflineMirrorJson(jsonStr)
    }

    @JavascriptInterface
    fun clearPendingMedLogs() {
        if (!isTrusted()) return
        MiraPrefs(activity).clearPendingMedLogs()
    }

    @JavascriptInterface
    fun clearPendingUsageSnapshot() {
        if (!isTrusted()) return
        MiraPrefs(activity).clearPendingUsageSnapshot()
    }

    @JavascriptInterface
    fun clearPendingHealthSnapshot() {
        if (!isTrusted()) return
        MiraPrefs(activity).clearPendingHealthSnapshot()
    }

    @JavascriptInterface
    fun clearPendingSnapshots() {
        if (!isTrusted()) return
        MiraPrefs(activity).clearPendingTelemetrySnapshots()
    }

    @JavascriptInterface
    fun syncDigitalWellbeingNow() {
        if (!isTrusted()) return
        activity.triggerDigitalWellbeingSync()
    }

    @JavascriptInterface
    fun syncHealthNow() {
        if (!isTrusted()) return
        activity.triggerHealthConnectSync()
    }

    @JavascriptInterface
    fun syncHealthConnectNow() {
        if (!isTrusted()) return
        activity.triggerHealthConnectSync()
    }

    @JavascriptInterface
    fun syncAlarmsNow() {
        if (!isTrusted()) return
        activity.refreshBootstrapAndServices()
    }

    @JavascriptInterface
    fun syncLimitsNow() {
        if (!isTrusted()) return
        activity.refreshBootstrapAndServices()
    }

    @JavascriptInterface
    fun requestUsagePermission() {
        if (!isTrusted()) return
        DigitalWellbeingManager(activity).openUsagePermissionSettings()
    }

    @JavascriptInterface
    fun requestHealthPermission() {
        if (!isTrusted()) return
        activity.launchHealthConnectPermissions()
    }

    @JavascriptInterface
    fun requestHealthConnectPermission() {
        if (!isTrusted()) return
        activity.launchHealthConnectPermissions()
    }

    @JavascriptInterface
    fun requestOverlayPermission() {
        if (!isTrusted()) return
        activity.openOverlayPermissionSettings()
    }

    @JavascriptInterface
    fun requestNotificationPermission() {
        if (!isTrusted()) return
        activity.requestNotificationPermissionIfNeeded()
    }

    @JavascriptInterface
    fun saveSyncCredentials(serverUrl: String, token: String) {
        if (!isTrusted()) return
        val cleanUrl = serverUrl.trim().trimEnd('/')
        val cleanTok = token.trim()
        val prefs = MiraPrefs(activity)
        if (cleanUrl.isEmpty() || cleanTok.isEmpty()) {
            prefs.syncServerUrl = ""
            prefs.apiToken = ""
            prefs.apiTokenHost = ""
            return
        }
        if (!MiraApiClient.isAllowedServerUrl(cleanUrl)) return
        prefs.syncServerUrl = cleanUrl
        prefs.apiToken = cleanTok
        prefs.apiTokenHost = MiraApiClient.extractHost(cleanUrl) ?: ""
    }

    @JavascriptInterface
    fun openServerUrlDialog() {
        if (!isTrusted()) return
        activity.showServerUrlDialog()
    }

    @JavascriptInterface
    fun openExternalAuthUrl(url: String) {
        if (!isTrusted()) return
        activity.openExternalAuthBrowser(url)
    }
}

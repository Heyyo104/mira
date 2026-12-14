package com.mira.adhd

import android.Manifest
import android.annotation.SuppressLint
import android.app.AlertDialog
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.health.connect.client.PermissionController
import androidx.lifecycle.lifecycleScope
import androidx.webkit.WebViewAssetLoader
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var prefs: MiraPrefs
    private lateinit var api: MiraApiClient
    private lateinit var wellbeing: DigitalWellbeingManager
    private lateinit var healthConnect: HealthConnectManager
    private lateinit var assetLoader: WebViewAssetLoader

    @Volatile
    private var healthGrantedCache: Boolean = false

    @Volatile
    private var currentWebUrl: String = ""

    @Volatile
    private var pendingOAuthCallbackJson: String? = null

    private var fileUploadCallback: ValueCallback<Array<Uri>>? = null

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val cb = fileUploadCallback
        fileUploadCallback = null
        if (cb != null) {
            val uris = WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data)
            cb.onReceiveValue(uris)
        }
    }

    private val pendingMedReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            pushCachedNativeDataToWeb()
        }
    }

    private val notifPermLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        Toast.makeText(this, if (granted) "Bildirimler açıldı." else "Bildirim izni verilmedi.", Toast.LENGTH_SHORT).show()
        notifyWebSynced("perms", "")
    }

    private val audioPermLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) {}

    private val healthPermLauncher = registerForActivityResult(
        PermissionController.createRequestPermissionResultContract()
    ) { granted ->
        healthGrantedCache = granted.isNotEmpty()
        notifyWebSynced("perms", "")
        if (granted.isNotEmpty()) {
            triggerHealthConnectSync()
        } else {
            Toast.makeText(this, "Health Connect izni verilmedi.", Toast.LENGTH_SHORT).show()
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        prefs = MiraPrefs(this)
        api = MiraApiClient(prefs)
        wellbeing = DigitalWellbeingManager(this)
        healthConnect = HealthConnectManager(this)

        assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        val bridge = MiraJsBridge(this)
        webView = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            addJavascriptInterface(bridge, "MiraNativeBridge")
            addJavascriptInterface(bridge, "MiraAndroidBridge")

            webChromeClient = object : WebChromeClient() {
                override fun onPermissionRequest(request: PermissionRequest) {
                    runOnUiThread {
                        val wantsAudio = request.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)
                        if (!wantsAudio) {
                            request.deny()
                            return@runOnUiThread
                        }
                        if (ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.RECORD_AUDIO)
                            == PackageManager.PERMISSION_GRANTED
                        ) {
                            // Strictly grant ONLY audio capture (never camera or arbitrary resources)
                            request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
                        } else {
                            audioPermLauncher.launch(Manifest.permission.RECORD_AUDIO)
                            request.deny()
                        }
                    }
                }

                override fun onShowFileChooser(
                    webView: WebView?,
                    filePathCallback: ValueCallback<Array<Uri>>?,
                    fileChooserParams: FileChooserParams?
                ): Boolean {
                    fileUploadCallback?.onReceiveValue(null)
                    fileUploadCallback = filePathCallback
                    return try {
                        val chooserIntent = fileChooserParams?.createIntent() ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                            addCategory(Intent.CATEGORY_OPENABLE)
                            type = "image/*"
                        }
                        fileChooserLauncher.launch(chooserIntent)
                        true
                    } catch (_: Exception) {
                        fileUploadCallback?.onReceiveValue(null)
                        fileUploadCallback = null
                        Toast.makeText(this@MainActivity, "Galeri/dosya seçici açılamadı.", Toast.LENGTH_SHORT).show()
                        false
                    }
                }
            }

            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                    return assetLoader.shouldInterceptRequest(request.url)
                }

                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    val uri = request.url ?: return false
                    val scheme = (uri.scheme ?: "").lowercase()
                    if (scheme == "http" || scheme == "https" || scheme == "mailto") {
                        val host = (uri.host ?: "").lowercase()
                        val serverHost = try { Uri.parse(prefs.serverUrl).host?.lowercase() ?: "" } catch (_: Exception) { "" }
                        val isInternal = host == "appassets.androidplatform.net"
                            || host == "localhost"
                            || host == "127.0.0.1"
                            || (serverHost.isNotEmpty() && host == serverHost)
                        if (!isInternal) {
                            return try {
                                startActivity(Intent(Intent.ACTION_VIEW, uri))
                                true
                            } catch (_: Exception) {
                                Toast.makeText(this@MainActivity, "Bağlantı harici tarayıcıda açılamadı.", Toast.LENGTH_SHORT).show()
                                true
                            }
                        }
                    }
                    return false
                }

                override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) {
                    super.onPageStarted(view, url, favicon)
                    currentWebUrl = url ?: ""
                }

                override fun onPageFinished(view: WebView, url: String) {
                    super.onPageFinished(view, url)
                    currentWebUrl = url
                    refreshPermissionsAndPushCachedData()
                    flushPendingOAuthCallback()
                }

                override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                    if (request.isForMainFrame && !prefs.useOfflineStandalone && request.url?.host != "appassets.androidplatform.net") {
                        // Session-only fallback: do NOT permanently overwrite prefs.useOfflineStandalone
                        Toast.makeText(this@MainActivity, "Sunucuya geçici ulaşılamadı — bu oturum için yerel mod açıldı.", Toast.LENGTH_LONG).show()
                        loadMiraUrl(forceOfflineFallback = true)
                    }
                }
            }
        }
        setContentView(webView)
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) webView.goBack() else finish()
            }
        })

        ContextCompat.registerReceiver(
            this,
            pendingMedReceiver,
            IntentFilter(ReminderAlarmReceiver.ACTION_PENDING_MED_LOGGED),
            ContextCompat.RECEIVER_NOT_EXPORTED
        )

        requestNotificationPermissionIfNeeded()
        MiraBackgroundSyncWorker.schedulePeriodic(this)
        captureOAuthDeepLink(intent)
        loadMiraUrl(intent?.getStringExtra("mira_action"))
        refreshBootstrapAndServices()
    }

    override fun onDestroy() {
        try { unregisterReceiver(pendingMedReceiver) } catch (_: Exception) {}
        super.onDestroy()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (captureOAuthDeepLink(intent)) {
            flushPendingOAuthCallback()
            return
        }
        val act = intent.getStringExtra("mira_action")
        if (!act.isNullOrBlank()) loadMiraUrl(act)
    }

    private fun captureOAuthDeepLink(intent: Intent?): Boolean {
        val data = intent?.data ?: return false
        if (data.scheme?.lowercase() != "mira" || data.host?.lowercase() != "auth") return false
        val payload = JSONObject()
        data.getQueryParameter("code")?.let { payload.put("code", it) }
        data.getQueryParameter("error_description")?.let { payload.put("error", it) }
        data.getQueryParameter("error")?.let { if (!payload.has("error")) payload.put("error", it) }
        // Guvenlik: Implicit #access_token derin baglantilari reddedilir; yalnizca PKCE code kabul edilir.
        if (payload.length() == 0) return false
        pendingOAuthCallbackJson = payload.toString()
        return true
    }

    private fun flushPendingOAuthCallback() {
        val raw = pendingOAuthCallbackJson ?: return
        pendingOAuthCallbackJson = null
        val escaped = JSONObject.quote(raw)
        runOnUiThread {
            webView.evaluateJavascript("window.onMiraOAuthCallback && window.onMiraOAuthCallback($escaped);", null)
        }
    }

    fun openExternalAuthBrowser(rawUrl: String) {
        val uri = try { Uri.parse(rawUrl.trim()) } catch (_: Exception) { return }
        val scheme = (uri.scheme ?: "").lowercase()
        val host = (uri.host ?: "").lowercase()
        val path = uri.path ?: ""
        val allowed = scheme == "https" &&
            (host.endsWith(".supabase.co") || host.endsWith(".supabase.in")) &&
            path.startsWith("/auth/v1/authorize")
        if (!allowed) return
        runOnUiThread {
            try {
                startActivity(Intent(Intent.ACTION_VIEW, uri))
            } catch (_: Exception) {
                Toast.makeText(this, "Google girişi için harici tarayıcı açılamadı.", Toast.LENGTH_LONG).show()
            }
        }
    }

    override fun onResume() {
        super.onResume()
        lifecycleScope.launch(Dispatchers.IO) {
            healthGrantedCache = healthConnect.isAvailable() && healthConnect.hasAnyPermission()
            if (wellbeing.hasUsagePermission()) {
                val arr = wellbeing.readTodayUsageJsonArray()
                if (arr.length() > 0) {
                    prefs.pendingUsageSnapshotJson = arr.toString()
                    if (!prefs.useOfflineStandalone || api.hasPairedRemoteServer()) wellbeing.syncToBackend(api)
                }
            }
            if (healthGrantedCache) {
                val arr = healthConnect.readLast7DaysJsonArray()
                if (arr.length() > 0) {
                    prefs.pendingHealthSnapshotJson = arr.toString()
                    if (!prefs.useOfflineStandalone || api.hasPairedRemoteServer()) healthConnect.syncLast7DaysToBackend(api)
                }
            }
            // Always refresh permission badge in WebView even when no new records arrived
            notifyWebSynced("perms", "")
            pushCachedNativeDataToWeb()
        }
    }

    private fun refreshPermissionsAndPushCachedData() {
        lifecycleScope.launch(Dispatchers.IO) {
            healthGrantedCache = healthConnect.isAvailable() && healthConnect.hasAnyPermission()
            notifyWebSynced("perms", "")
            pushCachedNativeDataToWeb()
        }
    }

    fun isTrustedBridgeOrigin(): Boolean {
        val urlStr = currentWebUrl
        if (urlStr.isBlank()) return false
        return try {
            val uri = Uri.parse(urlStr)
            val scheme = (uri.scheme ?: "").lowercase()
            val host = (uri.host ?: "").lowercase()
            if (scheme == "https" && host == "appassets.androidplatform.net") return true
            if (scheme == "http" && host in setOf("localhost", "127.0.0.1", "10.0.2.2")) return true
            val configured = prefs.serverUrl
            if (configured.isNotBlank() && MiraApiClient.isAllowedServerUrl(configured)) {
                val cfgUri = Uri.parse(configured)
                return scheme == (cfgUri.scheme ?: "").lowercase() && host == (cfgUri.host ?: "").lowercase()
            }
            false
        } catch (_: Exception) {
            false
        }
    }

    private fun loadMiraUrl(actionParam: String? = null, forceOfflineFallback: Boolean = false) {
        val safeAction = actionParam?.trim()?.takeIf { it in setOf("voice", "support") }
        val query = if (!safeAction.isNullOrBlank()) "?action=${Uri.encode(safeAction)}" else ""
        val canUseRemote = !prefs.useOfflineStandalone && !forceOfflineFallback && MiraApiClient.isAllowedServerUrl(prefs.serverUrl)
        val url = if (!canUseRemote) {
            "https://appassets.androidplatform.net/assets/web/index.html$query"
        } else {
            "${prefs.serverUrl}/$query"
        }
        currentWebUrl = url
        webView.loadUrl(url)
    }

    fun buildPermissionStatusJson(): String {
        val notifOk = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
        } else true
        return JSONObject()
            .put("usage", wellbeing.hasUsagePermission())
            .put("health", healthGrantedCache)
            .put("overlay", Settings.canDrawOverlays(this))
            .put("notifications", notifOk)
            .put("offline_standalone", prefs.useOfflineStandalone)
            .toString()
    }

    fun ingestOfflineMirrorJson(jsonStr: String) {
        lifecycleScope.launch(Dispatchers.IO) {
            try {
                val obj = JSONObject(jsonStr)
                obj.optJSONArray("limits")?.let { prefs.cachedLimitsJson = it.toString() }
                obj.optJSONArray("routines")?.let { prefs.cachedRoutinesJson = it.toString() }
                obj.optJSONArray("medications")?.let { prefs.cachedMedsJson = it.toString() }
                obj.optJSONObject("profile")?.let { p ->
                    prefs.focusLeaveNudgeSec = p.optInt("focus_leave_nudge_sec", 45)
                    prefs.cachedLowBattery = p.optBoolean("low_battery_mode", false)
                }
                val nt = obj.optJSONObject("next_task")
                if (nt != null) {
                    prefs.cachedNextTaskTitle = nt.optString("title", "Bekleyen görev yok")
                    prefs.cachedNextTaskStep = nt.optString("next_step", "Küçük bir adımla başla.")
                } else {
                    prefs.cachedNextTaskTitle = "Bekleyen görev yok"
                    prefs.cachedNextTaskStep = "MİRA'yı açıp yeni bir küçük adım ekle."
                }
                ReminderScheduler.scheduleAllFromPrefs(this@MainActivity)
                FocusGuardService.startOrUpdate(this@MainActivity)
                MiraAppWidgetProvider.requestUpdate(this@MainActivity)
            } catch (_: Exception) {
            }
        }
    }

    private fun pushCachedNativeDataToWeb() {
        lifecycleScope.launch(Dispatchers.IO) {
            val usageArr = try { JSONArray(prefs.pendingUsageSnapshotJson) } catch (_: Exception) { JSONArray() }
            val healthArr = try { JSONArray(prefs.pendingHealthSnapshotJson) } catch (_: Exception) { JSONArray() }
            val medLogsArr = try { JSONArray(prefs.pendingMedLogsJson) } catch (_: Exception) { JSONArray() }
            if (usageArr.length() == 0 && healthArr.length() == 0 && medLogsArr.length() == 0) return@launch
            val bundle = JSONObject()
                .put("usage", usageArr)
                .put("health", healthArr)
                .put("med_logs", medLogsArr)
                .put("source", "android_native")
                .put("tzOffsetMinutes", api.tzOffsetMinutes())
            val escaped = JSONObject.quote(bundle.toString())
            withContext(Dispatchers.Main) {
                webView.evaluateJavascript("window.onMiraNativePayload && window.onMiraNativePayload($escaped);", null)
            }
        }
    }

    fun applySystemBarTheme(isDark: Boolean) {
        runOnUiThread {
            val bg = if (isDark) Color.parseColor("#111118") else Color.parseColor("#F8F8FC")
            window.statusBarColor = bg
            window.navigationBarColor = if (isDark) Color.parseColor("#111118") else Color.parseColor("#141418")
            WindowInsetsControllerCompat(window, window.decorView).isAppearanceLightStatusBars = !isDark
        }
    }

    fun requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED
            ) {
                notifPermLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
    }

    fun openOverlayPermissionSettings() {
        startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName")))
    }

    fun launchHealthConnectPermissions() {
        if (!healthConnect.isAvailable()) {
            Toast.makeText(this, "Cihazda Health Connect etkin değil. Play Store'dan 'Health Connect' uygulamasını açabilirsin.", Toast.LENGTH_LONG).show()
            return
        }
        healthPermLauncher.launch(healthConnect.requiredPermissions)
    }

    fun triggerDigitalWellbeingSync() {
        if (!wellbeing.hasUsagePermission()) {
            Toast.makeText(this, "Önce 'Kullanım Erişimi' iznini MİRA için açmalısın.", Toast.LENGTH_LONG).show()
            wellbeing.openUsagePermissionSettings()
            return
        }
        lifecycleScope.launch {
            val arr = withContext(Dispatchers.IO) {
                val a = wellbeing.readTodayUsageJsonArray()
                prefs.pendingUsageSnapshotJson = a.toString()
                if (!prefs.useOfflineStandalone || api.hasPairedRemoteServer()) wellbeing.syncToBackend(api)
                a
            }
            pushCachedNativeDataToWeb()
            notifyWebSynced("usage", "${arr.length()} uygulama süresi eşitlendi.")
        }
    }

    fun triggerHealthConnectSync() {
        lifecycleScope.launch {
            if (!healthConnect.isAvailable()) {
                Toast.makeText(this@MainActivity, "Health Connect bu cihazda etkin değil.", Toast.LENGTH_LONG).show()
                return@launch
            }
            if (!healthConnect.hasAnyPermission()) {
                launchHealthConnectPermissions()
                return@launch
            }
            healthGrantedCache = true
            val arr = withContext(Dispatchers.IO) {
                val a = healthConnect.readLast7DaysJsonArray()
                prefs.pendingHealthSnapshotJson = a.toString()
                if (!prefs.useOfflineStandalone || api.hasPairedRemoteServer()) healthConnect.syncLast7DaysToBackend(api)
                a
            }
            pushCachedNativeDataToWeb()
            notifyWebSynced("health", "${arr.length()} günlük saat verisi Health Connect'ten aktarıldı.")
        }
    }

    fun refreshBootstrapAndServices() {
        lifecycleScope.launch(Dispatchers.IO) {
            if (!prefs.useOfflineStandalone) {
                val boot = api.fetchBootstrap() ?: return@launch
                boot.optJSONArray("limits")?.let { prefs.cachedLimitsJson = it.toString() }
                boot.optJSONArray("routines")?.let { prefs.cachedRoutinesJson = it.toString() }
                boot.optJSONArray("medications")?.let { prefs.cachedMedsJson = it.toString() }
                boot.optJSONObject("profile")?.let { p ->
                    prefs.focusLeaveNudgeSec = p.optInt("focus_leave_nudge_sec", 45)
                    prefs.cachedLowBattery = p.optBoolean("low_battery_mode", false)
                    applySystemBarTheme(p.optString("theme_mode", "light") == "dark")
                }
                boot.optJSONObject("next_task")?.let { nt ->
                    prefs.cachedNextTaskTitle = nt.optString("title", prefs.cachedNextTaskTitle)
                    prefs.cachedNextTaskStep = nt.optString("next_step", prefs.cachedNextTaskStep)
                }
            }
            ReminderScheduler.scheduleAllFromPrefs(this@MainActivity)
            FocusGuardService.startOrUpdate(this@MainActivity)
            MiraAppWidgetProvider.requestUpdate(this@MainActivity)
        }
    }

    fun showServerUrlDialog() {
        runOnUiThread {
            val input = EditText(this).apply {
                setText(prefs.serverUrl)
                hint = "https://mira.alanadin.com"
            }
            AlertDialog.Builder(this)
                .setTitle("Bağlantı Modu & Sunucu Adresi")
                .setMessage("Varsayılan yerel (çevrimdışı) mod + Supabase bulut eşitleme önerilir. Özel uzak sunucu için güvenlik nedeniyle HTTPS adresi girilmelidir:")
                .setView(input)
                .setPositiveButton("Sunucuya Bağlan") { _, _ ->
                    val entered = input.text.toString().trim()
                    if (MiraApiClient.isAllowedServerUrl(entered)) {
                        val newHost = MiraApiClient.extractHost(entered) ?: ""
                        if (prefs.apiTokenHost.isNotEmpty() && newHost != prefs.apiTokenHost) {
                            // Never reuse an old server's Bearer token on a different host; prompt re-pairing cleanly
                            prefs.apiToken = ""
                            prefs.apiTokenHost = ""
                            Toast.makeText(this, "Yeni sunucu seçildi — güvenlik gereği bu sunucunun 6 haneli PIN koduyla yeniden eşleşmelisin.", Toast.LENGTH_LONG).show()
                        }
                        prefs.serverUrl = entered
                        prefs.useOfflineStandalone = false
                        loadMiraUrl()
                        refreshBootstrapAndServices()
                    } else {
                        Toast.makeText(this, "Güvenlik gereği uzak sunucu adresi https:// ile başlamalıdır (düz HTTP yalnızca localhost için açıktır).", Toast.LENGTH_LONG).show()
                    }
                }
                .setNeutralButton("📱 Yerel (İnternetsiz) Mod") { _, _ ->
                    prefs.useOfflineStandalone = true
                    loadMiraUrl()
                }
                .setNegativeButton("Vazgeç", null)
                .show()
        }
    }

    private fun notifyWebSynced(kind: String, message: String) {
        val safeMsg = JSONObject.quote(message)
        runOnUiThread {
            webView.evaluateJavascript("window.onMiraNativeSynced && window.onMiraNativeSynced('$kind',$safeMsg);", null)
        }
    }


}

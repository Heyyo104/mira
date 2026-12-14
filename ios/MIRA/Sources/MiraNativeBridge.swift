import Foundation
import UIKit
import WebKit
import WidgetKit

/// Injects window.MiraNativeBridge into WKWebView so MİRA's web UI communicates
/// identically on both Android (Kotlin) and iPhone (Swift).
final class MiraNativeBridge: NSObject, WKScriptMessageHandler {
    static let shared = MiraNativeBridge()
    weak var webView: WKWebView?
    private let sharedDefaults = UserDefaults(suiteName: "group.com.mira.adhd")
    private let appDefaults = UserDefaults.standard
    private var pendingOAuthCallbackJson: String? = nil

    static let serverUrlKey = "mira_ios_server_url"
    static let syncServerUrlKey = "mira_ios_sync_server_url"
    static let useOfflineKey = "mira_ios_use_offline"
    static let themeModeKey = "mira_theme_mode"
    static let syncTokenKey = "mira_ios_sync_token"

    var useOfflineStandalone: Bool {
        get {
            if appDefaults.object(forKey: Self.useOfflineKey) == nil { return true }
            return appDefaults.bool(forKey: Self.useOfflineKey)
        }
        set {
            appDefaults.set(newValue, forKey: Self.useOfflineKey)
        }
    }

    var savedServerUrl: String {
        get {
            (appDefaults.string(forKey: Self.serverUrlKey) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        }
        set {
            appDefaults.set(newValue.trimmingCharacters(in: CharacterSet(charactersIn: "/ ")), forKey: Self.serverUrlKey)
        }
    }

    static func isValidHttpUrl(_ raw: String) -> Bool {
        guard let u = URL(string: raw.trimmingCharacters(in: .whitespacesAndNewlines)),
              let scheme = u.scheme?.lowercased(),
              let host = u.host?.lowercased(), !host.isEmpty else {
            return false
        }
        if scheme == "https" { return true }
        if scheme == "http" { return host == "localhost" || host == "127.0.0.1" }
        return false
    }

    private func isTrustedMessageOrigin(_ message: WKScriptMessage) -> Bool {
        guard message.frameInfo.isMainFrame, let url = message.frameInfo.request.url else {
            return false
        }
        let scheme = (url.scheme ?? "").lowercased()
        if scheme == MiraSchemeHandler.scheme { return true }
        let host = (url.host ?? "").lowercased()
        if (scheme == "http" || scheme == "https") && (host == "localhost" || host == "127.0.0.1") {
            return true
        }
        if !savedServerUrl.isEmpty,
           Self.isValidHttpUrl(savedServerUrl),
           let srv = URL(string: savedServerUrl),
           scheme == (srv.scheme ?? "").lowercased(),
           host == (srv.host ?? "").lowercased() {
            return true
        }
        return false
    }

    func initialURL() -> URL? {
        if !useOfflineStandalone,
           Self.isValidHttpUrl(savedServerUrl),
           let remote = URL(string: savedServerUrl) {
            return remote
        }
        return URL(string: "\(MiraSchemeHandler.scheme)://localhost/index.html")
    }

    func loadConfiguredURL() {
        DispatchQueue.main.async { [weak self] in
            guard let self = self, let url = self.initialURL() else { return }
            self.webView?.load(URLRequest(url: url))
        }
    }

    func applyThemeMode(_ mode: String) {
        let isDark = (mode == "dark")
        sharedDefaults?.set(isDark ? "dark" : "light", forKey: Self.themeModeKey)
        DispatchQueue.main.async { [weak self] in
            let style: UIUserInterfaceStyle = isDark ? .dark : .light
            let bgColor = isDark
                ? UIColor(red: 17.0 / 255.0, green: 17.0 / 255.0, blue: 24.0 / 255.0, alpha: 1.0)
                : UIColor(red: 248.0 / 255.0, green: 248.0 / 255.0, blue: 252.0 / 255.0, alpha: 1.0)
            self?.webView?.overrideUserInterfaceStyle = style
            self?.webView?.backgroundColor = bgColor
            self?.webView?.scrollView.backgroundColor = bgColor
            for scene in UIApplication.shared.connectedScenes {
                if let windowScene = scene as? UIWindowScene {
                    for window in windowScene.windows {
                        window.overrideUserInterfaceStyle = style
                    }
                }
            }
        }
        WidgetCenter.shared.reloadAllTimelines()
    }

    func presentServerUrlDialog() {
        DispatchQueue.main.async { [weak self] in
            guard let self = self, let presenter = Self.topViewController() else { return }
            let alert = UIAlertController(
                title: "Bağlantı Modu & Sunucu Adresi",
                message: "Varsayılan yerel (çevrimdışı) mod + Supabase bulut eşitleme önerilir. Özel uzak sunucu için güvenlik nedeniyle HTTPS adresi girilmelidir:",
                preferredStyle: .alert
            )
            alert.addTextField { tf in
                tf.placeholder = "https://mira.alanadin.com"
                tf.keyboardType = .URL
                tf.autocapitalizationType = .none
                tf.autocorrectionType = .no
                tf.text = self.savedServerUrl
            }
            alert.addAction(UIAlertAction(title: "Sunucuya Bağlan", style: .default) { _ in
                let entered = (alert.textFields?.first?.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                if Self.isValidHttpUrl(entered) {
                    self.savedServerUrl = entered
                    self.useOfflineStandalone = false
                    self.loadConfiguredURL()
                } else {
                    self.notifyWebSynced(kind: "server", message: "Güvenlik gereği uzak sunucu adresi https:// ile başlamalıdır (düz HTTP yalnızca localhost için açıktır).")
                }
            })
            alert.addAction(UIAlertAction(title: "📱 Yerel (İnternetsiz) Mod", style: .default) { _ in
                self.useOfflineStandalone = true
                self.loadConfiguredURL()
            })
            alert.addAction(UIAlertAction(title: "Vazgeç", style: .cancel))
            presenter.present(alert, animated: true)
        }
    }

    static func topViewController() -> UIViewController? {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let root = scenes
            .flatMap { $0.windows }
            .first(where: { $0.isKeyWindow })?.rootViewController
            ?? scenes.first?.windows.first?.rootViewController
        var current = root
        while let presented = current?.presentedViewController {
            current = presented
        }
        return current
    }

    private func notifyWebSynced(kind: String, message: String) {
        let escaped = message
            .replacingOccurrences(of: "\\", with: "\\\\")
            .replacingOccurrences(of: "'", with: "\\'")
        DispatchQueue.main.async { [weak self] in
            self?.webView?.evaluateJavaScript("window.onMiraNativeSynced && window.onMiraNativeSynced('\(kind)','\(escaped)');")
        }
    }

    static let injectionJS: String = """
    window.MiraNativeBridge = {
      _perms: { usage: false, health: false, overlay: false, notifications: false },
      getPlatform: function() { return "ios"; },
      isNativeAndroid: function() { return false; },
      getPermissionStatusJson: function() { return JSON.stringify(this._perms); },
      setThemeMode: function(mode) { window.webkit.messageHandlers.mira.postMessage({ cmd: "setThemeMode", mode: mode }); },
      onFocusStateChanged: function(running, taskTitle, leaveSec) {
        window.webkit.messageHandlers.mira.postMessage({ cmd: "focusState", running: running, taskTitle: taskTitle, leaveSec: leaveSec });
      },
      mirrorOfflineState: function(jsonStr) {
        window.webkit.messageHandlers.mira.postMessage({ cmd: "mirrorOfflineState", json: jsonStr });
      },
      clearPendingMedLogs: function() {
        window.webkit.messageHandlers.mira.postMessage({ cmd: "clearPendingMedLogs" });
      },
      clearPendingUsageSnapshot: function() {},
      clearPendingHealthSnapshot: function() {},
      clearPendingSnapshots: function() {},
      syncDigitalWellbeingNow: function() { window.webkit.messageHandlers.mira.postMessage({ cmd: "syncUsage" }); },
      syncHealthNow: function() { window.webkit.messageHandlers.mira.postMessage({ cmd: "syncHealth" }); },
      syncHealthConnectNow: function() { window.webkit.messageHandlers.mira.postMessage({ cmd: "syncHealth" }); },
      syncAlarmsNow: function() {},
      syncLimitsNow: function() { window.webkit.messageHandlers.mira.postMessage({ cmd: "syncLimits" }); },
      requestUsagePermission: function() { window.webkit.messageHandlers.mira.postMessage({ cmd: "reqUsage" }); },
      requestHealthPermission: function() { window.webkit.messageHandlers.mira.postMessage({ cmd: "reqHealth" }); },
      requestHealthConnectPermission: function() { window.webkit.messageHandlers.mira.postMessage({ cmd: "reqHealth" }); },
      requestOverlayPermission: function() {},
      requestNotificationPermission: function() { window.webkit.messageHandlers.mira.postMessage({ cmd: "reqNotif" }); },
      openScreenTimePicker: function() { window.webkit.messageHandlers.mira.postMessage({ cmd: "openScreenTimePicker" }); },
      saveSyncCredentials: function(url, token) { window.webkit.messageHandlers.mira.postMessage({ cmd: "saveSyncCredentials", url: url, token: token }); },
      openServerUrlDialog: function() { window.webkit.messageHandlers.mira.postMessage({ cmd: "openServerUrl" }); },
      openExternalAuthUrl: function(url) { window.webkit.messageHandlers.mira.postMessage({ cmd: "openExternalAuthUrl", url: url }); }
    };
    """

    func pushPermissionsToJS() {
        HealthKitManager.shared.refreshAuthorizationStatus { [weak self] _ in
            guard let self = self else { return }
            Task { @MainActor in
                ScreenTimeManager.shared.refreshStatus()
                LocalNotificationManager.shared.refreshStatus()
                let perms: [String: Bool] = [
                    "usage": ScreenTimeManager.shared.isAuthorized,
                    "health": HealthKitManager.shared.isAuthorized,
                    "overlay": false,
                    "notifications": LocalNotificationManager.shared.isAuthorized
                ]
                if let data = try? JSONSerialization.data(withJSONObject: perms),
                   let json = String(data: data, encoding: .utf8) {
                    self.webView?.evaluateJavaScript("window.MiraNativeBridge._perms = \(json); window.onMiraNativeSynced && window.onMiraNativeSynced('perms','');")
                }
            }
        }
    }

    func pushPendingMedLogsToJS() {
        let pending = LocalNotificationManager.shared.readPendingMedLogs()
        guard !pending.isEmpty else { return }
        let tzOffset = -(TimeZone.current.secondsFromGMT() / 60)
        let payload: [String: Any] = ["med_logs": pending, "source": "ios_notification", "tzOffsetMinutes": tzOffset]
        guard let data = try? JSONSerialization.data(withJSONObject: payload),
              let str = String(data: data, encoding: .utf8) else { return }
        let escaped = str.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "'", with: "\\'")
        DispatchQueue.main.async { [weak self] in
            self?.webView?.evaluateJavaScript("window.onMiraNativePayload && window.onMiraNativePayload('\(escaped)');")
        }
    }

    func pushHealthDataToJS() {
        HealthKitManager.shared.readLast7Days { [weak self] rows in
            guard !rows.isEmpty else { return }
            let tzOffset = -(TimeZone.current.secondsFromGMT() / 60)
            let payload: [String: Any] = ["health": rows, "source": "apple_healthkit", "tzOffsetMinutes": tzOffset]
            guard let data = try? JSONSerialization.data(withJSONObject: payload),
                  let str = String(data: data, encoding: .utf8) else { return }
            let escaped = str.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "'", with: "\\'")
            self?.webView?.evaluateJavaScript("window.onMiraNativePayload && window.onMiraNativePayload('\(escaped)');")
            self?.webView?.evaluateJavaScript("window.onMiraNativeSynced && window.onMiraNativeSynced('health','\(rows.count) günlük Apple Sağlık verisi aktarıldı.');")
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard isTrustedMessageOrigin(message) else { return }
        guard let body = message.body as? [String: Any], let cmd = body["cmd"] as? String else { return }
        switch cmd {
        case "setThemeMode":
            let mode = body["mode"] as? String ?? "light"
            applyThemeMode(mode)
        case "saveSyncCredentials":
            let syncUrl = (body["url"] as? String ?? "").trimmingCharacters(in: CharacterSet(charactersIn: "/ "))
            let syncTok = (body["token"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if syncUrl.isEmpty || syncTok.isEmpty {
                appDefaults.removeObject(forKey: Self.syncServerUrlKey)
                appDefaults.removeObject(forKey: Self.syncTokenKey)
            } else if Self.isValidHttpUrl(syncUrl) {
                appDefaults.set(syncUrl, forKey: Self.syncServerUrlKey)
                appDefaults.set(syncTok, forKey: Self.syncTokenKey)
            }
        case "openServerUrl":
            presentServerUrlDialog()
        case "openExternalAuthUrl":
            if let raw = body["url"] as? String {
                openExternalAuthBrowser(raw)
            }
        case "syncUsage":
            pushPermissionsToJS()
            notifyWebSynced(kind: "usage", message: "iPhone Ekran Süresi sınırları Apple Screen Time üzerinden arka planda korunuyor.")
        case "reqHealth":
            HealthKitManager.shared.requestAuthorization { [weak self] ok in
                self?.pushPermissionsToJS()
                if ok { self?.pushHealthDataToJS() }
            }
        case "syncHealth":
            pushHealthDataToJS()
        case "reqUsage":
            Task { @MainActor in
                _ = await ScreenTimeManager.shared.requestAuthorization()
                self.pushPermissionsToJS()
            }
        case "openScreenTimePicker":
            Task { @MainActor in
                ScreenTimeManager.shared.showingPicker = true
            }
        case "syncLimits":
            Task { @MainActor in
                ScreenTimeManager.shared.rescheduleCurrentLimitIfNeeded()
            }
        case "reqNotif":
            LocalNotificationManager.shared.requestPermission { [weak self] _ in
                self?.pushPermissionsToJS()
            }
        case "clearPendingMedLogs":
            LocalNotificationManager.shared.clearPendingMedLogs()
        case "focusState":
            let running = body["running"] as? Bool ?? false
            let taskTitle = body["taskTitle"] as? String ?? "Odak"
            sharedDefaults?.set(running, forKey: "widget_focus_running")
            if running {
                sharedDefaults?.set(taskTitle, forKey: "widget_task_title")
                sharedDefaults?.set("Odak oturumu aktif", forKey: "widget_task_step")
            }
            WidgetCenter.shared.reloadAllTimelines()
            Task { @MainActor in
                ScreenTimeManager.shared.setFocusShieldActive(running)
            }
        case "mirrorOfflineState":
            if let jsonStr = body["json"] as? String,
               let data = jsonStr.data(using: .utf8),
               let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                let routines = obj["routines"] as? [[String: Any]] ?? []
                let meds = obj["medications"] as? [[String: Any]] ?? []
                let limits = obj["limits"] as? [[String: Any]] ?? []
                LocalNotificationManager.shared.rescheduleFromMirror(routines: routines, medications: meds)
                Task { @MainActor in
                    ScreenTimeManager.shared.syncLimitsFromMirror(limits)
                }
                if let prof = obj["profile"] as? [String: Any], let tm = prof["theme_mode"] as? String {
                    sharedDefaults?.set(tm, forKey: Self.themeModeKey)
                }
                if let next = obj["next_task"] as? [String: Any] {
                    sharedDefaults?.set(next["title"] as? String ?? "MİRA", forKey: "widget_task_title")
                    sharedDefaults?.set(next["next_step"] as? String ?? "Küçük bir adımla başla.", forKey: "widget_task_step")
                } else {
                    sharedDefaults?.set("Bekleyen görev yok", forKey: "widget_task_title")
                    sharedDefaults?.set("MİRA'yı açıp yeni küçük adım ekle.", forKey: "widget_task_step")
                }
                WidgetCenter.shared.reloadAllTimelines()
            }
        default:
            break
        }
    }

    func openExternalAuthBrowser(_ rawUrl: String) {
        guard let u = URL(string: rawUrl.trimmingCharacters(in: .whitespacesAndNewlines)),
              let scheme = u.scheme?.lowercased(), scheme == "https",
              let host = u.host?.lowercased(),
              (host.hasSuffix(".supabase.co") || host.hasSuffix(".supabase.in")),
              u.path.hasPrefix("/auth/v1/authorize") else {
            return
        }
        DispatchQueue.main.async {
            UIApplication.shared.open(u, options: [:], completionHandler: nil)
        }
    }

    func handleOAuthCallbackURL(_ url: URL) {
        guard url.scheme?.lowercased() == "mira", url.host?.lowercased() == "auth" else { return }
        var payload: [String: String] = [:]
        if let comps = URLComponents(url: url, resolvingAgainstBaseURL: false) {
            for item in (comps.queryItems ?? []) {
                if item.name == "code", let v = item.value { payload["code"] = v }
                if item.name == "error_description", let v = item.value { payload["error"] = v }
                if item.name == "error", let v = item.value, payload["error"] == nil { payload["error"] = v }
            }
            // Guvenlik: Implicit #access_token derin baglantilari reddedilir; yalnizca PKCE code kabul edilir.
        }
        guard !payload.isEmpty,
              let data = try? JSONSerialization.data(withJSONObject: payload),
              let jsonStr = String(data: data, encoding: .utf8) else { return }
        pendingOAuthCallbackJson = jsonStr
        flushPendingOAuthCallback()
    }

    func flushPendingOAuthCallback() {
        guard let raw = pendingOAuthCallbackJson, let wv = webView else { return }
        pendingOAuthCallbackJson = nil
        let escaped = raw.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "'", with: "\\'")
        DispatchQueue.main.async {
            wv.evaluateJavaScript("window.onMiraOAuthCallback && window.onMiraOAuthCallback('\(escaped)');")
        }
    }
}

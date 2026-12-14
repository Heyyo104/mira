import AVFoundation
import SwiftUI
import UIKit
import WebKit

struct MiraWebViewContainer: UIViewRepresentable {
    let bridge: MiraNativeBridge

    func makeCoordinator() -> Coordinator {
        Coordinator(bridge: bridge)
    }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(MiraSchemeHandler(), forURLScheme: MiraSchemeHandler.scheme)
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []

        let ucc = WKUserContentController()
        let script = WKUserScript(source: MiraNativeBridge.injectionJS, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        ucc.addUserScript(script)
        ucc.add(bridge, name: "mira")
        config.userContentController = ucc

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.isOpaque = false
        webView.scrollView.bounces = false
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        bridge.webView = webView

        if let savedTheme = UserDefaults(suiteName: "group.com.mira.adhd")?.string(forKey: MiraNativeBridge.themeModeKey) {
            bridge.applyThemeMode(savedTheme)
        }

        if let url = bridge.initialURL() {
            webView.load(URLRequest(url: url))
        }
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
        let bridge: MiraNativeBridge
        init(bridge: MiraNativeBridge) { self.bridge = bridge }

        private func isInternalURL(_ url: URL) -> Bool {
            if url.scheme?.lowercased() == MiraSchemeHandler.scheme { return true }
            let host = (url.host ?? "").lowercased()
            if host == "localhost" || host == "127.0.0.1" { return true }
            if !bridge.savedServerUrl.isEmpty,
               let srvHost = URL(string: bridge.savedServerUrl)?.host?.lowercased(),
               !srvHost.isEmpty,
               host == srvHost {
                return true
            }
            return false
        }

        func webView(
            _ webView: WKWebView,
            decidePolicyFor navigationAction: WKNavigationAction,
            decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
        ) {
            if let url = navigationAction.request.url {
                let scheme = (url.scheme ?? "").lowercased()
                if (scheme == "http" || scheme == "https" || scheme == "mailto") && !isInternalURL(url) {
                    UIApplication.shared.open(url, options: [:], completionHandler: nil)
                    decisionHandler(.cancel)
                    return
                }
            }
            decisionHandler(.allow)
        }

        func webView(
            _ webView: WKWebView,
            createWebViewWith configuration: WKWebViewConfiguration,
            for navigationAction: WKNavigationAction,
            windowFeatures: WKWindowFeatures
        ) -> WKWebView? {
            if let url = navigationAction.request.url {
                let scheme = (url.scheme ?? "").lowercased()
                if (scheme == "http" || scheme == "https" || scheme == "mailto") && !isInternalURL(url) {
                    UIApplication.shared.open(url, options: [:], completionHandler: nil)
                } else {
                    webView.load(navigationAction.request)
                }
            }
            return nil
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            bridge.pushPermissionsToJS()
            bridge.pushPendingMedLogsToJS()
            bridge.flushPendingOAuthCallback()
            if HealthKitManager.shared.isAuthorized {
                bridge.pushHealthDataToJS()
            }
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            // Session-only fallback without permanently overwriting bridge.useOfflineStandalone
            if !bridge.useOfflineStandalone,
               let fallbackUrl = URL(string: "\(MiraSchemeHandler.scheme)://localhost/index.html"),
               webView.url?.scheme?.lowercased() != MiraSchemeHandler.scheme {
                webView.load(URLRequest(url: fallbackUrl))
            }
        }

        // Microphone permission bridge for WKWebView voice capture
        @available(iOS 15.0, *)
        func webView(
            _ webView: WKWebView,
            requestMediaCapturePermissionFor origin: WKSecurityOrigin,
            initiatedByFrame frame: WKFrameInfo,
            type: WKMediaCaptureType,
            decisionHandler: @escaping (WKPermissionDecision) -> Void
        ) {
            let allowedOrigin = origin.protocol == MiraSchemeHandler.scheme
                || origin.host == "localhost"
                || origin.host == "127.0.0.1"
                || (!bridge.savedServerUrl.isEmpty && URL(string: bridge.savedServerUrl)?.host == origin.host)

            guard allowedOrigin else {
                decisionHandler(.deny)
                return
            }

            if type == .microphone || type == .cameraAndMicrophone {
                if #available(iOS 17.0, *) {
                    AVAudioApplication.requestRecordPermission { granted in
                        DispatchQueue.main.async {
                            decisionHandler(granted ? .grant : .deny)
                        }
                    }
                } else {
                    AVAudioSession.sharedInstance().requestRecordPermission { granted in
                        DispatchQueue.main.async {
                            decisionHandler(granted ? .grant : .deny)
                        }
                    }
                }
            } else {
                decisionHandler(.prompt)
            }
        }

        // Native iOS dialogs for JS alert() / confirm() / prompt()
        func webView(
            _ webView: WKWebView,
            runJavaScriptAlertPanelWithMessage message: String,
            initiatedByFrame frame: WKFrameInfo,
            completionHandler: @escaping () -> Void
        ) {
            guard let presenter = MiraNativeBridge.topViewController() else {
                completionHandler()
                return
            }
            let alert = UIAlertController(title: "MİRA", message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "Tamam", style: .default) { _ in completionHandler() })
            presenter.present(alert, animated: true)
        }

        func webView(
            _ webView: WKWebView,
            runJavaScriptConfirmPanelWithMessage message: String,
            initiatedByFrame frame: WKFrameInfo,
            completionHandler: @escaping (Bool) -> Void
        ) {
            guard let presenter = MiraNativeBridge.topViewController() else {
                completionHandler(false)
                return
            }
            let alert = UIAlertController(title: "MİRA", message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "İptal", style: .cancel) { _ in completionHandler(false) })
            alert.addAction(UIAlertAction(title: "Onayla", style: .default) { _ in completionHandler(true) })
            presenter.present(alert, animated: true)
        }

        func webView(
            _ webView: WKWebView,
            runJavaScriptTextInputPanelWithPrompt prompt: String,
            defaultText: String?,
            initiatedByFrame frame: WKFrameInfo,
            completionHandler: @escaping (String?) -> Void
        ) {
            guard let presenter = MiraNativeBridge.topViewController() else {
                completionHandler(nil)
                return
            }
            let alert = UIAlertController(title: "MİRA", message: prompt, preferredStyle: .alert)
            alert.addTextField { $0.text = defaultText }
            alert.addAction(UIAlertAction(title: "İptal", style: .cancel) { _ in completionHandler(nil) })
            alert.addAction(UIAlertAction(title: "Tamam", style: .default) { _ in
                completionHandler(alert.textFields?.first?.text)
            })
            presenter.present(alert, animated: true)
        }
    }
}

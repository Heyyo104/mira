import SwiftUI
#if canImport(FamilyControls)
import FamilyControls
#endif

@main
struct MIRAApp: App {
    @StateObject private var screenTime = ScreenTimeManager.shared
    private let bridge = MiraNativeBridge.shared

    init() {
        LocalNotificationManager.shared.setup()
        HealthKitManager.shared.startObserversIfAuthorized()
    }

    var body: some Scene {
        WindowGroup {
            MiraWebViewContainer(bridge: bridge)
                .ignoresSafeArea(.container, edges: .bottom)
                .onAppear {
                    bridge.pushPermissionsToJS()
                    bridge.pushPendingMedLogsToJS()
                    if HealthKitManager.shared.isAuthorized {
                        bridge.pushHealthDataToJS()
                    }
                }
                .onReceive(NotificationCenter.default.publisher(for: .miraHealthDataUpdated)) { _ in
                    bridge.pushHealthDataToJS()
                }
                .onReceive(NotificationCenter.default.publisher(for: .miraPendingMedLogged)) { _ in
                    bridge.pushPendingMedLogsToJS()
                }
                .onOpenURL { url in
                    bridge.handleOAuthCallbackURL(url)
                }
                #if canImport(FamilyControls)
                .familyActivityPicker(isPresented: $screenTime.showingPicker, selection: $screenTime.selection)
                #endif
        }
    }
}

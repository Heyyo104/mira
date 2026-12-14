import DeviceActivity
import FamilyControls
import Foundation
import ManagedSettings

/// Fires automatically in the background when the user's daily Screen Time threshold
/// is reached on selected apps, applying MİRA's gentle pause shield without opening the main app.
final class MiraDeviceActivityMonitor: DeviceActivityMonitor {
    private let sharedDefaults = UserDefaults(suiteName: "group.com.mira.adhd")
    private let dailyLimitStore = ManagedSettingsStore(named: ManagedSettingsStore.Name("mira.daily.limit"))

    override func intervalDidStart(for activity: DeviceActivityName) {
        super.intervalDidStart(for: activity)
        if activity == DeviceActivityName("mira.daily.limit") {
            // Fresh start each morning at 00:00 — clear yesterday's daily limit shield
            dailyLimitStore.shield.applications = nil
            dailyLimitStore.shield.applicationCategories = nil
        }
    }

    override func eventDidReachThreshold(_ event: DeviceActivityEvent.Name, activity: DeviceActivityName) {
        super.eventDidReachThreshold(event, activity: activity)
        guard event == DeviceActivityEvent.Name("mira.limit.hit") else { return }
        guard let data = sharedDefaults?.data(forKey: "mira_screentime_selection"),
              let selection = try? PropertyListDecoder().decode(FamilyActivitySelection.self, from: data) else {
            return
        }
        if !selection.applicationTokens.isEmpty {
            dailyLimitStore.shield.applications = selection.applicationTokens
        }
        if !selection.categoryTokens.isEmpty {
            dailyLimitStore.shield.applicationCategories = .specific(selection.categoryTokens)
        }
    }
}

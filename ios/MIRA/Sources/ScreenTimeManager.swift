import Foundation
import SwiftUI
#if canImport(FamilyControls) && canImport(ManagedSettings) && canImport(DeviceActivity)
import FamilyControls
import ManagedSettings
import DeviceActivity
#endif

@MainActor
final class ScreenTimeManager: ObservableObject {
    static let shared = ScreenTimeManager()

    private let sharedDefaults = UserDefaults(suiteName: "group.com.mira.adhd")
    private let selectionKey = "mira_screentime_selection"
    private let limitMinutesKey = "mira_daily_limit_minutes"

    @Published var isAuthorized: Bool = false
    @Published var showingPicker: Bool = false

    #if canImport(FamilyControls)
    @Published var selection = FamilyActivitySelection() {
        didSet {
            persistSelection()
            rescheduleCurrentLimitIfNeeded()
        }
    }
    private let focusShieldStore = ManagedSettingsStore(named: ManagedSettingsStore.Name("mira.focus.shield"))
    private let dailyLimitStore = ManagedSettingsStore(named: ManagedSettingsStore.Name("mira.daily.limit"))
    #endif

    private init() {
        loadPersistedSelection()
        refreshStatus()
    }

    private func loadPersistedSelection() {
        #if canImport(FamilyControls)
        if let data = sharedDefaults?.data(forKey: selectionKey),
           let decoded = try? PropertyListDecoder().decode(FamilyActivitySelection.self, from: data) {
            selection = decoded
        }
        #endif
    }

    func persistSelection() {
        #if canImport(FamilyControls)
        if let data = try? PropertyListEncoder().encode(selection) {
            sharedDefaults?.set(data, forKey: selectionKey)
        }
        #endif
    }

    func requestAuthorization() async -> Bool {
        #if canImport(FamilyControls)
        do {
            try await AuthorizationCenter.shared.requestAuthorization(for: .individual)
            isAuthorized = (AuthorizationCenter.shared.authorizationStatus == .approved)
            if isAuthorized { rescheduleCurrentLimitIfNeeded() }
            return isAuthorized
        } catch {
            isAuthorized = false
            return false
        }
        #else
        return false
        #endif
    }

    func refreshStatus() {
        #if canImport(FamilyControls)
        isAuthorized = (AuthorizationCenter.shared.authorizationStatus == .approved)
        #endif
    }

    /// Applies gentle shield overlay on user-selected distracting apps while MİRA Focus Mode is running.
    func setFocusShieldActive(_ active: Bool) {
        #if canImport(FamilyControls) && canImport(ManagedSettings)
        guard isAuthorized else { return }
        if active {
            focusShieldStore.shield.applications = selection.applicationTokens.isEmpty ? nil : selection.applicationTokens
            focusShieldStore.shield.applicationCategories = selection.categoryTokens.isEmpty ? nil : .specific(selection.categoryTokens)
        } else {
            focusShieldStore.shield.applications = nil
            focusShieldStore.shield.applicationCategories = nil
        }
        #endif
    }

    /// Syncs enabled daily limits mirrored from MİRA JS into Apple's DeviceActivityCenter.
    func syncLimitsFromMirror(_ limits: [[String: Any]]) {
        let enabledMins = limits.compactMap { row -> Int? in
            let enabled = row["enabled"] as? Bool ?? true
            guard enabled else { return nil }
            if let m = row["daily_limit_minutes"] as? Int, m >= 5 { return m }
            if let m = row["daily_limit_minutes"] as? Double, m >= 5 { return Int(m) }
            return nil
        }
        if let targetMin = enabledMins.min() {
            sharedDefaults?.set(targetMin, forKey: limitMinutesKey)
            scheduleDailyLimit(minutes: targetMin)
        } else {
            sharedDefaults?.removeObject(forKey: limitMinutesKey)
            stopDailyLimitMonitoring()
        }
    }

    func rescheduleCurrentLimitIfNeeded() {
        let saved = sharedDefaults?.integer(forKey: limitMinutesKey) ?? 0
        if saved >= 5 {
            scheduleDailyLimit(minutes: saved)
        }
    }

    /// Schedules daily gentle app limit threshold via Apple DeviceActivityCenter -> handled by MiraDeviceActivityMonitor.
    func scheduleDailyLimit(minutes: Int) {
        #if canImport(FamilyControls) && canImport(DeviceActivity)
        guard isAuthorized else { return }
        guard !selection.applicationTokens.isEmpty || !selection.categoryTokens.isEmpty else { return }
        let center = DeviceActivityCenter()
        let schedule = DeviceActivitySchedule(
            intervalStart: DateComponents(hour: 0, minute: 0),
            intervalEnd: DateComponents(hour: 23, minute: 59),
            repeats: true
        )
        let event = DeviceActivityEvent(
            applications: selection.applicationTokens,
            categories: selection.categoryTokens,
            threshold: DateComponents(minute: max(5, minutes))
        )
        center.stopMonitoring([DeviceActivityName("mira.daily.limit")])
        try? center.startMonitoring(
            DeviceActivityName("mira.daily.limit"),
            during: schedule,
            events: [DeviceActivityEvent.Name("mira.limit.hit"): event]
        )
        #endif
    }

    func stopDailyLimitMonitoring() {
        #if canImport(FamilyControls) && canImport(DeviceActivity) && canImport(ManagedSettings)
        DeviceActivityCenter().stopMonitoring([DeviceActivityName("mira.daily.limit")])
        dailyLimitStore.shield.applications = nil
        dailyLimitStore.shield.applicationCategories = nil
        #endif
    }
}

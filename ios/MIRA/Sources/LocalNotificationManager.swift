import Foundation
import UserNotifications

final class LocalNotificationManager: NSObject, UNUserNotificationCenterDelegate {
    static let shared = LocalNotificationManager()
    private let sharedDefaults = UserDefaults(suiteName: "group.com.mira.adhd")
    private let pendingMedsKey = "mira_pending_med_logs"
    private(set) var isAuthorized = false

    func setup() {
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        let takenAction = UNNotificationAction(identifier: "MIRA_MED_TAKEN", title: "Aldım ✓", options: [])
        let medCat = UNNotificationCategory(identifier: "MIRA_MED", actions: [takenAction], intentIdentifiers: [])
        center.setNotificationCategories([medCat])
        refreshStatus()
    }

    func refreshStatus() {
        UNUserNotificationCenter.current().getNotificationSettings { [weak self] s in
            self?.isAuthorized = (s.authorizationStatus == .authorized || s.authorizationStatus == .provisional)
        }
    }

    func requestPermission(completion: @escaping (Bool) -> Void) {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { [weak self] ok, _ in
            self?.isAuthorized = ok
            DispatchQueue.main.async { completion(ok) }
        }
    }

    // Show banners & play sound even while MİRA is in foreground
    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner, .sound])
    }

    // Handle "Aldım ✓" tap even when app is closed or backgrounded
    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        if response.actionIdentifier == "MIRA_MED_TAKEN" {
            let info = response.notification.request.content.userInfo
            if let medId = info["item_id"] as? String, !medId.isEmpty {
                let stime = info["scheduled_time"] as? String ?? "09:00"
                enqueuePendingMedLog(medId: medId, scheduledTime: stime, action: "taken")
                NotificationCenter.default.post(name: .miraPendingMedLogged, object: nil)
            }
        }
        completionHandler()
    }

    func enqueuePendingMedLog(medId: String, scheduledTime: String, action: String = "taken") {
        var list = readPendingMedLogs()
        let iso = ISO8601DateFormatter().string(from: Date())
        let todayPrefix = String(iso.prefix(10))
        let alreadyQueued = list.contains { row in
            (row["medication_id"] as? String) == medId &&
            (row["scheduled_time"] as? String) == scheduledTime &&
            (row["action"] as? String) == action &&
            ((row["logged_at"] as? String) ?? "").hasPrefix(todayPrefix)
        }
        if alreadyQueued { return }
        list.append([
            "id": UUID().uuidString,
            "medication_id": medId,
            "scheduled_time": scheduledTime,
            "action": action,
            "logged_at": iso
        ])
        if let data = try? JSONSerialization.data(withJSONObject: list) {
            sharedDefaults?.set(data, forKey: pendingMedsKey)
        }
    }

    func readPendingMedLogs() -> [[String: Any]] {
        guard let data = sharedDefaults?.data(forKey: pendingMedsKey),
              let arr = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else {
            return []
        }
        return arr
    }

    func clearPendingMedLogs() {
        sharedDefaults?.removeObject(forKey: pendingMedsKey)
    }

    func rescheduleFromMirror(routines: [[String: Any]], medications: [[String: Any]]) {
        let center = UNUserNotificationCenter.current()
        center.removeAllPendingNotificationRequests()

        func scheduleItem(prefix: String, id: String, title: String, body: String, times: [String], pyDays: [Int], isMed: Bool) {
            for tStr in times {
                let parts = tStr.split(separator: ":").compactMap { Int($0) }
                guard parts.count == 2 else { continue }
                for pyDay in pyDays {
                    // Python 0=Mon..6=Sun -> Apple Calendar weekday 2=Mon..1=Sun
                    let appleDay = ((pyDay + 1) % 7) + 1
                    var comps = DateComponents()
                    comps.weekday = appleDay
                    comps.hour = parts[0]
                    comps.minute = parts[1]

                    let content = UNMutableNotificationContent()
                    content.title = "\(prefix)\(title) (\(tStr))"
                    content.body = body
                    content.sound = .default
                    content.userInfo = [
                        "kind": isMed ? "med" : "routine",
                        "item_id": id,
                        "scheduled_time": tStr
                    ]
                    if isMed { content.categoryIdentifier = "MIRA_MED" }

                    let req = UNNotificationRequest(
                        identifier: "mira_\(id)_\(tStr)_\(appleDay)",
                        content: content,
                        trigger: UNCalendarNotificationTrigger(dateMatching: comps, repeats: true)
                    )
                    center.add(req)
                }
            }
        }

        for r in routines where (r["enabled"] as? Bool ?? true) {
            scheduleItem(
                prefix: "Rutin: ",
                id: r["id"] as? String ?? UUID().uuidString,
                title: r["title"] as? String ?? "Rutin",
                body: r["details"] as? String ?? "Küçük bir adım atma zamanı.",
                times: r["times"] as? [String] ?? [],
                pyDays: r["weekdays"] as? [Int] ?? [0,1,2,3,4,5,6],
                isMed: false
            )
        }
        for m in medications where (m["enabled"] as? Bool ?? true) {
            scheduleItem(
                prefix: "İlaç: ",
                id: m["id"] as? String ?? UUID().uuidString,
                title: m["name"] as? String ?? "İlaç",
                body: m["prescribed_instructions"] as? String ?? "Reçetelediğin saatin geldi.",
                times: m["times"] as? [String] ?? [],
                pyDays: m["weekdays"] as? [Int] ?? [0,1,2,3,4,5,6],
                isMed: true
            )
        }
    }
}

import Foundation
import HealthKit

final class HealthKitManager {
    static let shared = HealthKitManager()
    private let store = HKHealthStore()
    private let defaults = UserDefaults.standard
    private let authKey = "mira_hk_authorized_v1"

    private(set) var isAuthorized: Bool = false
    private var activeObserverQueries: [HKObserverQuery] = []

    private init() {
        if HKHealthStore.isHealthDataAvailable() {
            isAuthorized = defaults.bool(forKey: authKey)
            refreshAuthorizationStatus(completion: nil)
        }
    }

    /// Re-verifies HealthKit read prompt status (Apple hides granular read denial for privacy,
    /// but getRequestStatusForAuthorization detects reset/not-yet-authorized states reliably).
    func refreshAuthorizationStatus(completion: ((Bool) -> Void)?) {
        guard isAvailable else {
            isAuthorized = false
            completion?(false)
            return
        }
        store.getRequestStatusForAuthorization(toShare: [], read: readTypes) { [weak self] status, error in
            guard let self = self else { return }
            if error == nil {
                let promptCompleted = (status == .unnecessary)
                if !promptCompleted {
                    self.isAuthorized = false
                    self.defaults.set(false, forKey: self.authKey)
                }
            }
            DispatchQueue.main.async { completion?(self.isAuthorized) }
        }
    }

    private var readTypes: Set<HKObjectType> {
        var set = Set<HKObjectType>()
        if let sleep = HKObjectType.categoryType(forIdentifier: .sleepAnalysis) { set.insert(sleep) }
        if let steps = HKObjectType.quantityType(forIdentifier: .stepCount) { set.insert(steps) }
        if let rhr = HKObjectType.quantityType(forIdentifier: .restingHeartRate) { set.insert(rhr) }
        if let hrv = HKObjectType.quantityType(forIdentifier: .heartRateVariabilitySDNN) { set.insert(hrv) }
        if let ex = HKObjectType.quantityType(forIdentifier: .appleExerciseTime) { set.insert(ex) }
        return set
    }

    var isAvailable: Bool { HKHealthStore.isHealthDataAvailable() }

    func startObserversIfAuthorized() {
        guard isAvailable && isAuthorized else { return }
        enableBackgroundObservers()
    }

    func requestAuthorization(completion: @escaping (Bool) -> Void) {
        guard isAvailable else {
            completion(false)
            return
        }
        store.requestAuthorization(toShare: nil, read: readTypes) { [weak self] success, _ in
            guard let self = self else { return }
            self.isAuthorized = success
            self.defaults.set(success, forKey: self.authKey)
            if success {
                self.enableBackgroundObservers()
            }
            DispatchQueue.main.async { completion(success) }
        }
    }

    private func enableBackgroundObservers() {
        // Stop any previously registered observer queries so we never fire duplicate notifications/syncs
        for existing in activeObserverQueries {
            store.stop(existing)
        }
        activeObserverQueries.removeAll()

        for type in readTypes {
            guard let sampleType = type as? HKSampleType else { continue }
            store.enableBackgroundDelivery(for: sampleType, frequency: .hourly) { _, _ in }
            let query = HKObserverQuery(sampleType: sampleType, predicate: nil) { _, completionHandler, _ in
                NotificationCenter.default.post(name: .miraHealthDataUpdated, object: nil)
                completionHandler()
            }
            activeObserverQueries.append(query)
            store.execute(query)
        }
    }

    /// Reads last 7 days of Apple Watch / iPhone HealthKit signals and returns MİRA JSON array.
    func readLast7Days(completion: @escaping ([[String: Any]]) -> Void) {
        guard isAvailable else {
            completion([])
            return
        }
        let cal = Calendar.current
        let todayStart = cal.startOfDay(for: Date())
        guard let startDate = cal.date(byAdding: .day, value: -6, to: todayStart),
              let endDate = cal.date(byAdding: .day, value: 1, to: todayStart) else {
            completion([])
            return
        }

        let fmt = DateFormatter()
        fmt.dateFormat = "yyyy-MM-dd"
        let group = DispatchGroup()
        let lock = NSLock()
        var byDate: [String: [String: Any]] = [:]

        func upsert(_ dateStr: String, key: String, value: Any) {
            lock.lock()
            var row = byDate[dateStr] ?? ["metric_date": dateStr, "source": "apple_healthkit"]
            row[key] = value
            byDate[dateStr] = row
            lock.unlock()
        }

        let pred = HKQuery.predicateForSamples(withStart: startDate, end: endDate, options: .strictStartDate)

        // 1) Sleep hours
        if let sleepType = HKObjectType.categoryType(forIdentifier: .sleepAnalysis) {
            group.enter()
            let q = HKSampleQuery(sampleType: sleepType, predicate: pred, limit: HKObjectQueryNoLimit, sortDescriptors: nil) { _, samples, _ in
                var sleepSum: [String: Double] = [:]
                for s in (samples as? [HKCategorySample] ?? []) {
                    if s.value == HKCategoryValueSleepAnalysis.inBed.rawValue || s.value == HKCategoryValueSleepAnalysis.awake.rawValue {
                        continue
                    }
                    let dStr = fmt.string(from: s.endDate)
                    let hrs = s.endDate.timeIntervalSince(s.startDate) / 3600.0
                    if hrs > 0.1 && hrs < 16.0 { sleepSum[dStr, default: 0] += hrs }
                }
                for (d, h) in sleepSum {
                    upsert(d, key: "sleep_hours", value: (h * 10).rounded() / 10)
                }
                group.leave()
            }
            store.execute(q)
        }

        // 2) Daily Steps
        if let stepType = HKQuantityType.quantityType(forIdentifier: .stepCount) {
            group.enter()
            let interval = DateComponents(day: 1)
            let q = HKStatisticsCollectionQuery(quantityType: stepType, quantitySamplePredicate: pred, options: .cumulativeSum, anchorDate: startDate, intervalComponents: interval)
            q.initialResultsHandler = { _, results, _ in
                results?.enumerateStatistics(from: startDate, to: Date()) { stat, _ in
                    if let sum = stat.sumQuantity() {
                        let count = Int(sum.doubleValue(for: .count()))
                        if count > 0 { upsert(fmt.string(from: stat.startDate), key: "steps", value: count) }
                    }
                }
                group.leave()
            }
            store.execute(q)
        }

        // 3) Resting Heart Rate
        if let rhrType = HKQuantityType.quantityType(forIdentifier: .restingHeartRate) {
            group.enter()
            let q = HKSampleQuery(sampleType: rhrType, predicate: pred, limit: HKObjectQueryNoLimit, sortDescriptors: nil) { _, samples, _ in
                var vals: [String: [Double]] = [:]
                let unit = HKUnit.count().unitDivided(by: .minute())
                for s in (samples as? [HKQuantitySample] ?? []) {
                    vals[fmt.string(from: s.startDate), default: []].append(s.quantity.doubleValue(for: unit))
                }
                for (d, arr) in vals where !arr.isEmpty {
                    let avg = Int((arr.reduce(0, +) / Double(arr.count)).rounded())
                    upsert(d, key: "resting_hr", value: avg)
                }
                group.leave()
            }
            store.execute(q)
        }

        // 4) HRV (SDNN ms)
        if let hrvType = HKQuantityType.quantityType(forIdentifier: .heartRateVariabilitySDNN) {
            group.enter()
            let q = HKSampleQuery(sampleType: hrvType, predicate: pred, limit: HKObjectQueryNoLimit, sortDescriptors: nil) { _, samples, _ in
                var vals: [String: [Double]] = [:]
                let unit = HKUnit.secondUnit(with: .milli)
                for s in (samples as? [HKQuantitySample] ?? []) {
                    vals[fmt.string(from: s.startDate), default: []].append(s.quantity.doubleValue(for: unit))
                }
                for (d, arr) in vals where !arr.isEmpty {
                    let avg = Int((arr.reduce(0, +) / Double(arr.count)).rounded())
                    upsert(d, key: "hrv_ms", value: avg)
                }
                group.leave()
            }
            store.execute(q)
        }

        group.notify(queue: .main) {
            let sorted = byDate.values.sorted { ($0["metric_date"] as? String ?? "") < ($1["metric_date"] as? String ?? "") }
            completion(sorted)
        }
    }
}

extension Notification.Name {
    static let miraHealthDataUpdated = Notification.Name("miraHealthDataUpdated")
    static let miraPendingMedLogged = Notification.Name("miraPendingMedLogged")
}

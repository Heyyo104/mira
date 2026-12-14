import SwiftUI
import WidgetKit

struct MiraEntry: TimelineEntry {
    let date: Date
    let title: String
    let step: String
}

struct MiraProvider: TimelineProvider {
    private let defaults = UserDefaults(suiteName: "group.com.mira.adhd")

    func placeholder(in context: Context) -> MiraEntry {
        MiraEntry(date: Date(), title: "Sıradaki görevin", step: "2 dakikalık küçük bir adımla başla.")
    }

    func getSnapshot(in context: Context, completion: @escaping (MiraEntry) -> Void) {
        completion(loadEntry())
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<MiraEntry>) -> Void) {
        let entry = loadEntry()
        let next = Calendar.current.date(byAdding: .minute, value: 30, to: Date()) ?? Date()
        completion(Timeline(entries: [entry], policy: .after(next)))
    }

    private func loadEntry() -> MiraEntry {
        let t = defaults?.string(forKey: "widget_task_title") ?? "MİRA'yı açıp ilk adımını seç"
        let s = defaults?.string(forKey: "widget_task_step") ?? "Küçük bir başlangıç yeterli."
        return MiraEntry(date: Date(), title: t, step: s)
    }
}

private struct MiraWidgetBackgroundModifier: ViewModifier {
    let bgColor: Color

    func body(content: Content) -> some View {
        if #available(iOS 17.0, *) {
            content.containerBackground(bgColor, for: .widget)
        } else {
            content.background(bgColor)
        }
    }
}

struct MiraWidgetView: View {
    var entry: MiraProvider.Entry
    private let amberColor = Color(red: 0.97, green: 0.75, blue: 0.37)

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("MİRA · SIRADAKİ")
                .font(.caption2.bold())
                .foregroundColor(.black.opacity(0.68))
            Text(entry.title)
                .font(.headline.bold())
                .foregroundColor(.black)
                .lineLimit(2)
            Text(entry.step)
                .font(.caption)
                .foregroundColor(.black.opacity(0.8))
                .lineLimit(2)
            Spacer(minLength: 0)
        }
        .padding(14)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .modifier(MiraWidgetBackgroundModifier(bgColor: amberColor))
    }
}

@main
struct MiraWidget: Widget {
    let kind: String = "MiraWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: MiraProvider()) { entry in
            MiraWidgetView(entry: entry)
        }
        .configurationDisplayName("MİRA Sıradaki Adım")
        .description("Sıradaki görevin ve küçük başlangıç adımın ana ekranda.")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}

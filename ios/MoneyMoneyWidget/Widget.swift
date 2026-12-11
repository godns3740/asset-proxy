import SwiftUI
import WidgetKit

struct Entry: TimelineEntry {
    let date: Date
    let snap: Snapshot?
}

struct Provider: TimelineProvider {
    func placeholder(in context: Context) -> Entry { Entry(date: Date(), snap: .sample) }
    func getSnapshot(in context: Context, completion: @escaping (Entry) -> Void) {
        completion(Entry(date: Date(), snap: context.isPreview ? .sample : (Snapshot.load() ?? .sample)))
    }
    /// 지금 + 앞으로 7일의 자정마다 (남은 날·하루에 쓸 돈이 바뀌니까)
    func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>) -> Void) {
        let s = Snapshot.load(), cal = Calendar.current, now = Date()
        var entries = [Entry(date: now, snap: s)]
        for i in 1...7 {
            if let d = cal.date(byAdding: .day, value: i, to: cal.startOfDay(for: now)) { entries.append(Entry(date: d, snap: s)) }
        }
        completion(Timeline(entries: entries, policy: .atEnd))
    }
}

extension Snapshot {
    static let sample = Snapshot(start: "2026-11-25", end: "2026-12-23", salary: true, remain: 1_403_700, usable: 1_771_000, variable: 367_300, goal: 300_000, at: nil)
}

private let blue = Color(red: 0.49, green: 0.71, blue: 1.0)
private let red = Color(red: 1.0, green: 0.42, blue: 0.42)
private let gray = Color(red: 0.6, green: 0.6, blue: 0.65)

struct WidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: Entry

    private var state: (amount: String, sub: String, over: Bool, pct: Double) {
        guard let s = entry.snap else { return ("—", "앱을 열면 보여요", false, 0) }
        let left = s.daysLeft(on: entry.date)
        if left == 0 { return ("—", "새 달이에요 · 앱을 열어 주세요", false, 0) }
        if !s.salary { return ("—", "월급이 들어오면 계산돼요", false, 0) }
        let pct = s.usable > 0 ? min(1, Double(s.variable) / Double(s.usable)) : 1
        if s.remain < 0 { return (Snapshot.won(s.remain), "\(Snapshot.won(-s.remain)) 초과했어요", true, 1) }
        return (Snapshot.won(s.remain), "남은 \(left)일 · 하루 \(Snapshot.won(s.remain / left))", false, pct)
    }

    var body: some View {
        let st = state
        switch family {
        case .accessoryRectangular:
            VStack(alignment: .leading, spacing: 1) {
                Text("쓸 수 있는 돈").font(.caption2)
                Text(st.amount).font(.headline).minimumScaleFactor(0.6).lineLimit(1)
                Text(st.sub).font(.caption2).lineLimit(1).minimumScaleFactor(0.7)
            }
        case .accessoryInline:
            Text("💰 \(st.amount)")
        default:
            VStack(alignment: .leading, spacing: 6) {
                Text("쓸 수 있는 돈").font(.system(size: 13)).foregroundStyle(gray)
                Text(st.amount)
                    .font(.system(size: family == .systemSmall ? 24 : 30, weight: .bold))
                    .foregroundStyle(st.over ? red : .white)
                    .minimumScaleFactor(0.5).lineLimit(1)
                Text(st.sub).font(.system(size: 12)).foregroundStyle(st.over ? red : blue).lineLimit(2)
                if family != .systemSmall {
                    Spacer(minLength: 0)
                    GeometryReader { g in
                        ZStack(alignment: .leading) {
                            Capsule().fill(Color.white.opacity(0.12))
                            Capsule().fill(st.over ? red : Color(red: 0.19, green: 0.51, blue: 0.96)).frame(width: g.size.width * st.pct)
                        }
                    }.frame(height: 6)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        }
    }
}

struct MoneyWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "MoneyWidget", provider: Provider()) { e in
            WidgetView(entry: e)
                .containerBackground(for: .widget) { Color(red: 0.11, green: 0.11, blue: 0.13) }
                .widgetURL(URL(string: "gagyebu://open"))
        }
        .configurationDisplayName("쓸 수 있는 돈")
        .description("이번 달 쓸 수 있는 돈과 하루에 쓸 돈")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular, .accessoryInline])
    }
}

@main
struct MoneyWidgets: WidgetBundle {
    var body: some Widget { MoneyWidget() }
}

import Foundation

/// 위젯 숫자: 웹 화면이 홈을 그릴 때 넘겨준 이번 달 요약. 앱과 위젯이 App Group 으로 같이 봐요.
struct Snapshot: Codable {
    var start: String
    var end: String
    var salary: Bool
    var remain: Int
    var usable: Int
    var variable: Int
    var goal: Int
    var at: Double?

    static let group = "group.app.gagyebu"
    private static let key = "widget"
    private static var store: UserDefaults { UserDefaults(suiteName: group) ?? .standard }

    static func load() -> Snapshot? {
        guard let d = store.data(forKey: key) else { return nil }
        return try? JSONDecoder().decode(Snapshot.self, from: d)
    }

    /// 웹이 보낸 JSON 그대로 저장
    @discardableResult
    static func save(json: String) -> Bool {
        guard let d = json.data(using: .utf8), (try? JSONDecoder().decode(Snapshot.self, from: d)) != nil else { return false }
        store.set(d, forKey: key)
        return true
    }

    /// 단축어로 지출이 기록되면 바로 빼기 (다음에 앱을 열면 정확한 값으로 바뀜)
    static func spend(_ tx: [String: Any]) {
        guard var s = load(), tx["type"] as? String == "지출", (tx["is_fixed"] as? Bool) != true,
              let date = tx["date"] as? String, date >= s.start, date <= s.end else { return }
        let amount = (tx["amount"] as? NSNumber)?.intValue ?? 0
        guard amount > 0 else { return }
        s.remain -= amount
        s.variable += amount
        if let d = try? JSONEncoder().encode(s) { store.set(d, forKey: key) }
    }

    /// 오늘부터 끝나는 날까지 남은 날 (오늘 포함). 지났으면 0
    func daysLeft(on day: Date = Date()) -> Int {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        guard let e = f.date(from: end) else { return 0 }
        let cal = Calendar.current
        let n = cal.dateComponents([.day], from: cal.startOfDay(for: day), to: cal.startOfDay(for: e)).day ?? -1
        return max(0, n + 1)
    }

    static func won(_ v: Int) -> String {
        let f = NumberFormatter()
        f.numberStyle = .decimal
        f.locale = Locale(identifier: "ko_KR")
        return (f.string(from: NSNumber(value: v)) ?? "\(v)") + "원"
    }
}
